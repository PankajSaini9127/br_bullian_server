const Invoice = require('../models/Invoice.model');
const SalesInvoice = require('../models/SalesInvoice.model');
const Sauda = require('../models/Sauda.model');
const InvoiceSauda = require('../models/InvoiceSauda.model');
const Party = require('../models/Party.model');
const { generateInvoiceNo } = require('../utils/invoiceGenerator');
const { generateSalesInvoiceNo } = require('../utils/salesInvoiceGenerator');
const { generateSaudaNo } = require('../utils/saudaGenerator');
const { roundToHalf } = require('../utils/rounding.util');
const { sendInvoiceCreatedMessage, sendSaudaCreatedMessage } = require('../utils/whatsapp.service');

/**
 * Create Direct Kachi Invoice (Purchase or Sales)
 * Without Pugga: Direct fine required, Pagga No is optional.
 * Automatically cuts respective pending Kachi saudas.
 */
const createDirectInvoice = async (req, res) => {
  try {
    const {
      invoiceType, // 'purchase' | 'sales'
      partyId,
      invoiceDate,
      fine,
      paggaNo,
      weight,
      touch,
      remark,
      bhavcut,
      isFullCloseSauda,
      closeSaudaId,
      closeSaudaRemark,
      totalAmount
    } = req.body;

    // Validation
    if (!invoiceType || !['purchase', 'sales'].includes(invoiceType)) {
      return res.status(400).json({
        success: false,
        message: 'Invoice type must be either "purchase" or "sales"'
      });
    }

    if (!partyId) {
      return res.status(400).json({
        success: false,
        message: 'Party selection is required'
      });
    }

    if (!invoiceDate) {
      return res.status(400).json({
        success: false,
        message: 'Invoice date is required'
      });
    }

    const fineNumber = Number(fine);
    if (!fine || isNaN(fineNumber) || fineNumber <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Direct fine is required and must be greater than 0'
      });
    }

    const party = await Party.findOne({ _id: partyId, isDeleted: false });
    if (!party) {
      return res.status(404).json({
        success: false,
        message: 'Party not found'
      });
    }

    const roundedFine = roundToHalf(fineNumber);
    const grossWeight = weight !== undefined && weight !== null && weight !== '' ? Number(weight) : roundedFine;
    const touchValue = touch !== undefined && touch !== null && touch !== '' ? Number(touch) : 100;
    const optionalPaggaNo = paggaNo ? String(paggaNo).trim() : '';
    const optionalRemark = remark ? String(remark).trim() : '';

    const hasBhavcut = bhavcut && Number(bhavcut.weight) > 0 && bhavcut.rate !== undefined && bhavcut.rate !== null && bhavcut.rate !== '' && !isNaN(Number(bhavcut.rate));

    // Generate invoice number and sauda number (if bhavcut)
    let invoiceNo = null;
    let saudaNo = null;
    if (invoiceType === 'purchase') {
      [invoiceNo, saudaNo] = await Promise.all([
        generateInvoiceNo(),
        hasBhavcut ? generateSaudaNo() : Promise.resolve(null)
      ]);
    } else {
      [invoiceNo, saudaNo] = await Promise.all([
        generateSalesInvoiceNo(),
        hasBhavcut ? generateSaudaNo() : Promise.resolve(null)
      ]);
    }

    // Create Invoice Document
    let invoice = null;
    if (invoiceType === 'purchase') {
      invoice = await Invoice.create({
        invoiceNo,
        partyId,
        invoiceDate,
        isDirect: true,
        paggaNo: optionalPaggaNo,
        weight: grossWeight,
        touch: touchValue,
        fine: roundedFine,
        remark: optionalRemark,
        totalAmount: Number(totalAmount) || (hasBhavcut ? Number(bhavcut.amount) || 0 : 0),
        isReturn: false,
        createdBy: req.user._id
      });
    } else {
      invoice = await SalesInvoice.create({
        salesInvoiceNo: invoiceNo,
        partyId,
        invoiceDate,
        isDirect: true,
        paggaNo: optionalPaggaNo,
        weight: grossWeight,
        touch: touchValue,
        fine: roundedFine,
        remark: optionalRemark,
        totalAmount: Number(totalAmount) || (hasBhavcut ? Number(bhavcut.amount) || 0 : 0),
        paggaIds: [],
        isReturn: false,
        createdBy: req.user._id
      });
    }

    // Handle Bhavcut Sauda creation
    let bhavcutSauda = null;
    if (hasBhavcut) {
      bhavcutSauda = await Sauda.create({
        saudaNo,
        partyId,
        saudaDate: invoiceDate,
        quantity: Number(bhavcut.weight),
        delivered: Number(bhavcut.weight),
        rate: Number(bhavcut.rate),
        saudaType: invoiceType, // 'purchase' or 'sales'
        saudaCategory: 'kachi',
        isBhavCut: true,
        status: 'delivered',
        createdBy: req.user._id
      });

      if (invoiceType === 'purchase') {
        await Invoice.findByIdAndUpdate(invoice._id, { bhavcutSaudaId: bhavcutSauda._id });
        invoice.bhavcutSaudaId = bhavcutSauda._id;
      } else {
        await SalesInvoice.findByIdAndUpdate(invoice._id, { bhavcutSaudaId: bhavcutSauda._id });
        invoice.bhavcutSaudaId = bhavcutSauda._id;
      }
    }

    // Fetch Respective Kachi Saudas (Purchase saudas for purchase, Sales saudas for sales)
    const saudas = await Sauda.find({
      partyId,
      saudaType: invoiceType,
      saudaCategory: 'kachi',
      status: { $in: ['pending', 'partial', 'cross'] },
      isDeleted: false
    }).sort({ saudaDate: 1, createdAt: 1 });

    const excessFine = bhavcutSauda ? Number(bhavcut.weight) : 0;
    let remainingFine = roundToHalf(Math.max(0, roundedFine - excessFine));
    const invoiceSaudaRecords = [];
    const affectedSaudas = [];

    // Full Close Sauda check
    if (isFullCloseSauda) {
      const targetSaudaId = closeSaudaId || (saudas.length > 0 ? saudas[0]._id : null);
      let targetSauda = null;
      if (targetSaudaId) {
        targetSauda = saudas.find(s => s._id.toString() === targetSaudaId.toString()) || await Sauda.findById(targetSaudaId);
      }
      if (targetSauda) {
        const prevDelivered = Number(targetSauda.delivered) || 0;
        const newTotalDelivered = prevDelivered + roundedFine;

        if (!targetSauda.originalQuantity) {
          targetSauda.originalQuantity = targetSauda.quantity;
        }
        targetSauda.quantity = newTotalDelivered;
        targetSauda.delivered = newTotalDelivered;
        targetSauda.status = 'delivered';
        targetSauda.isFullDeliveredAdjusted = true;
        targetSauda.adjustmentNote = closeSaudaRemark || `Full delivered on ${roundedFine}g (Original: ${targetSauda.originalQuantity}g)`;
        targetSauda.updatedBy = req.user._id;
        await targetSauda.save();

        invoiceSaudaRecords.push({
          invoiceId: invoice._id,
          saudaId: targetSauda._id,
          weight: roundedFine,
          fine: roundedFine,
          createdBy: req.user._id
        });

        affectedSaudas.push({
          saudaId: targetSauda._id,
          saudaNo: targetSauda.saudaNo,
          cutFine: roundedFine,
          status: 'delivered'
        });

        remainingFine = 0;
      }
    }

    // Cut Saudas in FIFO order
    for (const sauda of saudas) {
      if (remainingFine <= 0) break;

      const saudaRemainingQty = roundToHalf(Number(sauda.quantity) - Number(sauda.delivered) - (sauda.crossQuantity || 0));
      if (saudaRemainingQty <= 0) continue;

      const fineToUse = roundToHalf(Math.min(remainingFine, saudaRemainingQty));
      if (fineToUse <= 0) break;

      sauda.delivered = roundToHalf(Number(sauda.delivered) + fineToUse);
      const isDelivered = (sauda.delivered + (sauda.crossQuantity || 0)) >= Number(sauda.quantity);
      sauda.status = isDelivered ? 'delivered' : 'partial';
      sauda.updatedBy = req.user._id;
      await sauda.save();

      invoiceSaudaRecords.push({
        invoiceId: invoice._id,
        saudaId: sauda._id,
        weight: fineToUse,
        fine: fineToUse,
        createdBy: req.user._id
      });

      affectedSaudas.push({
        saudaId: sauda._id,
        saudaNo: sauda.saudaNo,
        cutFine: fineToUse,
        status: sauda.status
      });

      remainingFine = roundToHalf(remainingFine - fineToUse);
    }

    if (invoiceSaudaRecords.length > 0) {
      await InvoiceSauda.insertMany(invoiceSaudaRecords);
    }

    // Background WhatsApp Notification
    try {
      const populatedInvoice = invoice.toObject();
      populatedInvoice.partyId = party;
      sendInvoiceCreatedMessage(populatedInvoice, invoiceType).catch(err => {
        console.error('[DirectInvoice WhatsApp] Error sending invoice msg:', err.message);
      });
      if (bhavcutSauda) {
        sendSaudaCreatedMessage(bhavcutSauda).catch(err => {
          console.error('[DirectInvoice WhatsApp] Error sending bhavcut sauda msg:', err.message);
        });
      }
    } catch (err) {
      console.error('[DirectInvoice WhatsApp] Trigger error:', err.message);
    }

    return res.status(201).json({
      success: true,
      message: `Direct ${invoiceType === 'purchase' ? 'Purchase' : 'Sales'} invoice created successfully`,
      data: {
        invoice,
        invoiceType,
        totalFine: roundedFine,
        cutSaudasCount: affectedSaudas.length,
        affectedSaudas,
        uncutFine: remainingFine,
        bhavcutSauda
      }
    });

  } catch (error) {
    console.error('Error creating direct invoice:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to create direct invoice',
      error: error.message
    });
  }
};

/**
 * Get all Direct Kachi Invoices (Purchase & Sales)
 */
const getAllDirectInvoices = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      type, // 'purchase' | 'sales' | 'all'
      partyId,
      startDate,
      endDate,
      search
    } = req.query;

    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 20;

    // Filters for base query
    const baseFilter = { isDeleted: false, isDirect: true };

    if (partyId) {
      baseFilter.partyId = partyId;
    }

    if (startDate || endDate) {
      baseFilter.invoiceDate = {};
      if (startDate) {
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);
        baseFilter.invoiceDate.$gte = start;
      }
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        baseFilter.invoiceDate.$lte = end;
      }
    }

    let purchaseInvoices = [];
    let salesInvoices = [];

    if (!type || type === 'all' || type === 'purchase') {
      const pFilter = { ...baseFilter };
      if (search) {
        const { escapeRegex } = require('../utils/sanitize');
        pFilter.invoiceNo = { $regex: escapeRegex(String(search).trim()), $options: 'i' };
      }
      purchaseInvoices = await Invoice.find(pFilter)
        .populate('partyId', 'partyName partyCode mobileNumber city')
        .populate('bhavcutSaudaId', 'saudaNo rate quantity')
        .sort({ invoiceDate: -1, createdAt: -1 })
        .lean();

      purchaseInvoices = purchaseInvoices.map(inv => ({
        ...inv,
        invoiceType: 'purchase',
        displayInvoiceNo: inv.invoiceNo
      }));
    }

    if (!type || type === 'all' || type === 'sales') {
      const sFilter = { ...baseFilter };
      if (search) {
        const { escapeRegex } = require('../utils/sanitize');
        sFilter.salesInvoiceNo = { $regex: escapeRegex(String(search).trim()), $options: 'i' };
      }
      salesInvoices = await SalesInvoice.find(sFilter)
        .populate('partyId', 'partyName partyCode mobileNumber city')
        .populate('bhavcutSaudaId', 'saudaNo rate quantity')
        .sort({ invoiceDate: -1, createdAt: -1 })
        .lean();

      salesInvoices = salesInvoices.map(inv => ({
        ...inv,
        invoiceType: 'sales',
        displayInvoiceNo: inv.salesInvoiceNo
      }));
    }

    // Merge and sort
    let allInvoices = [...purchaseInvoices, ...salesInvoices].sort((a, b) => {
      const dateA = new Date(a.invoiceDate).getTime();
      const dateB = new Date(b.invoiceDate).getTime();
      if (dateB !== dateA) return dateB - dateA;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    const totalCount = allInvoices.length;
    const startIndex = (pageNum - 1) * limitNum;
    const paginatedInvoices = allInvoices.slice(startIndex, startIndex + limitNum);

    // Fetch sauda cuts for these paginated invoices
    const invoiceIds = paginatedInvoices.map(inv => inv._id);
    const cuts = await InvoiceSauda.find({ invoiceId: { $in: invoiceIds }, isDeleted: false })
      .populate('saudaId', 'saudaNo saudaDate quantity delivered rate status')
      .lean();

    const cutsByInvoice = {};
    cuts.forEach(c => {
      const key = c.invoiceId.toString();
      if (!cutsByInvoice[key]) cutsByInvoice[key] = [];
      cutsByInvoice[key].push(c);
    });

    const formattedInvoices = paginatedInvoices.map(inv => ({
      ...inv,
      saudaCuts: cutsByInvoice[inv._id.toString()] || [],
      totalCutFine: (cutsByInvoice[inv._id.toString()] || []).reduce((sum, c) => sum + (Number(c.fine) || 0), 0)
    }));

    return res.status(200).json({
      success: true,
      data: {
        invoices: formattedInvoices,
        pagination: {
          total: totalCount,
          page: pageNum,
          limit: limitNum,
          pages: Math.ceil(totalCount / limitNum) || 1
        }
      }
    });

  } catch (error) {
    console.error('Error fetching direct invoices:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch direct invoices',
      error: error.message
    });
  }
};

/**
 * Get Direct Invoice by ID
 */
const getDirectInvoiceById = async (req, res) => {
  try {
    const { id } = req.params;
    const { type } = req.query; // 'purchase' | 'sales'

    let invoice = null;
    let invoiceType = type;

    if (type === 'purchase') {
      invoice = await Invoice.findOne({ _id: id, isDeleted: false })
        .populate('partyId')
        .populate('bhavcutSaudaId')
        .lean();
    } else if (type === 'sales') {
      invoice = await SalesInvoice.findOne({ _id: id, isDeleted: false })
        .populate('partyId')
        .populate('bhavcutSaudaId')
        .lean();
    } else {
      // Try finding in both
      invoice = await Invoice.findOne({ _id: id, isDeleted: false })
        .populate('partyId')
        .populate('bhavcutSaudaId')
        .lean();
      if (invoice) {
        invoiceType = 'purchase';
      } else {
        invoice = await SalesInvoice.findOne({ _id: id, isDeleted: false })
          .populate('partyId')
          .populate('bhavcutSaudaId')
          .lean();
        if (invoice) invoiceType = 'sales';
      }
    }

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: 'Direct invoice not found'
      });
    }

    const saudaCuts = await InvoiceSauda.find({ invoiceId: id, isDeleted: false })
      .populate('saudaId')
      .lean();

    return res.status(200).json({
      success: true,
      data: {
        invoice: {
          ...invoice,
          invoiceType,
          displayInvoiceNo: invoice.invoiceNo || invoice.salesInvoiceNo,
          saudaCuts
        }
      }
    });

  } catch (error) {
    console.error('Error fetching direct invoice by ID:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch direct invoice',
      error: error.message
    });
  }
};

/**
 * Delete Direct Invoice and Revert Sauda Cuts
 */
const deleteDirectInvoice = async (req, res) => {
  try {
    const { id } = req.params;
    const { type } = req.query; // 'purchase' | 'sales'

    let invoice = null;
    let isPurchase = true;

    if (type === 'sales') {
      invoice = await SalesInvoice.findOne({ _id: id, isDeleted: false });
      isPurchase = false;
    } else if (type === 'purchase') {
      invoice = await Invoice.findOne({ _id: id, isDeleted: false });
      isPurchase = true;
    } else {
      invoice = await Invoice.findOne({ _id: id, isDeleted: false });
      if (!invoice) {
        invoice = await SalesInvoice.findOne({ _id: id, isDeleted: false });
        isPurchase = false;
      }
    }

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: 'Direct invoice not found or already deleted'
      });
    }

    // 1. Find all InvoiceSauda cuts to reverse
    const invoiceSaudaCuts = await InvoiceSauda.find({ invoiceId: id, isDeleted: false });

    for (const cut of invoiceSaudaCuts) {
      const sauda = await Sauda.findById(cut.saudaId);
      if (sauda) {
        const cutFine = Number(cut.fine) || Number(cut.weight) || 0;
        const currentDelivered = Number(sauda.delivered) || 0;
        const newDelivered = Math.max(0, currentDelivered - cutFine);

        // Recalculate status
        const crossQty = Number(sauda.crossQuantity) || 0;
        const targetQty = Number(sauda.quantity) || 0;
        let newStatus = 'pending';
        if (newDelivered <= 0) {
          newStatus = crossQty > 0 ? 'cross' : 'pending';
        } else if ((newDelivered + crossQty) >= targetQty) {
          newStatus = 'delivered';
        } else {
          newStatus = 'partial';
        }

        sauda.delivered = newDelivered;
        sauda.status = newStatus;
        sauda.updatedBy = req.user._id;
        await sauda.save();
      }

      cut.isDeleted = true;
      cut.deletedBy = req.user._id;
      await cut.save();
    }

    // 2. If bhavcutSauda was created, soft delete it
    if (invoice.bhavcutSaudaId) {
      await Sauda.findByIdAndUpdate(invoice.bhavcutSaudaId, {
        isDeleted: true,
        deletedBy: req.user._id
      });
    }

    // 3. Soft delete the invoice
    invoice.isDeleted = true;
    invoice.deletedBy = req.user._id;
    await invoice.save();

    return res.status(200).json({
      success: true,
      message: `Direct ${isPurchase ? 'purchase' : 'sales'} invoice deleted and sauda cuts reversed successfully`
    });

  } catch (error) {
    console.error('Error deleting direct invoice:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete direct invoice',
      error: error.message
    });
  }
};

module.exports = {
  createDirectInvoice,
  getAllDirectInvoices,
  getDirectInvoiceById,
  deleteDirectInvoice
};
