const GoldSauda = require('../models/GoldSauda.model');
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
      remarks
    } = req.body;

    if (!partyId || !saudaDate || !quantity || !rate || !saudaType) {
      return res.status(400).json({
        success: false,
        message: 'Party, Sauda Date, Quantity, Rate, and Sauda Type are required'
      });
    }

    const saudaNo = await generateGoldSaudaNo();
    const cleanQty = roundTo2Decimals(quantity);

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
      message: 'Gold Sauda created successfully',
      data: { sauda: populated }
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
      const del = Number(s.delivered) || 0;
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

    if (existing.delivered > 0 && quantity < existing.delivered) {
      return res.status(400).json({
        success: false,
        message: `Quantity cannot be less than already delivered quantity (${existing.delivered}g)`
      });
    }

    const cleanQty = roundTo2Decimals(quantity);
    const newStatus = existing.delivered >= cleanQty ? 'delivered' : (existing.delivered > 0 ? 'partial' : 'pending');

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

    sauda.isDeleted = true;
    sauda.deletedBy = req.user._id;
    await sauda.save();

    res.status(200).json({ success: true, message: 'Gold Sauda deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error deleting gold sauda', error: error.message });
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
      const rem = Math.max(0, qty - del);
      return {
        _id: s._id,
        saudaNo: s.saudaNo,
        saudaDate: s.saudaDate,
        quantity: qty,
        delivered: del,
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

    if (mode === 'current_delivered') {
      sauda.quantity = currentDelivered;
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
      sauda.delivered = numWeight;
      sauda.status = 'delivered';
      sauda.isFullDeliveredAdjusted = true;
      sauda.adjustmentNote = remark || `Adjusted & closed on ${numWeight}g (Original: ${sauda.originalQuantity}g)`;
    } else if (mode === 'force_close') {
      sauda.delivered = sauda.quantity;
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
  closeOrAdjustGoldSauda
};
