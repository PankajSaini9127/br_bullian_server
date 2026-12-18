const GoldSauda = require('../models/GoldSauda.model');
const GoldSaudaCrosscut = require('../models/GoldSaudaCrosscut.model');
const Party = require('../models/Party.model');
const { generateGoldSaudaNo, roundTo2Decimals } = require('../utils/goldGenerators');
const { sendSaudaCreatedMessage } = require('../utils/whatsapp.service');

const createGoldSauda = async (req, res) => {
  try {
    const {
      partyId,
      saudaDate,
      quantity,
      rate,
      ratePer = 10,
      saudaType,
      goldCategory = 'fine',
      remarks,
      isCrossCut,
      selectedSourceSaudaIds
    } = req.body;

    if (!partyId || !saudaDate || !quantity || !rate || !saudaType) {
      return res.status(400).json({
        success: false,
        message: 'Party, Sauda Date, Quantity, Rate, and Sauda Type are required'
      });
    }

    const saudaNo = await generateGoldSaudaNo();
    const cleanQty = roundTo2Decimals(quantity);

    // ---- Cross cut against opposite pending saudas ----
    const selectedIds = Array.isArray(selectedSourceSaudaIds) ? selectedSourceSaudaIds : [];
    const shouldCrossCut = isCrossCut === true || selectedIds.length > 0;
    let crossCutSkipped = false;

    if (shouldCrossCut) {
      if (!['purchase', 'sales'].includes(saudaType)) {
        return res.status(400).json({ success: false, message: 'Sauda type must be either sales or purchase' });
      }
      const sourceType = saudaType === 'sales' ? 'purchase' : 'sales';
      const sourceFilter = {
        partyId,
        saudaType: sourceType,
        goldCategory,
        status: { $in: ['pending', 'partial'] },
        isDeleted: false
      };
      if (selectedIds.length > 0) sourceFilter._id = { $in: selectedIds };

      const sources = await GoldSauda.find(sourceFilter).sort({ saudaDate: 1, createdAt: 1 });
      const available = sources
        .map(s => ({
          doc: s,
          avail: roundTo2Decimals(
            (Number(s.quantity) || 0) - (Number(s.delivered) || 0) - (Number(s.crossQuantity) || 0)
          )
        }))
        .filter(s => s.avail > 0);

      const totalAvail = available.reduce((sum, s) => sum + s.avail, 0);

      if (available.length > 0 && roundTo2Decimals(totalAvail) >= cleanQty) {
        const targetRate = Number(rate);
        const targetRatePer = Number(ratePer) || 10;
        let remaining = cleanQty;
        let totalProfitLoss = 0;
        const details = [];

        for (const { doc, avail } of available) {
          if (remaining <= 0) break;
          const cutQty = roundTo2Decimals(Math.min(remaining, avail));
          const srcRate = Number(doc.rate);
          const srcRatePer = Number(doc.ratePer) || 10;
          const srcValue = (srcRate * cutQty) / srcRatePer;
          const tgtValue = (targetRate * cutQty) / targetRatePer;
          const isSourceBuy = sourceType === 'purchase';
          const buyValue = isSourceBuy ? srcValue : tgtValue;
          const sellValue = isSourceBuy ? tgtValue : srcValue;
          // Positive: sell > buy (credit), negative: buy > sell (debit)
          const profitLoss = Math.round((sellValue - buyValue) * 100) / 100;
          totalProfitLoss += profitLoss;
          remaining = roundTo2Decimals(remaining - cutQty);
          details.push({ doc, cutQty, srcRate, srcRatePer, profitLoss });
        }

        const creditDebitType = totalProfitLoss >= 0 ? 'credit' : 'debit';
        const amount = Math.abs(Math.round(totalProfitLoss * 100) / 100);

        const crossSauda = await GoldSauda.create({
          saudaNo,
          partyId,
          saudaDate: new Date(saudaDate),
          quantity: cleanQty,
          originalQuantity: cleanQty,
          delivered: 0,
          crossQuantity: cleanQty,
          isCrosscut: true,
          rate: targetRate,
          ratePer: targetRatePer,
          saudaType,
          goldCategory,
          status: 'delivered',
          remarks,
          createdBy: req.user._id
        });

        for (const d of details) {
          await GoldSaudaCrosscut.create({
            sourceSaudaId: d.doc._id,
            targetSaudaId: crossSauda._id,
            crosscutDate: new Date(),
            crosscutQuantity: d.cutQty,
            sourceRate: d.srcRate,
            targetRate,
            ratePer: targetRatePer,
            targetQuantity: cleanQty,
            profitLoss: d.profitLoss,
            creditDebitType,
            amount,
            status: 'completed',
            createdBy: req.user._id
          });

          const newCross = roundTo2Decimals((Number(d.doc.crossQuantity) || 0) + d.cutQty);
          const settled = roundTo2Decimals((Number(d.doc.delivered) || 0) + newCross) >= Number(d.doc.quantity);
          await GoldSauda.findByIdAndUpdate(d.doc._id, {
            crossQuantity: newCross,
            isCrosscut: true,
            status: settled ? 'delivered' : (d.doc.status === 'partial' ? 'partial' : 'pending'),
            updatedBy: req.user._id
          });
        }

        const populatedCross = await GoldSauda.findById(crossSauda._id).populate('partyId', 'partyName contactNo');
        if (populatedCross?.partyId?.contactNo) {
          sendSaudaCreatedMessage(populatedCross.partyId, populatedCross).catch(err => {
            console.error('Failed to send WhatsApp message for Gold crosscut sauda:', err);
          });
        }

        return res.status(201).json({
          success: true,
          message: 'Gold Sauda created with cross cut successfully',
          data: { sauda: populatedCross, crosscut: { creditDebitType, amount, profitLoss: Math.round(totalProfitLoss * 100) / 100 } }
        });
      }
      crossCutSkipped = true;
    }

    const sauda = await GoldSauda.create({
      saudaNo,
      partyId,
      saudaDate: new Date(saudaDate),
      quantity: cleanQty,
      originalQuantity: cleanQty,
      delivered: 0,
      rate: Number(rate),
      ratePer: Number(ratePer) || 10,
      saudaType,
      goldCategory,
      status: 'pending',
      remarks,
      createdBy: req.user._id
    });

    const populated = await GoldSauda.findById(sauda._id).populate('partyId', 'partyName contactNo');

    // Trigger WhatsApp notification asynchronously (Template: sauda_confirmation_template)
    if (populated?.partyId?.contactNo && !populated.isBhavCut) {
      sendSaudaCreatedMessage(populated.partyId, populated).catch(err => {
        console.error('Failed to send WhatsApp message for Gold sauda:', err);
      });
    }

    res.status(201).json({
      success: true,
      message: crossCutSkipped
        ? 'Gold Sauda created normally (cross cut nahi hua: opposite pending quantity kam hai)'
        : 'Gold Sauda created successfully',
      data: { sauda: populated, crossCutSkipped }
    });
  } catch (error) {
    console.error('Create Gold Sauda Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error creating gold sauda',
      error: error.message
    });
  }
};

const getAllGoldSaudas = async (req, res) => {
  try {
    const {
      partyId,
      saudaType,
      goldCategory,
      status,
      startDate,
      endDate,
      page = 1,
      limit = 10
    } = req.query;

    const filter = { isDeleted: false };
    if (partyId) filter.partyId = partyId;
    if (saudaType) filter.saudaType = saudaType;
    if (goldCategory) filter.goldCategory = goldCategory;
    if (status) filter.status = status;

    if (startDate && endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      filter.saudaDate = {
        $gte: new Date(startDate),
        $lte: end
      };
    }

    const total = await GoldSauda.countDocuments(filter);
    const pageNum = parseInt(page) || 1;
    const limitNum = parseInt(limit) || 10;
    const skip = (pageNum - 1) * limitNum;

    const saudas = await GoldSauda.find(filter)
      .populate('partyId', 'partyName contactNo')
      .sort({ saudaDate: -1, createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean();

    // Summary calculations across matching filters
    const allMatching = await GoldSauda.find(filter).lean();
    let purchaseTotalQty = 0;
    let purchaseDeliveredQty = 0;
    let salesTotalQty = 0;
    let salesDeliveredQty = 0;

    allMatching.forEach(s => {
      const qty = Number(s.quantity) || 0;
      const del = (Number(s.delivered) || 0) + (Number(s.crossQuantity) || 0);
      if (s.saudaType === 'purchase') {
        purchaseTotalQty += qty;
        purchaseDeliveredQty += del;
      } else {
        salesTotalQty += qty;
        salesDeliveredQty += del;
      }
    });

    res.status(200).json({
      success: true,
      data: {
        saudas,
        summary: {
          purchase: {
            totalQuantity: roundTo2Decimals(purchaseTotalQty),
            delivered: roundTo2Decimals(purchaseDeliveredQty),
            remaining: roundTo2Decimals(purchaseTotalQty - purchaseDeliveredQty)
          },
          sales: {
            totalQuantity: roundTo2Decimals(salesTotalQty),
            delivered: roundTo2Decimals(salesDeliveredQty),
            remaining: roundTo2Decimals(salesTotalQty - salesDeliveredQty)
          },
          netPending: roundTo2Decimals((purchaseTotalQty - purchaseDeliveredQty) - (salesTotalQty - salesDeliveredQty))
        },
        pagination: {
          currentPage: pageNum,
          totalPages: Math.ceil(total / limitNum) || 1,
          totalItems: total,
          itemsPerPage: limitNum
        }
      }
    });
  } catch (error) {
    console.error('Get All Gold Saudas Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching gold saudas',
      error: error.message
    });
  }
};

const getGoldSaudaById = async (req, res) => {
  try {
    const sauda = await GoldSauda.findOne({ _id: req.params.id, isDeleted: false })
      .populate('partyId', 'partyName contactNo address');

    if (!sauda) {
      return res.status(404).json({ success: false, message: 'Gold sauda not found' });
    }

    res.status(200).json({ success: true, data: { sauda } });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error fetching gold sauda', error: error.message });
  }
};

const updateGoldSauda = async (req, res) => {
  try {
    const { partyId, saudaDate, quantity, rate, ratePer, saudaType, goldCategory, remarks } = req.body;
    const existing = await GoldSauda.findOne({ _id: req.params.id, isDeleted: false });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Gold sauda not found' });
    }

    const existingCross = Number(existing.crossQuantity) || 0;
    if (existingCross > 0) {
      const changed =
        (partyId && String(partyId) !== String(existing.partyId)) ||
        (saudaType && saudaType !== existing.saudaType) ||
        (goldCategory && goldCategory !== existing.goldCategory) ||
        (rate !== undefined && Number(rate) !== Number(existing.rate)) ||
        (ratePer !== undefined && (Number(ratePer) || 10) !== (Number(existing.ratePer) || 10));
      if (changed) {
        return res.status(400).json({
          success: false,
          message: 'Cross cut ho chuke sauda me party/type/category/rate change nahi ho sakta'
        });
      }
    }

    const cleanQty = roundTo2Decimals(quantity);
    const used = roundTo2Decimals((Number(existing.delivered) || 0) + existingCross);
    if (used > 0 && cleanQty < used) {
      return res.status(400).json({
        success: false,
        message: `Quantity cannot be less than delivered + cross cut quantity (${used}g)`
      });
    }
    const newStatus = used >= cleanQty ? 'delivered' : (existing.delivered > 0 ? 'partial' : 'pending');

    const updated = await GoldSauda.findByIdAndUpdate(
      req.params.id,
      {
        partyId: partyId || existing.partyId,
        saudaDate: saudaDate ? new Date(saudaDate) : existing.saudaDate,
        quantity: cleanQty,
        rate: Number(rate) || existing.rate,
        ratePer: Number(ratePer) || existing.ratePer || 10,
        saudaType: saudaType || existing.saudaType,
        goldCategory: goldCategory || existing.goldCategory,
        status: newStatus,
        remarks: remarks !== undefined ? remarks : existing.remarks,
        updatedBy: req.user._id
      },
      { new: true }
    ).populate('partyId', 'partyName contactNo');

    res.status(200).json({
      success: true,
      message: 'Gold Sauda updated successfully',
      data: { sauda: updated }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error updating gold sauda', error: error.message });
  }
};

const deleteGoldSauda = async (req, res) => {
  try {
    const sauda = await GoldSauda.findOne({ _id: req.params.id, isDeleted: false });
    if (!sauda) {
      return res.status(404).json({ success: false, message: 'Gold sauda not found' });
    }

    if (sauda.delivered > 0) {
      return res.status(400).json({
        success: false,
        message: 'डिलीवर या आंशिक डिलीवर हो चुका गोल्ड सौदा डिलीट नहीं किया जा सकता!'
      });
    }

    if (sauda.isCrosscut || (Number(sauda.crossQuantity) || 0) > 0) {
      return res.status(400).json({
        success: false,
        message: 'क्रॉस कटिंग में शामिल सौदा डिलीट नहीं किया जा सकता! (Sauda involved in cross-cut cannot be deleted)'
      });
    }

    sauda.isDeleted = true;
    sauda.deletedBy = req.user._id;
    await sauda.save();

    res.status(200).json({ success: true, message: 'Gold Sauda deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error deleting gold sauda', error: error.message });
  }
};

/**
 * Cross cut an EXISTING pending/partial sauda (its remaining qty) against opposite pending saudas
 */
const crossCutExistingGoldSauda = async (req, res) => {
  try {
    const { selectedSourceSaudaIds, quantity, delivered } = req.body;
    const sauda = await GoldSauda.findOne({ _id: req.params.id, isDeleted: false });
    if (!sauda) return res.status(404).json({ success: false, message: 'Gold sauda not found' });
    if (!['pending', 'partial'].includes(sauda.status)) {
      return res.status(400).json({ success: false, message: 'Sirf pending/partial sauda hi cross ho sakta hai' });
    }

    const currentCross = Number(sauda.crossQuantity) || 0;
    let deliveredVal = Number(sauda.delivered) || 0;
    if (delivered !== undefined && delivered !== null && delivered !== '') {
      deliveredVal = roundTo2Decimals(delivered);
      if (isNaN(deliveredVal) || deliveredVal < 0 || deliveredVal + currentCross > Number(sauda.quantity)) {
        return res.status(400).json({
          success: false,
          message: `Delivered qty 0 se ${roundTo2Decimals(Number(sauda.quantity) - currentCross)}g ke beech honi chahiye`
        });
      }
    }

    const remaining = roundTo2Decimals((Number(sauda.quantity) || 0) - deliveredVal - currentCross);
    if (remaining <= 0) return res.status(400).json({ success: false, message: 'Is sauda me pending quantity nahi hai' });

    const selectedIds = Array.isArray(selectedSourceSaudaIds) ? selectedSourceSaudaIds : [];
    const sourceType = sauda.saudaType === 'sales' ? 'purchase' : 'sales';
    const filter = {
      partyId: sauda.partyId,
      saudaType: sourceType,
      goldCategory: sauda.goldCategory,
      status: { $in: ['pending', 'partial'] },
      isDeleted: false,
      _id: { $ne: sauda._id }
    };
    if (selectedIds.length > 0) filter._id = { $in: selectedIds, $ne: sauda._id };

    const sources = await GoldSauda.find(filter).sort({ saudaDate: 1, createdAt: 1 });
    const available = sources
      .map(s => ({
        doc: s,
        avail: roundTo2Decimals((Number(s.quantity) || 0) - (Number(s.delivered) || 0) - (Number(s.crossQuantity) || 0))
      }))
      .filter(s => s.avail > 0);
    const totalAvail = roundTo2Decimals(available.reduce((sum, s) => sum + s.avail, 0));
    if (totalAvail <= 0) {
      return res.status(400).json({ success: false, message: 'Opposite pending sauda available nahi hai' });
    }

    const requested = quantity ? roundTo2Decimals(quantity) : Math.min(remaining, totalAvail);
    if (requested <= 0 || requested > remaining) {
      return res.status(400).json({ success: false, message: `Cross quantity 0 se zyada aur ${remaining}g se kam honi chahiye` });
    }
    if (requested > totalAvail) {
      return res.status(400).json({ success: false, message: `Opposite pending sirf ${totalAvail}g available hai` });
    }

    const targetRate = Number(sauda.rate);
    const targetRatePer = Number(sauda.ratePer) || 10;
    let left = requested;
    let totalPL = 0;
    const details = [];
    for (const { doc, avail } of available) {
      if (left <= 0) break;
      const cutQty = roundTo2Decimals(Math.min(left, avail));
      const srcRatePer = Number(doc.ratePer) || 10;
      const srcValue = (Number(doc.rate) * cutQty) / srcRatePer;
      const tgtValue = (targetRate * cutQty) / targetRatePer;
      const isSourceBuy = sourceType === 'purchase';
      const pl = Math.round(((isSourceBuy ? tgtValue : srcValue) - (isSourceBuy ? srcValue : tgtValue)) * 100) / 100;
      totalPL += pl;
      left = roundTo2Decimals(left - cutQty);
      details.push({ doc, cutQty, pl });
    }
    const creditDebitType = totalPL >= 0 ? 'credit' : 'debit';
    const amount = Math.abs(Math.round(totalPL * 100) / 100);

    for (const d of details) {
      await GoldSaudaCrosscut.create({
        sourceSaudaId: d.doc._id,
        targetSaudaId: sauda._id,
        crosscutDate: new Date(),
        crosscutQuantity: d.cutQty,
        sourceRate: Number(d.doc.rate),
        targetRate,
        ratePer: targetRatePer,
        targetQuantity: requested,
        profitLoss: d.pl,
        creditDebitType,
        amount,
        status: 'completed',
        createdBy: req.user._id
      });
      const newCross = roundTo2Decimals((Number(d.doc.crossQuantity) || 0) + d.cutQty);
      const settled = roundTo2Decimals((Number(d.doc.delivered) || 0) + newCross) >= Number(d.doc.quantity);
      await GoldSauda.findByIdAndUpdate(d.doc._id, {
        crossQuantity: newCross,
        isCrosscut: true,
        status: settled ? 'delivered' : d.doc.status,
        updatedBy: req.user._id
      });
    }

    const myCross = roundTo2Decimals((Number(sauda.crossQuantity) || 0) + requested);
    const mySettled = roundTo2Decimals(deliveredVal + myCross) >= Number(sauda.quantity);
    sauda.delivered = deliveredVal;
    sauda.crossQuantity = myCross;
    sauda.isCrosscut = true;
    if (mySettled) sauda.status = 'delivered';
    else sauda.status = deliveredVal > 0 ? 'partial' : 'pending';
    sauda.updatedBy = req.user._id;
    await sauda.save();

    const populated = await GoldSauda.findById(sauda._id).populate('partyId', 'partyName contactNo');
    res.status(200).json({
      success: true,
      message: 'Cross cut successful',
      data: { sauda: populated, crosscut: { quantity: requested, creditDebitType, amount, profitLoss: Math.round(totalPL * 100) / 100 } }
    });
  } catch (error) {
    console.error('Cross cut existing gold sauda error:', error);
    res.status(500).json({ success: false, message: 'Error cross cutting gold sauda', error: error.message });
  }
};

/**
 * Get Party's pending gold saudas (sorted strictly oldest saudaDate first + createdAt: FIFO)
 */
const getPartyPendingGoldSaudas = async (req, res) => {
  try {
    const { partyId } = req.params;
    const { saudaType, goldCategory } = req.query;

    if (!partyId) {
      return res.status(400).json({ success: false, message: 'Party id is required' });
    }

    const filter = {
      partyId,
      status: { $in: ['pending', 'partial'] },
      isDeleted: false
    };

    if (saudaType) filter.saudaType = saudaType;
    if (goldCategory) filter.goldCategory = goldCategory;

    // FIFO: Oldest saudaDate first, tie-break by createdAt
    const saudas = await GoldSauda.find(filter)
      .sort({ saudaDate: 1, createdAt: 1 })
      .lean();

    const pendingList = saudas.map(s => {
      const qty = Number(s.quantity) || 0;
      const del = Number(s.delivered) || 0;
      const cross = Number(s.crossQuantity) || 0;
      const rem = Math.max(0, qty - del - cross);
      return {
        _id: s._id,
        saudaNo: s.saudaNo,
        saudaDate: s.saudaDate,
        quantity: qty,
        delivered: del,
        crossQuantity: cross,
        remaining: roundTo2Decimals(rem),
        rate: s.rate,
        ratePer: s.ratePer || 10,
        saudaType: s.saudaType,
        goldCategory: s.goldCategory,
        status: s.status
      };
    }).filter(s => s.remaining > 0);

    const purchaseList = pendingList.filter(s => s.saudaType === 'purchase');
    const salesList = pendingList.filter(s => s.saudaType === 'sales');

    const totalPurchasePending = purchaseList.reduce((sum, s) => sum + s.remaining, 0);
    const totalSalesPending = salesList.reduce((sum, s) => sum + s.remaining, 0);

    res.status(200).json({
      success: true,
      data: {
        saudas: pendingList,
        purchasePending: roundTo2Decimals(totalPurchasePending),
        salesPending: roundTo2Decimals(totalSalesPending),
        netPending: roundTo2Decimals(totalPurchasePending - totalSalesPending),
        groups: [
          {
            saudaType: 'purchase',
            totalRemaining: roundTo2Decimals(totalPurchasePending),
            saudas: purchaseList
          },
          {
            saudaType: 'sales',
            totalRemaining: roundTo2Decimals(totalSalesPending),
            saudas: salesList
          }
        ]
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error fetching party pending gold saudas',
      error: error.message
    });
  }
};

const closeOrAdjustGoldSauda = async (req, res) => {
  try {
    const { id } = req.params;
    const { mode = 'current_delivered', adjustedWeight, remark } = req.body;

    const sauda = await GoldSauda.findOne({ _id: id, isDeleted: false });
    if (!sauda) {
      return res.status(404).json({ success: false, message: 'Gold sauda not found' });
    }

    if (!sauda.originalQuantity) {
      sauda.originalQuantity = sauda.quantity;
    }

    const currentDelivered = Number(sauda.delivered || 0);
    const currentCross = Number(sauda.crossQuantity || 0);

    if (mode === 'current_delivered') {
      sauda.quantity = roundTo2Decimals(currentDelivered + currentCross);
      sauda.delivered = currentDelivered;
      sauda.status = 'delivered';
      sauda.isFullDeliveredAdjusted = true;
      sauda.adjustmentNote = remark || `Full delivered & closed on ${currentDelivered}g (Original: ${sauda.originalQuantity}g)`;
    } else if (mode === 'adjust_weight') {
      const numWeight = roundTo2Decimals(adjustedWeight);
      if (isNaN(numWeight) || numWeight <= 0) {
        return res.status(400).json({ success: false, message: 'Valid adjusted weight is required' });
      }
      sauda.quantity = numWeight;
      sauda.delivered = roundTo2Decimals(Math.max(0, numWeight - currentCross));
      sauda.status = 'delivered';
      sauda.isFullDeliveredAdjusted = true;
      sauda.adjustmentNote = remark || `Adjusted & closed on ${numWeight}g (Original: ${sauda.originalQuantity}g)`;
    } else if (mode === 'force_close') {
      sauda.delivered = roundTo2Decimals(Math.max(0, sauda.quantity - currentCross));
      sauda.status = 'delivered';
      sauda.isFullDeliveredAdjusted = true;
      sauda.adjustmentNote = remark || 'Force closed as full delivered';
    }

    sauda.updatedBy = req.user._id;
    await sauda.save();

    res.status(200).json({
      success: true,
      message: `Gold Sauda #${sauda.saudaNo} successfully marked full delivered & closed!`,
      data: sauda
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to close/adjust gold sauda',
      error: error.message
    });
  }
};

module.exports = {
  createGoldSauda,
  getAllGoldSaudas,
  getGoldSaudaById,
  updateGoldSauda,
  deleteGoldSauda,
  getPartyPendingGoldSaudas,
  closeOrAdjustGoldSauda,
  crossCutExistingGoldSauda
};
