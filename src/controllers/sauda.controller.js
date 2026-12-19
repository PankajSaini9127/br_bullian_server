const Sauda = require('../models/Sauda.model');
const SaudaCrosscut = require('../models/SaudaCrosscut.model');
const Party = require('../models/Party.model');
const { generateSaudaNo } = require('../utils/saudaGenerator');
const { sendSaudaCreatedMessage } = require('../utils/whatsapp.service');

const createSauda = async (req, res) => {
  try {
    const { partyId, saudaDate, quantity, rate, saudaType, delivered, saudaCategory, isCrossCut, selectedSourceSaudaIds } = req.body;

    const rateNum = Number(rate);
    const qtyNum = Number(quantity);
    if (!partyId || !saudaDate || !quantity || isNaN(qtyNum) || qtyNum <= 0 || rate === undefined || rate === null || rate === '' || isNaN(rateNum) || rateNum < 0 || !saudaType) {
      return res.status(400).json({
        success: false,
        message: 'पार्टी, दिनांक, वजन (Qty > 0), भाव और प्रकार अनिवार्य हैं!'
      });
    }

    // Set default value for delivered
    const deliveredValue = delivered || 0;

    // Default status to pending
    const statusValue = 'pending';

    if (!['sales', 'purchase'].includes(saudaType)) {
      return res.status(400).json({ 
        success: false, 
        message: 'Sauda type must be either sales or purchase' 
      });
    }

    const saudaNo = await generateSaudaNo();

    const targetCategory = saudaCategory || 'kachi';

    // Check for available source saudas for cross cut if cross cut requested or selected
    const sourceSaudaType = saudaType === 'sales' ? 'purchase' : 'sales';
    const sourceSaudaFilter = {
      partyId,
      saudaType: sourceSaudaType,
      status: { $in: ['pending', 'partial', 'cross'] },
      isDeleted: false,
      isActive: true
    };

    if (Array.isArray(selectedSourceSaudaIds) && selectedSourceSaudaIds.length > 0) {
      sourceSaudaFilter._id = { $in: selectedSourceSaudaIds };
    }

    if (targetCategory === 'kachi') {
      sourceSaudaFilter.$or = [
        { saudaCategory: 'kachi' },
        { saudaCategory: { $exists: false } },
        { saudaCategory: null }
      ];
    } else {
      sourceSaudaFilter.saudaCategory = targetCategory;
    }
    
    const sourceSaudas = await Sauda.find(sourceSaudaFilter).sort({ saudaDate: 1 });

    const availableSourceSaudas = sourceSaudas
      .map(sauda => ({
        _id: sauda._id,
        saudaNo: sauda.saudaNo,
        quantity: sauda.quantity,
        delivered: sauda.delivered || 0,
        crossQuantity: sauda.crossQuantity || 0,
        availableQuantity: sauda.quantity - (sauda.delivered || 0) - (sauda.crossQuantity || 0),
        rate: sauda.rate
      }))
      .filter(sauda => sauda.availableQuantity > 0);

    // Perform cross cut if user specifically selected source saudas OR isCrossCut is true
    const shouldCrossCut = isCrossCut === true || (Array.isArray(selectedSourceSaudaIds) && selectedSourceSaudaIds.length > 0);

    if (shouldCrossCut && availableSourceSaudas.length > 0) {
      const totalAvailableQuantity = availableSourceSaudas.reduce((sum, sauda) => sum + sauda.availableQuantity, 0);

      if (totalAvailableQuantity >= quantity) {
        // Distribute quantity across source saudas
        let remainingQuantity = quantity;
        const sourceSaudaDetails = [];
        let totalProfitLoss = 0;

        console.log(availableSourceSaudas)
        for (const sourceSauda of availableSourceSaudas) {
          if (remainingQuantity <= 0) break;

          const crosscutQuantity = Math.min(remainingQuantity, sourceSauda.availableQuantity);
          const sourceRate = Number(sourceSauda.rate);
          const targetRate = rateNum;
          const isSourceBuy = sourceSaudaType === 'purchase';
          const buyRate = isSourceBuy ? sourceRate : targetRate;
          const sellRate = isSourceBuy ? targetRate : sourceRate;
          // Positive when sellRate > buyRate (Bal lena / credit), negative when buyRate > sellRate (Adv jma / debit)
          const profitLoss = (sellRate * (crosscutQuantity / 1000)) - (buyRate * (crosscutQuantity / 1000));
          
          totalProfitLoss += profitLoss;
          remainingQuantity -= crosscutQuantity;

          sourceSaudaDetails.push({
            sourceSaudaId: sourceSauda._id,
            sourceRate,
            crosscutQuantity,
            profitLoss
          });
        }

        // Determine overall credit/debit type
        const creditDebitType = totalProfitLoss >= 0 ? 'credit' : 'debit';
        const amount = Math.abs(totalProfitLoss);

        // Create cross cut record
        const newSauda = await Sauda.create({
          saudaNo,
          partyId,
          saudaDate,
          quantity,
          rate,
          saudaType,
          saudaCategory: targetCategory,
          isCrosscut: true,
          status: 'delivered',
          crossQuantity: quantity,
          createdBy: req.user._id
        });

        // Create SaudaCrosscut records for each source sauda
        for (const sourceDetail of sourceSaudaDetails) {
          await SaudaCrosscut.create({
            sourceSaudaId: sourceDetail.sourceSaudaId,
            targetSaudaId: newSauda._id,
            crosscutDate: new Date(),
            crosscutQuantity: sourceDetail.crosscutQuantity,
            sourceRate: sourceDetail.sourceRate,
            targetRate: rate,
            targetQuantity: quantity,
            profitLoss: sourceDetail.profitLoss,
            creditDebitType,
            amount,
            status: 'completed',
            createdBy: req.user._id
          });

          // Update source sauda
          const sourceSauda = await Sauda.findById(sourceDetail.sourceSaudaId);
          const newCrossQuantity = sourceSauda.crossQuantity + sourceDetail.crosscutQuantity;
          const isFullySettled = (Number(sourceSauda.delivered || 0) + newCrossQuantity) >= Number(sourceSauda.quantity);
          const newStatus = isFullySettled ? 'delivered' : 'cross';
          await Sauda.findByIdAndUpdate(sourceDetail.sourceSaudaId, {
            crossQuantity: newCrossQuantity,
            isCrosscut: true,
            status: newStatus
          });
        }

        // Trigger WhatsApp notification asynchronously
        Party.findById(partyId)
          .then(party => {
            if (party && party.contactNo) {
              sendSaudaCreatedMessage(party, newSauda).catch(err => {
                console.error('Failed to send WhatsApp message for crosscut sauda:', err);
              });
            }
          })
          .catch(err => {
            console.error('Failed to fetch party for WhatsApp message (crosscut):', err);
          });

        return res.status(201).json({
          success: true,
          message: 'Sauda created with cross cut successfully',
          data: { sauda: newSauda }
        });
      }
    }

    // Normal sauda creation
    const sauda = await Sauda.create({
      saudaNo,
      partyId,
      delivered: deliveredValue,
      status: statusValue,
      saudaDate,
      quantity,
      rate,
      saudaType,
      saudaCategory: targetCategory,
      isCrosscut: false,
      createdBy: req.user._id
    });

    // Trigger WhatsApp notification asynchronously
    Party.findById(partyId)
      .then(party => {
        if (party && party.contactNo) {
          sendSaudaCreatedMessage(party, sauda).catch(err => {
            console.error('Failed to send WhatsApp message for sauda:', err);
          });
        }
      })
      .catch(err => {
        console.error('Failed to fetch party for WhatsApp message:', err);
      });

    res.status(201).json({
      success: true,
      message: 'Sauda created successfully',
      data: { sauda }
    });
  } catch (error) {
    console.error('Create Sauda Error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Error creating sauda', 
      error: error.message 
    });
  }
};

const getAllSaudas = async (req, res) => {
  try {
    const { partyId, type, status, startDate, endDate, page = 1, limit = 10 } = req.query;

    if (!type) {
      return res.status(400).json({ 
        success: false, 
        message: 'Sauda type is required' 
      });
    }

    if (!['sales', 'purchase'].includes(type)) {
      return res.status(400).json({ 
        success: false, 
        message: 'Sauda type must be either sales or purchase' 
      });
    }

    const filter = { isDeleted: false, saudaType: type };
    if (partyId) {
      filter.partyId = partyId;
    }
    if (status && status !== 'all') {
      filter.status = status;
    }
    if (startDate && endDate) {
      filter.saudaDate = {
        $gte: new Date(startDate),
        $lte: new Date(endDate)
      };
    }
    
    const query = Sauda.find(filter)
      .populate('partyId', 'partyName contactNo')
      .sort({ createdAt: -1 });

    const total = await Sauda.countDocuments(filter);

    let saudas;
    let paginationData;

    if (limit === 'all' || limit === '0' || parseInt(limit) <= 0) {
      saudas = await query;
      paginationData = {
        currentPage: 1,
        totalPages: 1,
        totalItems: total,
        itemsPerPage: total
      };
    } else {
      const pageNum = parseInt(page) || 1;
      const limitNum = parseInt(limit) || 10;
      const skip = (pageNum - 1) * limitNum;
      saudas = await query.skip(skip).limit(limitNum);
      paginationData = {
        currentPage: pageNum,
        totalPages: Math.ceil(total / limitNum),
        totalItems: total,
        itemsPerPage: limitNum
      };
    }

    res.status(200).json({
      success: true,
      data: { 
        saudas,
        pagination: paginationData
      }
    });
  } catch (error) {
    console.error('Get All Saudas Error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Error fetching saudas', 
      error: error.message 
    });
  }
};

const getSaudaById = async (req, res) => {
  try {
    const sauda = await Sauda.findOne({ _id: req.params.id,   }).populate('partyId', 'partyName contactNo address email gstin');
    
    if (!sauda) {
      return res.status(404).json({ 
        success: false, 
        message: 'Sauda not found' 
      });
    }

    res.status(200).json({
      success: true,
      data: { sauda }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error fetching sauda',
      error: error.message
    });
  }
};

const updateSauda = async (req, res) => {
  try {
    const { partyId, saudaDate, quantity, rate, saudaType, isActive, delivered, saudaCategory } = req.body;
    if (rate !== undefined) {
      const rateNum = Number(rate);
      if (isNaN(rateNum) || rateNum < 0) {
        return res.status(400).json({
          success: false,
          message: 'भाव (Rate) अमान्य है!'
        });
      }
    }

    const updateData = { partyId, saudaDate, quantity, rate, saudaType, isActive, updatedBy: req.user._id };
    if (saudaCategory) updateData.saudaCategory = saudaCategory;

    // Only update delivered if provided (ignore empty values so edit doesn't wipe delivered qty)
    if (delivered !== undefined && delivered !== null && delivered !== '') {
      const deliveredNum = Number(delivered);
      if (isNaN(deliveredNum) || deliveredNum < 0) {
        return res.status(400).json({ success: false, message: 'Delivered quantity अमान्य है!' });
      }
      updateData.delivered = deliveredNum;

      // Calculate status based on delivered + cross quantity
      const existingSauda = await Sauda.findById(req.params.id);
      if (!existingSauda) {
        return res.status(404).json({ success: false, message: 'Sauda not found' });
      }
      const qtyToUse = Number(quantity !== undefined && quantity !== '' ? quantity : existingSauda.quantity);
      const crossQty = Number(existingSauda.crossQuantity || 0);
      const settled = Math.round((deliveredNum + crossQty) * 100) / 100;

      if (settled >= qtyToUse) {
        updateData.status = 'delivered';
      } else if (deliveredNum > 0) {
        updateData.status = 'partial';
      } else if (crossQty > 0) {
        updateData.status = 'cross';
      } else {
        updateData.status = 'pending';
      }
    }

    const sauda = await Sauda.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    );

    if (!sauda) {
      return res.status(404).json({ 
        success: false, 
        message: 'Sauda not found' 
      });
    }

    res.status(200).json({
      success: true,
      message: 'Sauda updated successfully',
      data: { sauda }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error updating sauda', 
      error: error.message 
    });
  }
};

const deleteSauda = async (req, res) => {
  try {
    const existingSauda = await Sauda.findById(req.params.id);

    if (!existingSauda) {
      return res.status(404).json({ 
        success: false, 
        message: 'Sauda not found' 
      });
    }

    if (existingSauda.status === 'delivered' || (existingSauda.delivered && existingSauda.delivered > 0)) {
      return res.status(400).json({
        success: false,
        message: 'डिलीवर या आंशिक डिलीवर हो चुका सौदा डिलीट नहीं किया जा सकता! (Delivered or partially delivered sauda cannot be deleted)'
      });
    }

    if (existingSauda.crossQuantity && existingSauda.crossQuantity > 0) {
      return res.status(400).json({
        success: false,
        message: 'क्रॉस कटिंग में शामिल सौदा डिलीट नहीं किया जा सकता! (Sauda involved in cross-cut cannot be deleted)'
      });
    }

    existingSauda.isDeleted = true;
    existingSauda.deletedBy = req.user._id;
    await existingSauda.save();

    res.status(200).json({
      success: true,
      message: 'Sauda deleted successfully'
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error deleting sauda', 
      error: error.message 
    });
  }
};

const getPartySaudaSummary = async (req, res) => {
  try {
    const { partyId } = req.params;

    if (!partyId) {
      return res.status(400).json({ 
        success: false, 
        message: 'Party id is required' 
      });
    }

    // Find pending, partial, and partial-cross purchase saudas
    const purchaseSaudas = await Sauda.find({
      partyId,
      saudaType: 'purchase',
      status: { $in: ['pending', 'partial', 'cross'] },
      isDeleted: false
    });

    // Find pending, partial, and partial-cross sales saudas
    const salesSaudas = await Sauda.find({
      partyId,
      saudaType: 'sales',
      status: { $in: ['pending', 'partial', 'cross'] },
      isDeleted: false
    });

    const summarizeSaudas = (list) => {
      return list.reduce((acc, sauda) => {
        const qty = Number(sauda.quantity) || 0;
        const del = Number(sauda.delivered) || 0;
        const cross = Number(sauda.crossQuantity) || 0;
        const rem = Math.max(0, qty - del - cross);
        if (rem <= 0.001) return acc;
        return {
          totalQuantity: acc.totalQuantity + qty,
          delivered: acc.delivered + del + cross,
          remaining: acc.remaining + rem,
          count: acc.count + 1
        };
      }, { totalQuantity: 0, delivered: 0, remaining: 0, count: 0 });
    };

    const purchaseSummary = summarizeSaudas(purchaseSaudas);
    const salesSummary = summarizeSaudas(salesSaudas);

    res.status(200).json({
      success: true,
      data: {
        partyId,
        purchase: {
          totalQuantity: parseFloat(purchaseSummary.totalQuantity.toFixed(1)),
          delivered: parseFloat(purchaseSummary.delivered.toFixed(1)),
          remaining: parseFloat(purchaseSummary.remaining.toFixed(1)),
          count: purchaseSummary.count
        },
        sales: {
          totalQuantity: parseFloat(salesSummary.totalQuantity.toFixed(1)),
          delivered: parseFloat(salesSummary.delivered.toFixed(1)),
          remaining: parseFloat(salesSummary.remaining.toFixed(1)),
          count: salesSummary.count
        },
        totalRemaining: parseFloat((purchaseSummary.remaining + salesSummary.remaining).toFixed(1))
      }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error fetching party sauda summary', 
      error: error.message 
    });
  }
};

const getPartyPendingKachiSaudas = async (req, res) => {
  try {
    const { partyId } = req.params;
    const { saudaType } = req.query; // optional filter

    if (!partyId) {
      return res.status(400).json({ success: false, message: 'Party id is required' });
    }

    const baseFilter = {
      partyId,
      $or: [
        { saudaCategory: 'kachi' },
        { saudaCategory: { $exists: false } },
        { saudaCategory: null }
      ],
      status: { $in: ['pending', 'partial', 'cross'] },
      isDeleted: false
    };

    if (saudaType) baseFilter.saudaType = saudaType;

    const saudas = await Sauda.find(baseFilter)
      .sort({ saudaDate: 1, createdAt: 1 })
      .lean();

    // Group by saudaType
    const grouped = {};
    for (const sauda of saudas) {
      const key = `${sauda.saudaType}`;
      const remaining = Number(sauda.quantity) - Number(sauda.delivered) - (sauda.crossQuantity || 0);
      if (remaining <= 0) continue;

      if (!grouped[key]) {
        grouped[key] = {
          saudaType: sauda.saudaType,
          saudas: [],
          totalQuantity: 0,
          totalDelivered: 0,
          totalRemaining: 0
        };
      }
      grouped[key].saudas.push({
        _id: sauda._id,
        saudaNo: sauda.saudaNo,
        saudaDate: sauda.saudaDate,
        quantity: sauda.quantity,
        delivered: sauda.delivered,
        remaining: parseFloat(remaining.toFixed(2)),
        rate: sauda.rate,
        status: sauda.status,
        saudaCategory: sauda.saudaCategory
      });
      grouped[key].totalQuantity += Number(sauda.quantity);
      grouped[key].totalDelivered += Number(sauda.delivered);
      grouped[key].totalRemaining += remaining;
    }

    const groups = Object.values(grouped).map(g => ({
      ...g,
      totalQuantity: parseFloat(g.totalQuantity.toFixed(2)),
      totalDelivered: parseFloat(g.totalDelivered.toFixed(2)),
      totalRemaining: parseFloat(g.totalRemaining.toFixed(2))
    }));

    res.status(200).json({ success: true, data: { groups, partyId } });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error fetching party pending kachi saudas', error: error.message });
  }
};
const getPartyPendingPakkiSaudas = async (req, res) => {
  try {
    const { partyId } = req.params;
    const { saudaType, saudaCategory } = req.query; // optional filters

    if (!partyId) {
      return res.status(400).json({ success: false, message: 'Party id is required' });
    }

    const baseFilter = {
      partyId,
      status: { $in: ['pending', 'partial', 'cross'] },
      isDeleted: false,
    };
    
    if (saudaCategory) {
      baseFilter.saudaCategory = saudaCategory;
    } else {
      baseFilter.saudaCategory = { $in: ['chorsa-999', 'bank-9999'] };
    }
    
    if (saudaType) baseFilter.saudaType = saudaType;

    const saudas = await Sauda.find(baseFilter)
      .sort({ saudaDate: 1, createdAt: 1 })
      .lean();

    const grouped = {};
    for (const sauda of saudas) {
      const key = `${sauda.saudaType}-${sauda.saudaCategory}`;
      const remaining = Number(sauda.quantity) - Number(sauda.delivered) - (sauda.crossQuantity || 0);
      if (remaining <= 0) continue;

      if (!grouped[key]) {
        grouped[key] = {
          saudaType: sauda.saudaType,
          saudaCategory: sauda.saudaCategory,
          saudas: [],
          totalQuantity: 0,
          totalDelivered: 0,
          totalRemaining: 0,
        };
      }
      grouped[key].saudas.push({
        _id: sauda._id,
        saudaNo: sauda.saudaNo,
        saudaDate: sauda.saudaDate,
        quantity: sauda.quantity,
        delivered: sauda.delivered,
        remaining: parseFloat(remaining.toFixed(2)),
        rate: sauda.rate,
        status: sauda.status,
        saudaCategory: sauda.saudaCategory,
      });
      grouped[key].totalQuantity += Number(sauda.quantity);
      grouped[key].totalDelivered += Number(sauda.delivered);
      grouped[key].totalRemaining += remaining;
    }

    const groups = Object.values(grouped).map(g => ({
      ...g,
      totalQuantity: parseFloat(g.totalQuantity.toFixed(2)),
      totalDelivered: parseFloat(g.totalDelivered.toFixed(2)),
      totalRemaining: parseFloat(g.totalRemaining.toFixed(2)),
    }));

    res.status(200).json({ success: true, data: { groups, partyId } });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error fetching party pending pakki saudas', error: error.message });
  }
};

const getOppositePendingSaudas = async (req, res) => {
  try {
    const { partyId, saudaType, saudaCategory } = req.query;

    if (!partyId || !saudaType) {
      return res.status(400).json({ success: false, message: 'partyId and saudaType are required' });
    }

    // Opposite type: if new sauda is purchase -> opposite is sales, if sales -> opposite is purchase
    const oppositeType = saudaType === 'sales' ? 'purchase' : 'sales';
    const targetCategory = saudaCategory || 'kachi';

    const filter = {
      partyId,
      saudaType: oppositeType,
      status: { $in: ['pending', 'partial', 'cross'] },
      isDeleted: false,
      isActive: true,
    };

    if (targetCategory === 'kachi') {
      filter.$or = [
        { saudaCategory: 'kachi' },
        { saudaCategory: { $exists: false } },
        { saudaCategory: null },
      ];
    } else {
      filter.saudaCategory = targetCategory;
    }

    const saudas = await Sauda.find(filter).sort({ saudaDate: 1, createdAt: 1 }).lean();

    const pendingList = saudas
      .map((s) => {
        const remaining = Number(s.quantity) - Number(s.delivered || 0) - Number(s.crossQuantity || 0);
        return {
          _id: s._id,
          saudaNo: s.saudaNo,
          saudaDate: s.saudaDate,
          quantity: s.quantity,
          delivered: s.delivered || 0,
          crossQuantity: s.crossQuantity || 0,
          remaining: Math.max(0, Math.round(remaining * 100) / 100),
          rate: s.rate,
          saudaType: s.saudaType,
          saudaCategory: s.saudaCategory || 'kachi',
          status: s.status,
        };
      })
      .filter((s) => s.remaining > 0);

    res.status(200).json({
      success: true,
      data: pendingList,
    });
  } catch (error) {
    console.error('Error fetching opposite pending saudas:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching opposite pending saudas',
      error: error.message,
    });
  }
};

/**
 * Cross cut an EXISTING pending/partial/cross silver sauda (its pending qty)
 * against opposite pending saudas of the same party & category.
 * Body: { selectedSourceSaudaIds?: [], quantity?: number (default = full pending, capped by available) }
 */
const crossCutExistingSauda = async (req, res) => {
  try {
    const round2 = (n) => Math.round(Number(n) * 100) / 100;
    const { selectedSourceSaudaIds, quantity } = req.body;

    const sauda = await Sauda.findOne({ _id: req.params.id, isDeleted: false });
    if (!sauda) return res.status(404).json({ success: false, message: 'Sauda not found' });
    if (!['pending', 'partial', 'cross'].includes(sauda.status)) {
      return res.status(400).json({ success: false, message: 'Sirf pending/partial sauda ki pending qty hi cross ho sakti hai' });
    }

    const deliveredVal = Number(sauda.delivered || 0);
    const currentCross = Number(sauda.crossQuantity || 0);
    const remaining = round2(Number(sauda.quantity || 0) - deliveredVal - currentCross);
    if (remaining <= 0) {
      return res.status(400).json({ success: false, message: 'Is sauda me pending quantity nahi hai' });
    }

    const sourceType = sauda.saudaType === 'sales' ? 'purchase' : 'sales';
    const category = sauda.saudaCategory || 'kachi';
    const filter = {
      partyId: sauda.partyId,
      saudaType: sourceType,
      status: { $in: ['pending', 'partial', 'cross'] },
      isDeleted: false,
      isActive: true,
      _id: { $ne: sauda._id }
    };
    const selectedIds = Array.isArray(selectedSourceSaudaIds) ? selectedSourceSaudaIds : [];
    if (selectedIds.length > 0) filter._id = { $in: selectedIds, $ne: sauda._id };
    if (category === 'kachi') {
      filter.$or = [
        { saudaCategory: 'kachi' },
        { saudaCategory: { $exists: false } },
        { saudaCategory: null }
      ];
    } else {
      filter.saudaCategory = category;
    }

    const sources = await Sauda.find(filter).sort({ saudaDate: 1, createdAt: 1 });
    const available = sources
      .map((s) => ({
        doc: s,
        avail: round2(Number(s.quantity || 0) - Number(s.delivered || 0) - Number(s.crossQuantity || 0))
      }))
      .filter((s) => s.avail > 0);
    const totalAvail = round2(available.reduce((sum, s) => sum + s.avail, 0));
    if (totalAvail <= 0) {
      return res.status(400).json({ success: false, message: 'Opposite pending sauda available nahi hai' });
    }

    const hasQty = quantity !== undefined && quantity !== null && quantity !== '';
    const requested = hasQty ? round2(quantity) : round2(Math.min(remaining, totalAvail));
    if (isNaN(requested) || requested <= 0 || requested > remaining) {
      return res.status(400).json({ success: false, message: `Cross quantity 0 se zyada aur ${remaining}g tak honi chahiye` });
    }
    if (requested > totalAvail) {
      return res.status(400).json({ success: false, message: `Opposite pending sirf ${totalAvail}g available hai` });
    }

    const targetRate = Number(sauda.rate);
    const isSourceBuy = sourceType === 'purchase';
    let left = requested;
    let totalPL = 0;
    const details = [];
    for (const { doc, avail } of available) {
      if (left <= 0) break;
      const cutQty = round2(Math.min(left, avail));
      const sourceRate = Number(doc.rate);
      const buyRate = isSourceBuy ? sourceRate : targetRate;
      const sellRate = isSourceBuy ? targetRate : sourceRate;
      const pl = round2((sellRate - buyRate) * (cutQty / 1000));
      totalPL += pl;
      left = round2(left - cutQty);
      details.push({ doc, cutQty, pl, sourceRate });
    }
    totalPL = round2(totalPL);
    const creditDebitType = totalPL >= 0 ? 'credit' : 'debit';
    const amount = Math.abs(totalPL);

    for (const d of details) {
      await SaudaCrosscut.create({
        sourceSaudaId: d.doc._id,
        targetSaudaId: sauda._id,
        crosscutDate: new Date(),
        crosscutQuantity: d.cutQty,
        sourceRate: d.sourceRate,
        targetRate,
        targetQuantity: requested,
        profitLoss: d.pl,
        creditDebitType,
        amount,
        description: `Pending qty cross (edit) - Sauda #${sauda.saudaNo}`,
        status: 'completed',
        createdBy: req.user._id
      });

      const newCross = round2(Number(d.doc.crossQuantity || 0) + d.cutQty);
      const settled = round2(Number(d.doc.delivered || 0) + newCross) >= Number(d.doc.quantity);
      await Sauda.findByIdAndUpdate(d.doc._id, {
        crossQuantity: newCross,
        isCrosscut: true,
        status: settled ? 'delivered' : 'cross',
        updatedBy: req.user._id
      });
    }

    const myCross = round2(currentCross + requested);
    const mySettled = round2(deliveredVal + myCross) >= Number(sauda.quantity);
    sauda.crossQuantity = myCross;
    sauda.isCrosscut = true;
    sauda.status = mySettled ? 'delivered' : 'cross';
    sauda.updatedBy = req.user._id;
    await sauda.save();

    const populated = await Sauda.findById(sauda._id).populate('partyId', 'partyName contactNo');
    res.status(200).json({
      success: true,
      message: 'Cross cut successful',
      data: {
        sauda: populated,
        crosscut: { quantity: requested, creditDebitType, amount, profitLoss: totalPL }
      }
    });
  } catch (error) {
    console.error('Cross cut existing sauda error:', error);
    res.status(500).json({ success: false, message: 'Error cross cutting sauda', error: error.message });
  }
};

/**
 * Close or adjust a pending sauda to full delivered status
 * Allows closing sauda on current delivered weight (e.g. 4990g of 5000g)
 * or setting a custom weight (e.g. 5015g) and marking it delivered.
 */
const closeSaudaOrAdjust = async (req, res) => {
  try {
    const { id } = req.params;
    const { mode = 'current_delivered', adjustedWeight, remark } = req.body;

    const sauda = await Sauda.findOne({ _id: id, isDeleted: false });
    if (!sauda) {
      return res.status(404).json({ success: false, message: 'Sauda not found' });
    }

    if (!sauda.originalQuantity) {
      sauda.originalQuantity = sauda.quantity;
    }

    const currentDelivered = Number(sauda.delivered || 0);
    const currentCross = Number(sauda.crossQuantity || 0);
    const totalSettled = currentDelivered + currentCross;

    if (mode === 'current_delivered') {
      // E.g. sauda was 5000g, 4990g delivered/crossed so far. Close sauda on 4990g.
      sauda.quantity = totalSettled;
      sauda.delivered = currentDelivered;
      sauda.status = 'delivered';
      sauda.isFullDeliveredAdjusted = true;
      sauda.adjustmentNote = remark || `Full delivered & closed on ${totalSettled}g (Original: ${sauda.originalQuantity}g)`;
    } else if (mode === 'adjust_weight') {
      // Custom weight provided, e.g. 5015g or 4990g
      const numWeight = parseFloat(adjustedWeight);
      if (isNaN(numWeight) || numWeight <= 0) {
        return res.status(400).json({ success: false, message: 'Valid adjusted weight is required' });
      }
      sauda.quantity = numWeight;
      sauda.delivered = Math.max(0, numWeight - currentCross);
      sauda.status = 'delivered';
      sauda.isFullDeliveredAdjusted = true;
      sauda.adjustmentNote = remark || `Adjusted & closed on ${numWeight}g (Original: ${sauda.originalQuantity}g)`;
    } else if (mode === 'force_close') {
      sauda.delivered = Math.max(0, Number(sauda.quantity || 0) - currentCross);
      sauda.status = 'delivered';
      sauda.isFullDeliveredAdjusted = true;
      sauda.adjustmentNote = remark || 'Force closed as full delivered';
    }

    sauda.updatedBy = req.user?._id;
    await sauda.save();

    res.status(200).json({
      success: true,
      message: `Sauda #${sauda.saudaNo} successfully marked full delivered & closed!`,
      data: sauda
    });
  } catch (error) {
    console.error('Error closing/adjusting sauda:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to close/adjust sauda',
      error: error.message
    });
  }
};

module.exports = {
  createSauda,
  getAllSaudas,
  getSaudaById,
  updateSauda,
  deleteSauda,
  getPartySaudaSummary,
  getPartyPendingPakkiSaudas,
  getPartyPendingKachiSaudas,
  getOppositePendingSaudas,
  closeSaudaOrAdjust,
  crossCutExistingSauda,
};

