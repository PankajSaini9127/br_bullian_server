const Party = require('../models/Party.model');
const Invoice = require('../models/Invoice.model');
const Pugga = require('../models/Pugga.model');
const SalesInvoice = require('../models/SalesInvoice.model');
const InvoiceSauda = require('../models/InvoiceSauda.model');
const Sauda = require('../models/Sauda.model');
const SaudaCrosscut = require('../models/SaudaCrosscut.model');
const GoldSaudaCrosscut = require('../models/GoldSaudaCrosscut.model');
const Payment = require('../models/Payment.model');
const Note = require('../models/Note.model');
const PakkiSalePurchase = require('../models/PakkiSalePurchase.model');
const GoldInvoice = require('../models/GoldInvoice.model');
const GoldInvoiceSauda = require('../models/GoldInvoiceSauda.model');
const GoldSauda = require('../models/GoldSauda.model');
const GoldPalta = require('../models/GoldPalta.model');
const { roundToHalf } = require('../utils/rounding.util');
const { generateSaudaNo } = require('../utils/saudaGenerator');
const { generateGoldSaudaNo, roundTo2Decimals } = require('../utils/goldGenerators');

const createParty = async (req, res) => {
  try {
    const { partyName, contactNo, address, email, gstin, openingBalance, openingBalanceType } = req.body;

    if (!partyName || !contactNo) {
      return res.status(400).json({ 
        success: false, 
        message: 'Party name and contact number are required' 
      });
    }

    const party = await Party.create({
      partyName,
      contactNo,
      address,
      email,
      gstin,
      openingBalance: openingBalance ? Math.abs(Number(openingBalance)) : 0,
      openingBalanceType: openingBalanceType === 'dena' ? 'dena' : 'lena',
      createdBy: req.user._id
    });

    res.status(201).json({
      success: true,
      message: 'Party created successfully',
      data: { party }
    });
  } catch (error) {
    console.error('Create Party Error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Error creating party', 
      error: error.message 
    });
  }
};

const { escapeRegex, parsePagination } = require('../utils/sanitize');
const getPartyDropdown = async (req, res) => {
  try {
    const { search } = req.query;
    const filter = { isDeleted: false };

    if (search) {
      const safeSearch = escapeRegex(String(search).trim());
      filter.$or = [
        { partyName: { $regex: safeSearch, $options: 'i' } },
        { contactNo: { $regex: safeSearch, $options: 'i' } }
      ];
    }

    const parties = await Party.find(filter)
      .select('_id partyName')
      .sort({ partyName: 1 })
      .limit(10);

    res.status(200).json({
      success: true,
      data: { parties }
    });
  } catch (error) {
    console.error('Get Party Dropdown Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching parties',
      error: error.message
    });
  }
};

const getAllParties = async (req, res) => {
  try {
    const { search, page = 1, limit = 10 } = req.query;
    const filter = { isDeleted: false };

    if (search) {
      const safeSearch = escapeRegex(String(search).trim());
      filter.$or = [
        { partyName: { $regex: safeSearch, $options: 'i' } },
        { contactNo: { $regex: safeSearch, $options: 'i' } },
        { email: { $regex: safeSearch, $options: 'i' } },
        { gstin: { $regex: safeSearch, $options: 'i' } }
      ];
    }

    const { pageNum, limitNum, skip } = parsePagination(page, limit, { defaultLimit: 10, maxLimit: 500 });


    const [parties, total] = await Promise.all([
      Party.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limitNum),
      Party.countDocuments(filter)
    ]);

    res.status(200).json({
      success: true,
      data: {
        parties,
        pagination: {
          currentPage: pageNum,
          totalPages: Math.ceil(total / limitNum),
          totalItems: total,
          itemsPerPage: limitNum
        }
      }
    });
  } catch (error) {
    console.error('Get All Parties Error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Error fetching parties', 
      error: error.message 
    });
  }
};

const getPartyById = async (req, res) => {
  try {
    const party = await Party.findOne({ _id: req.params.id,   });
    
    if (!party) {
      return res.status(404).json({ 
        success: false, 
        message: 'Party not found' 
      });
    }

    res.status(200).json({
      success: true,
      data: { party }
    });
  } catch (error) {
    console.error('Get Party By ID Error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Error fetching party', 
      error: error.message 
    });
  }
};

const updateParty = async (req, res) => {
  try {
    const { partyName, contactNo, address, email, gstin, isActive, openingBalance, openingBalanceType } = req.body;

    const updateData = { 
      partyName, 
      contactNo, 
      address, 
      email, 
      gstin, 
      isActive, 
      updatedBy: req.user._id 
    };

    if (openingBalance !== undefined) {
      updateData.openingBalance = Math.abs(Number(openingBalance)) || 0;
    }
    if (openingBalanceType !== undefined) {
      updateData.openingBalanceType = openingBalanceType === 'dena' ? 'dena' : 'lena';
    }

    const party = await Party.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    );

    if (!party) {
      return res.status(404).json({ 
        success: false, 
        message: 'Party not found' 
      });
    }

    res.status(200).json({
      success: true,
      message: 'Party updated successfully',
      data: { party }
    });
  } catch (error) {
    console.error('Update Party Error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Error updating party', 
      error: error.message 
    });
  }
};

const deleteParty = async (req, res) => {
  try {
    const party = await Party.findByIdAndUpdate(
      req.params.id,
      { isDeleted: true, deletedBy: req.user._id },
      { new: true }
    );

    if (!party) {
      return res.status(404).json({ 
        success: false, 
        message: 'Party not found' 
      });
    }

    res.status(200).json({
      success: true,
      message: 'Party deleted successfully'
    });
  } catch (error) {
    console.error('Delete Party Error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Error deleting party', 
      error: error.message 
    });
  }
};

const sortLedgerEntries = (list) => {
  return list.sort((a, b) => {
    const dtA = a.date ? new Date(a.date) : new Date(0);
    const dtB = b.date ? new Date(b.date) : new Date(0);
    const dayA = !isNaN(dtA.getTime()) ? dtA.toISOString().slice(0, 10) : '';
    const dayB = !isNaN(dtB.getTime()) ? dtB.toISOString().slice(0, 10) : '';

    if (dayA !== dayB) {
      return dayA < dayB ? -1 : 1;
    }

    const createdA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const createdB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (createdA !== createdB) {
      return createdA - createdB;
    }

    return dtA.getTime() - dtB.getTime();
  });
};

const fetchPartyLedgerData = async (partyId, startDate, endDate) => {
  const party = await Party.findOne({ _id: partyId, isDeleted: false });
  if (!party) {
    throw new Error('Party not found');
  }

    const dateFilter = {};
    if (startDate || endDate) {
      if (startDate) {
        // Start of the day (00:00:00.000)
        dateFilter.$gte = new Date(startDate.includes('T') ? startDate : `${startDate}T00:00:00.000Z`);
      }
      if (endDate) {
        // End of the day (23:59:59.999)
        dateFilter.$lte = new Date(endDate.includes('T') ? endDate : `${endDate}T23:59:59.999Z`);
      }
    }

    const invoiceFilter = { partyId, isDeleted: false, isMetalPalta: { $ne: true } };
    const salesFilter = { partyId, isDeleted: false };
    const paymentFilter = {
      partyId,
      isDeleted: false,
      $or: [{ noteId: null }, { noteId: { $exists: false } }]
    };
    const noteFilter = { partyId, isDeleted: false };
    const pakkiFilter = { partyId, isDeleted: false };
    if (startDate || endDate) {
      invoiceFilter.invoiceDate = dateFilter;
      salesFilter.invoiceDate = dateFilter;
      paymentFilter.paymentDate = dateFilter;
      noteFilter.date = dateFilter;
      pakkiFilter.date = dateFilter;
    }

    // Fetch incoming invoices
    const incomingInvoices = await Invoice.find(invoiceFilter).sort({ createdAt: -1 });
    const incomingInvoiceIds = incomingInvoices.map(inv => inv._id);

    // Fetch sauda cuts for these invoices
    const invoiceSaudaCuts = await InvoiceSauda.find({ invoiceId: { $in: incomingInvoiceIds }, isDeleted: false })
      .populate('saudaId', 'saudaNo saudaDate quantity delivered rate status isBhavCut');

    const saudaCutsByInvoice = {};
    invoiceSaudaCuts.forEach(cut => {
      if (!cut.saudaId) return;
      const key = cut.invoiceId.toString();
      if (!saudaCutsByInvoice[key]) saudaCutsByInvoice[key] = [];
      saudaCutsByInvoice[key].push({
        saudaId: cut.saudaId._id,
        saudaNo: cut.saudaId.saudaNo,
        saudaDate: cut.saudaId.saudaDate,
        quantity: cut.saudaId.quantity,
        delivered: cut.saudaId.delivered,
        rate: cut.saudaId.rate,
        status: cut.saudaId.status,
        cutWeight: cut.weight,
        cutFine: cut.fine,
        isBhavCut: cut.saudaId.isBhavCut
      });
    });

    // Fetch sales invoices
    const salesInvoices = await SalesInvoice.find(salesFilter)
      .populate('paggaIds', 'weight touch')
      .sort({ createdAt: -1 });
    const salesInvoiceIds = salesInvoices.map(si => si._id);

    // Fetch sauda cuts for sales invoices
    const salesSaudaCuts = await InvoiceSauda.find({ invoiceId: { $in: salesInvoiceIds }, isDeleted: false })
      .populate('saudaId', 'saudaNo saudaDate quantity delivered rate status isBhavCut');

    const salesSaudaCutsByInvoice = {};
    salesSaudaCuts.forEach(cut => {
      if (!cut.saudaId) return;
      const key = cut.invoiceId.toString();
      if (!salesSaudaCutsByInvoice[key]) salesSaudaCutsByInvoice[key] = [];
      salesSaudaCutsByInvoice[key].push({
        saudaId: cut.saudaId._id,
        saudaNo: cut.saudaId.saudaNo,
        saudaDate: cut.saudaId.saudaDate,
        quantity: cut.saudaId.quantity,
        delivered: cut.saudaId.delivered,
        rate: cut.saudaId.rate,
        status: cut.saudaId.status,
        cutWeight: cut.weight,
        cutFine: cut.fine,
        isBhavCut: cut.saudaId.isBhavCut
      });
    });

    // Fetch PakkiSalePurchase records
    const pakkiRecords = await PakkiSalePurchase.find(pakkiFilter).sort({ date: -1 });
    const pakkiRecordIds = pakkiRecords.map(r => r._id);

    // Fetch sauda cuts for pakki records
    const pakkiSaudaCuts = await InvoiceSauda.find({ invoiceId: { $in: pakkiRecordIds }, isDeleted: false })
      .populate('saudaId', 'saudaNo saudaDate quantity delivered rate status isBhavCut');

    const saudaCutsByPakki = {};
    pakkiSaudaCuts.forEach(cut => {
      if (!cut.saudaId) return;
      const key = cut.invoiceId.toString();
      if (!saudaCutsByPakki[key]) saudaCutsByPakki[key] = [];
      saudaCutsByPakki[key].push({
        saudaId: cut.saudaId._id,
        saudaNo: cut.saudaId.saudaNo,
        saudaDate: cut.saudaId.saudaDate,
        quantity: cut.saudaId.quantity,
        delivered: cut.saudaId.delivered,
        rate: cut.saudaId.rate,
        status: cut.saudaId.status,
        cutWeight: cut.weight,
        cutFine: cut.fine,
        isBhavCut: cut.saudaId.isBhavCut
      });
    });

    // Fetch Gold Invoices (Deliveries - Purchase & Sales)
    const goldInvoiceFilter = { partyId, isDeleted: false };
    if (startDate || endDate) {
      goldInvoiceFilter.invoiceDate = dateFilter;
    }
    const goldInvoices = await GoldInvoice.find(goldInvoiceFilter).sort({ createdAt: -1 });
    const goldInvoiceIds = goldInvoices.map(inv => inv._id);

    // Fetch sauda cuts for gold invoices
    const goldInvoiceSaudaCuts = await GoldInvoiceSauda.find({ invoiceId: { $in: goldInvoiceIds }, isDeleted: false })
      .populate('saudaId', 'saudaNo saudaDate quantity delivered rate status isBhavCut ratePer goldCategory');

    const goldSaudaCutsByInvoice = {};
    goldInvoiceSaudaCuts.forEach(cut => {
      if (!cut.saudaId) return;
      const key = cut.invoiceId.toString();
      if (!goldSaudaCutsByInvoice[key]) goldSaudaCutsByInvoice[key] = [];
      const ratePer = cut.saudaId.ratePer || 10;
      goldSaudaCutsByInvoice[key].push({
        saudaId: cut.saudaId._id,
        saudaNo: cut.saudaId.saudaNo,
        saudaDate: cut.saudaId.saudaDate,
        quantity: cut.saudaId.quantity,
        delivered: cut.saudaId.delivered,
        rate: cut.saudaId.rate,
        ratePer,
        status: cut.saudaId.status,
        cutWeight: cut.weight,
        cutFine: cut.fine,
        isBhavCut: cut.saudaId.isBhavCut,
        goldCategory: cut.saudaId.goldCategory || 'fine',
        amount: Math.round((cut.fine * (cut.saudaId.rate || 0)) / ratePer)
      });
    });

    // Build ledger entries
    const entries = [];

    for (const inv of incomingInvoices) {
      const cuts = saudaCutsByInvoice[inv._id.toString()] || [];
      const totalWeight = cuts.length > 0
        ? cuts.reduce((s, c) => s + (c.cutWeight || 0), 0)
        : (Number(inv.weight) || Number(inv.fine) || 0);
      const totalFine = cuts.length > 0
        ? cuts.reduce((s, c) => s + (c.cutFine || 0), 0)
        : (Number(inv.fine) || Number(inv.weight) || 0);
      const isReturn = inv.isReturn || false;
      entries.push({
        date: inv.invoiceDate,
        createdAt: inv.createdAt,
        type: isReturn ? 'Purchase Return' : 'Purchase',
        invoiceNo: inv.invoiceNo,
        totalWeight: isReturn ? -totalWeight : totalWeight,
        totalFine: isReturn ? -totalFine : totalFine,
        saudaCuts: cuts,
        isReturn,
        creditDebitType: isReturn ? 'credit' : 'debit'
      });
    }

    for (const si of salesInvoices) {
      const cuts = salesSaudaCutsByInvoice[si._id.toString()] || [];
      const puggas = si.paggaIds || [];
      const totalWeight = cuts.length > 0
        ? cuts.reduce((s, c) => s + (c.cutWeight || 0), 0)
        : (Number(si.weight) || Number(si.fine) || 0);
      const totalFine = cuts.length > 0
        ? cuts.reduce((s, c) => s + (c.cutFine || 0), 0)
        : (Number(si.fine) || Number(si.weight) || 0);
      const isReturn = si.isReturn || false;
      entries.push({
        date: si.invoiceDate,
        createdAt: si.createdAt,
        type: isReturn ? 'sales-return' : 'sales',
        invoiceNo: si.salesInvoiceNo,
        totalWeight: isReturn ? -totalWeight : totalWeight,
        totalFine: isReturn ? -totalFine : totalFine,
        saudaCuts: cuts,
        puggaCount: puggas.length,
        isReturn,
        creditDebitType: isReturn ? 'credit' : 'debit'
      });
    }

    for (const record of pakkiRecords) {
      const cuts = saudaCutsByPakki[record._id.toString()] || [];
      const totalWeight = cuts.reduce((s, c) => s + (c.cutWeight || 0), 0);
      const totalFine = cuts.reduce((s, c) => s + (c.cutFine || 0), 0);
      const isBuy = record.type === 'buy';
      entries.push({
        date: record.date,
        createdAt: record.createdAt,
        type: isBuy ? 'Purchase' : 'sales',
        invoiceNo: record.invoiceNo,
        totalWeight: totalWeight || record.weight,
        totalFine: totalFine || record.weight,
        saudaCuts: cuts,
        isReturn: false,
        creditDebitType: isBuy ? 'debit' : 'credit'
      });
    }

    for (const gInv of goldInvoices) {
      const cuts = goldSaudaCutsByInvoice[gInv._id.toString()] || [];
      const isPur = gInv.invoiceType === 'purchase';
      const isReturn = gInv.isReturn || false;

      const cutsAmount = cuts.reduce((sum, c) => sum + (c.amount || 0), 0);
      let amount = Number(gInv.totalAmount) || cutsAmount || 0;
      if (amount === 0 && gInv.rate > 0 && gInv.totalFineWeight > 0) {
        amount = Math.round((gInv.totalFineWeight * gInv.rate) / (gInv.ratePer || 10));
      }

      const type = isPur
        ? (isReturn ? 'Gold Purchase Return' : 'Gold Purchase')
        : (isReturn ? 'Gold Sales Return' : 'Gold Sales');

      entries.push({
        date: gInv.invoiceDate,
        createdAt: gInv.createdAt,
        type,
        metal: 'gold',
        invoiceNo: gInv.invoiceNo,
        goldType: gInv.goldType,
        totalWeight: isReturn ? -(gInv.totalGrossWeight || 0) : (gInv.totalGrossWeight || 0),
        totalFine: isReturn ? -(gInv.totalFineWeight || 0) : (gInv.totalFineWeight || 0),
        rate: gInv.rate || (cuts[0]?.rate || 0),
        ratePer: gInv.ratePer || 10,
        amount: Math.round(amount),
        totalAmount: Math.round(amount),
        saudaCuts: cuts,
        kachaItems: gInv.kachaItems || [],
        isReturn,
        creditDebitType: isPur ? (isReturn ? 'credit' : 'debit') : (isReturn ? 'debit' : 'credit')
      });
    }

    // Fetch payments
    const payments = await Payment.find(paymentFilter)
      .sort({ createdAt: -1 });

    for (const payment of payments) {
      entries.push({
        date: payment.paymentDate,
        createdAt: payment.createdAt,
        type: 'payment',
        paymentType: payment.paymentType,
        paymentNo: payment.paymentNo,
        amount: payment.amount,
        paymentMode: payment.paymentMode,
        remark: payment.remark
      });
    }

    // Fetch credit/debit notes
    const notes = await Note.find(noteFilter).sort({ createdAt: -1 });

    for (const note of notes) {
      entries.push({
        date: note.date,
        createdAt: note.createdAt,
        type: note.noteType === 'credit' ? 'credit-note' : 'debit-note',
        noteNo: note.noteNo,
        reason: note.reason,
        amount: note.amount,
        fine: note.fine,
        creditDebitType: note.noteType === 'credit' ? 'credit' : 'debit'
      });
    }

    // Sort all entries by date ascending (old first date), then by createdAt ascending
    sortLedgerEntries(entries);

    // Totals
    const totalIncomingWeight = entries.filter(e => e.type === 'Purchase').reduce((s, e) => s + e.totalWeight, 0);
    const totalIncomingFine = entries.filter(e => e.type === 'Purchase').reduce((s, e) => s + e.totalFine, 0);
    const totalSalesWeight = entries.filter(e => e.type === 'sales').reduce((s, e) => s + e.totalWeight, 0);
    const totalSalesReturnWeight = entries.filter(e => e.type === 'sales-return' || e.type === 'Purchase Return').reduce((s, e) => s + Math.abs(e.totalWeight), 0);
    const totalSalesFine = entries.filter(e => e.type === 'sales').reduce((s, e) => s + e.totalFine, 0);
    const totalSalesReturnFine = entries.filter(e => e.type === 'sales-return' || e.type === 'Purchase Return').reduce((s, e) => s + Math.abs(e.totalFine), 0);
    const totalIncomingPayment = entries.filter(e => e.type === 'payment' && e.paymentType === 'incoming').reduce((s, e) => s + (e.amount || 0), 0);
    const totalOutgoingPayment = entries.filter(e => e.type === 'payment' && e.paymentType === 'outgoing').reduce((s, e) => s + (e.amount || 0), 0);
    const totalCreditNoteAmount = entries.filter(e => e.type === 'credit-note').reduce((s, e) => s + (e.amount || 0), 0);
    const totalDebitNoteAmount = entries.filter(e => e.type === 'debit-note').reduce((s, e) => s + (e.amount || 0), 0);
    const totalCreditNoteFine = entries.filter(e => e.type === 'credit-note').reduce((s, e) => s + (e.fine || 0), 0);
    const totalDebitNoteFine = entries.filter(e => e.type === 'debit-note').reduce((s, e) => s + (e.fine || 0), 0);

    // Pending saudas for this party (include 'cross' for partially cross-cut saudas)
    const rawPendingSaudas = await Sauda.find({
      partyId,
      status: { $in: ['pending', 'partial', 'cross'] },
      isDeleted: false
    }).sort({ saudaDate: -1 });

    const pendingSaudas = rawPendingSaudas.filter(s => {
      const qty = parseFloat(s.quantity) || 0;
      const delivered = parseFloat(s.delivered) || 0;
      const crossQty = parseFloat(s.crossQuantity) || 0;
      return (qty - delivered - crossQty) > 0.001;
    });

    // Calculate pending saudas metrics (Category-wise & Overall)
    const categoryConfig = [
      { key: 'kachi', label: 'Kachi (à¤•à¤šà¥à¤šà¥€)' },
      { key: 'chorsa-999', label: 'Chorsa 999 (à¤šà¥Œà¤°à¤¸à¤¾)' },
      { key: 'bank-9999', label: 'Bank 9999 (à¤¬à¥ˆà¤‚à¤•)' }
    ];

    const byCategory = {};
    categoryConfig.forEach(cat => {
      byCategory[cat.key] = {
        key: cat.key,
        label: cat.label,
        purchasePendingQty: 0,
        purchaseTotalValue: 0,
        purchaseAvgRate: 0,
        purchaseTotalAmount: 0,
        salesPendingQty: 0,
        salesTotalValue: 0,
        salesAvgRate: 0,
        salesTotalAmount: 0,
        netPendingQty: 0,
        absNetQty: 0,
        isNetLeni: false,
        isNetDeni: false,
        netAvgRate: 0,
        netText: '0.00 g (à¤¬à¤°à¤¾à¤¬à¤°)',
        saudas: []
      };
    });

    let purchasePendingQty = 0;
    let purchaseTotalValue = 0;
    let salesPendingQty = 0;
    let salesTotalValue = 0;

    pendingSaudas.forEach(s => {
      const qty = parseFloat(s.quantity) || 0;
      const delivered = parseFloat(s.delivered) || 0;
      const crossQty = parseFloat(s.crossQuantity) || 0;
      const pending = Math.max(0, qty - delivered - crossQty);
      const rate = parseFloat(s.rate) || 0;
      const catKey = s.saudaCategory || 'kachi';

      if (!byCategory[catKey]) {
        byCategory[catKey] = {
          key: catKey,
          label: catKey,
          purchasePendingQty: 0,
          purchaseTotalValue: 0,
          purchaseAvgRate: 0,
          purchaseTotalAmount: 0,
          salesPendingQty: 0,
          salesTotalValue: 0,
          salesAvgRate: 0,
          salesTotalAmount: 0,
          netPendingQty: 0,
          absNetQty: 0,
          isNetLeni: false,
          isNetDeni: false,
          netAvgRate: 0,
          netText: '0.00 g (à¤¬à¤°à¤¾à¤¬à¤°)',
          saudas: []
        };
      }

      byCategory[catKey].saudas.push(s);

      if (s.saudaType === 'purchase') {
        purchasePendingQty += pending;
        purchaseTotalValue += (pending * rate);
        byCategory[catKey].purchasePendingQty += pending;
        byCategory[catKey].purchaseTotalValue += (pending * rate);
      } else if (s.saudaType === 'sales') {
        salesPendingQty += pending;
        salesTotalValue += (pending * rate);
        byCategory[catKey].salesPendingQty += pending;
        byCategory[catKey].salesTotalValue += (pending * rate);
      }
    });

    // Compute averages and net for each category
    const categorySummaries = Object.values(byCategory).map(cat => {
      const pAvg = cat.purchasePendingQty > 0 ? Math.round(cat.purchaseTotalValue / cat.purchasePendingQty) : 0;
      const sAvg = cat.salesPendingQty > 0 ? Math.round(cat.salesTotalValue / cat.salesPendingQty) : 0;
      const net = cat.purchasePendingQty - cat.salesPendingQty;
      const absNet = Math.abs(net);
      const netAvg = net > 0 ? pAvg : (net < 0 ? sAvg : 0);

      cat.purchasePendingQty = parseFloat(cat.purchasePendingQty.toFixed(2));
      cat.purchaseAvgRate = pAvg;
      cat.purchaseTotalAmount = Math.round(cat.purchaseTotalValue / 1000);

      cat.salesPendingQty = parseFloat(cat.salesPendingQty.toFixed(2));
      cat.salesAvgRate = sAvg;
      cat.salesTotalAmount = Math.round(cat.salesTotalValue / 1000);

      cat.netPendingQty = parseFloat(net.toFixed(2));
      cat.absNetQty = parseFloat(absNet.toFixed(2));
      cat.isNetLeni = net > 0;
      cat.isNetDeni = net < 0;
      cat.netAvgRate = netAvg;
      cat.netText = net > 0 
        ? `${absNet.toFixed(2)} g à¤²à¥‡à¤¨à¥€ (Purchase)` 
        : (net < 0 ? `${absNet.toFixed(2)} g à¤¦à¥‡à¤¨à¥€ (Sales)` : '0.00 g (à¤¬à¤°à¤¾à¤¬à¤°)');

      // Alias keys for client compatibility
      cat.pQty = cat.purchasePendingQty;
      cat.pAvg = pAvg;
      cat.pAmt = cat.purchaseTotalAmount;
      cat.sQty = cat.salesPendingQty;
      cat.sAvg = sAvg;
      cat.sAmt = cat.salesTotalAmount;
      cat.nQty = cat.netPendingQty;
      cat.absNet = cat.absNetQty;
      cat.netAvg = netAvg;

      return cat;
    });

    const purchaseAvgRate = purchasePendingQty > 0 ? Math.round(purchaseTotalValue / purchasePendingQty) : 0;
    const salesAvgRate = salesPendingQty > 0 ? Math.round(salesTotalValue / salesPendingQty) : 0;
    const netPendingQty = purchasePendingQty - salesPendingQty;
    const absNetQty = Math.abs(netPendingQty);
    const netAvgRate = netPendingQty > 0 ? purchaseAvgRate : (netPendingQty < 0 ? salesAvgRate : 0);

    const pendingSaudasSummary = {
      purchasePendingQty: parseFloat(purchasePendingQty.toFixed(2)),
      purchaseAvgRate,
      purchaseTotalAmount: Math.round(purchaseTotalValue / 1000),
      salesPendingQty: parseFloat(salesPendingQty.toFixed(2)),
      salesAvgRate,
      salesTotalAmount: Math.round(salesTotalValue / 1000),
      netPendingQty: parseFloat(netPendingQty.toFixed(2)),
      absNetQty: parseFloat(absNetQty.toFixed(2)),
      isNetLeni: netPendingQty > 0,
      isNetDeni: netPendingQty < 0,
      netAvgRate,
      netText: netPendingQty > 0 
        ? `${absNetQty.toFixed(2)} g à¤²à¥‡à¤¨à¥€ (Purchase Pending)` 
        : (netPendingQty < 0 ? `${absNetQty.toFixed(2)} g à¤¦à¥‡à¤¨à¥€ (Sales Pending)` : '0.00 g (à¤¬à¤°à¤¾à¤¬à¤°)'),
      pQty: parseFloat(purchasePendingQty.toFixed(2)),
      pAvg: purchaseAvgRate,
      pAmt: Math.round(purchaseTotalValue / 1000),
      sQty: parseFloat(salesPendingQty.toFixed(2)),
      sAvg: salesAvgRate,
      sAmt: Math.round(salesTotalValue / 1000),
      nQty: parseFloat(netPendingQty.toFixed(2)),
      absNet: parseFloat(absNetQty.toFixed(2)),
      netAvg: netAvgRate,
      categories: categorySummaries,
      byCategory
    };

    // Gold Pending Saudas for this party
    const pendingGoldSaudas = await GoldSauda.find({
      partyId,
      status: { $in: ['pending', 'partial'] },
      isDeleted: false
    }).sort({ saudaDate: -1 });

    const goldCategoryConfig = [
      { key: 'fine', label: 'Gold Fine 99.50 (à¤¸à¥‹à¤¨à¤¾ à¤«à¤¾à¤‡à¤¨)' },
      { key: 'kacha', label: 'Gold Kacha (à¤¸à¥‹à¤¨à¤¾ à¤•à¤šà¥à¤šà¤¾)' }
    ];

    const goldByCategory = {};
    goldCategoryConfig.forEach(cat => {
      goldByCategory[cat.key] = {
        key: cat.key,
        label: cat.label,
        metal: 'gold',
        purchasePendingQty: 0,
        purchaseTotalValue: 0,
        purchaseAvgRate: 0,
        purchaseTotalAmount: 0,
        salesPendingQty: 0,
        salesTotalValue: 0,
        salesAvgRate: 0,
        salesTotalAmount: 0,
        netPendingQty: 0,
        absNetQty: 0,
        isNetLeni: false,
        isNetDeni: false,
        netAvgRate: 0,
        netText: '0.00 g (à¤¬à¤°à¤¾à¤¬à¤°)',
        saudas: []
      };
    });

    let goldPurchasePendingQty = 0;
    let goldPurchaseTotalValue = 0;
    let goldSalesPendingQty = 0;
    let goldSalesTotalValue = 0;

    pendingGoldSaudas.forEach(s => {
      const qty = parseFloat(s.quantity) || 0;
      const delivered = (parseFloat(s.delivered) || 0) + (parseFloat(s.crossQuantity) || 0);
      const pending = Math.max(0, qty - delivered);
      const rate = parseFloat(s.rate) || 0;
      const catKey = s.goldCategory || 'fine';

      if (!goldByCategory[catKey]) {
        goldByCategory[catKey] = {
          key: catKey,
          label: catKey === 'fine' ? 'Gold Fine 99.50' : 'Gold Kacha',
          metal: 'gold',
          purchasePendingQty: 0,
          purchaseTotalValue: 0,
          purchaseAvgRate: 0,
          purchaseTotalAmount: 0,
          salesPendingQty: 0,
          salesTotalValue: 0,
          salesAvgRate: 0,
          salesTotalAmount: 0,
          netPendingQty: 0,
          absNetQty: 0,
          isNetLeni: false,
          isNetDeni: false,
          netAvgRate: 0,
          netText: '0.00 g (à¤¬à¤°à¤¾à¤¬à¤°)',
          saudas: []
        };
      }

      goldByCategory[catKey].saudas.push({
        _id: s._id,
        saudaNo: s.saudaNo,
        saudaDate: s.saudaDate,
        quantity: qty,
        delivered,
        pendingQty: pending,
        rate,
        ratePer: s.ratePer || 10,
        saudaType: s.saudaType,
        goldCategory: catKey,
        isGold: true,
        status: s.status,
        amount: Math.round((pending * rate) / (s.ratePer || 10))
      });

      // Gold rate is per 10g: value is (pending * rate), amount is value / 10
      if (s.saudaType === 'purchase') {
        goldPurchasePendingQty += pending;
        goldPurchaseTotalValue += (pending * rate);
        goldByCategory[catKey].purchasePendingQty += pending;
        goldByCategory[catKey].purchaseTotalValue += (pending * rate);
      } else if (s.saudaType === 'sales') {
        goldSalesPendingQty += pending;
        goldSalesTotalValue += (pending * rate);
        goldByCategory[catKey].salesPendingQty += pending;
        goldByCategory[catKey].salesTotalValue += (pending * rate);
      }
    });

    const goldCategorySummaries = Object.values(goldByCategory).map(cat => {
      const pAvg = cat.purchasePendingQty > 0 ? Math.round(cat.purchaseTotalValue / cat.purchasePendingQty) : 0;
      const sAvg = cat.salesPendingQty > 0 ? Math.round(cat.salesTotalValue / cat.salesPendingQty) : 0;
      const net = cat.purchasePendingQty - cat.salesPendingQty;
      const absNet = Math.abs(net);
      const netAvg = net > 0 ? pAvg : (net < 0 ? sAvg : 0);

      cat.purchasePendingQty = parseFloat(cat.purchasePendingQty.toFixed(2));
      cat.purchaseAvgRate = pAvg;
      cat.purchaseTotalAmount = Math.round(cat.purchaseTotalValue / 10);

      cat.salesPendingQty = parseFloat(cat.salesPendingQty.toFixed(2));
      cat.salesAvgRate = sAvg;
      cat.salesTotalAmount = Math.round(cat.salesTotalValue / 10);

      cat.netPendingQty = parseFloat(net.toFixed(2));
      cat.absNetQty = parseFloat(absNet.toFixed(2));
      cat.isNetLeni = net > 0;
      cat.isNetDeni = net < 0;
      cat.netAvgRate = netAvg;
      cat.netText = net > 0 
        ? `${absNet.toFixed(2)} g à¤²à¥‡à¤¨à¥€ (Purchase)` 
        : (net < 0 ? `${absNet.toFixed(2)} g à¤¦à¥‡à¤¨à¥€ (Sales)` : '0.00 g (à¤¬à¤°à¤¾à¤¬à¤°)');

      // Alias keys and styling for client compatibility
      cat.pQty = cat.purchasePendingQty;
      cat.pAvg = pAvg;
      cat.pAmt = cat.purchaseTotalAmount;
      cat.sQty = cat.salesPendingQty;
      cat.sAvg = sAvg;
      cat.sAmt = cat.salesTotalAmount;
      cat.nQty = cat.netPendingQty;
      cat.absNet = cat.absNetQty;
      cat.netAvg = netAvg;
      cat.color = cat.key === 'fine' ? '#eab308' : '#d97706';
      cat.bg = cat.key === 'fine' ? '#fef9c3' : '#fef3c7';

      return cat;
    });

    const goldPurchaseAvgRate = goldPurchasePendingQty > 0 ? Math.round(goldPurchaseTotalValue / goldPurchasePendingQty) : 0;
    const goldSalesAvgRate = goldSalesPendingQty > 0 ? Math.round(goldSalesTotalValue / goldSalesPendingQty) : 0;
    const goldNetPendingQty = goldPurchasePendingQty - goldSalesPendingQty;
    const goldAbsNetQty = Math.abs(goldNetPendingQty);
    const goldNetAvgRate = goldNetPendingQty > 0 ? goldPurchaseAvgRate : (goldNetPendingQty < 0 ? goldSalesAvgRate : 0);

    const goldPendingSaudasSummary = {
      purchasePendingQty: parseFloat(goldPurchasePendingQty.toFixed(2)),
      purchaseAvgRate: goldPurchaseAvgRate,
      purchaseTotalAmount: Math.round(goldPurchaseTotalValue / 10),
      salesPendingQty: parseFloat(goldSalesPendingQty.toFixed(2)),
      salesAvgRate: goldSalesAvgRate,
      salesTotalAmount: Math.round(goldSalesTotalValue / 10),
      netPendingQty: parseFloat(goldNetPendingQty.toFixed(2)),
      absNetQty: parseFloat(goldAbsNetQty.toFixed(2)),
      isNetLeni: goldNetPendingQty > 0,
      isNetDeni: goldNetPendingQty < 0,
      netAvgRate: goldNetAvgRate,
      netText: goldNetPendingQty > 0 
        ? `${goldAbsNetQty.toFixed(2)} g à¤¸à¥‹à¤¨à¤¾ à¤²à¥‡à¤¨à¤¾ à¤¹à¥ˆ (Purchase Pending)` 
        : (goldNetPendingQty < 0 ? `${goldAbsNetQty.toFixed(2)} g à¤¸à¥‹à¤¨à¤¾ à¤¦à¥‡à¤¨à¤¾ à¤¹à¥ˆ (Sales Pending)` : '0.00 g (à¤¬à¤°à¤¾à¤¬à¤°)'),
      pQty: parseFloat(goldPurchasePendingQty.toFixed(2)),
      pAvg: goldPurchaseAvgRate,
      pAmt: Math.round(goldPurchaseTotalValue / 10),
      sQty: parseFloat(goldSalesPendingQty.toFixed(2)),
      sAvg: goldSalesAvgRate,
      sAmt: Math.round(goldSalesTotalValue / 10),
      nQty: parseFloat(goldNetPendingQty.toFixed(2)),
      absNet: parseFloat(goldAbsNetQty.toFixed(2)),
      netAvg: goldNetAvgRate,
      categories: goldCategorySummaries,
      byCategory: goldByCategory
    };

    // Fetch cross cut records for this party
    const crosscutFilter = { isDeleted: false };
    if (startDate || endDate) {
      crosscutFilter.crosscutDate = dateFilter;
    }

    // Get all saudas for this party
    const partySaudas = await Sauda.find({ partyId, isDeleted: false });
    const partySaudaIds = partySaudas.map(s => s._id);

    // Fetch cross cuts where source or target sauda belongs to this party
    const crossCuts = await SaudaCrosscut.find({
      $or: [
        { sourceSaudaId: { $in: partySaudaIds } },
        { targetSaudaId: { $in: partySaudaIds } }
      ],
      ...crosscutFilter
    }).populate('sourceSaudaId', 'saudaNo saudaType partyId')
      .populate('targetSaudaId', 'saudaNo saudaType partyId')
      .sort({ crosscutDate: -1 });

    // Add cross cut entries to ledger
    // Group cross cuts by target sauda (purchase) to combine all crossed sales saudas into one entry
    const crossCutsByTarget = {};
    for (const crossCut of crossCuts) {
      if (!crossCut.targetSaudaId || !crossCut.sourceSaudaId) continue;
      const targetSaudaId = crossCut.targetSaudaId._id.toString();
      if (!crossCutsByTarget[targetSaudaId]) {
        crossCutsByTarget[targetSaudaId] = {
          date: crossCut.crosscutDate,
          createdAt: crossCut.createdAt,
          targetSaudaNo: crossCut.targetSaudaId.saudaNo,
          targetSaudaType: crossCut.targetSaudaId.saudaType,
          details: [],
          dates: [crossCut.crosscutDate]
        };
      } else {
        // Track all dates for this target sauda
        if (!crossCutsByTarget[targetSaudaId].dates.includes(crossCut.crosscutDate)) {
          crossCutsByTarget[targetSaudaId].dates.push(crossCut.crosscutDate);
        }
        // Use the most recent createdAt for sorting
        if (new Date(crossCut.createdAt) > new Date(crossCutsByTarget[targetSaudaId].createdAt)) {
          crossCutsByTarget[targetSaudaId].createdAt = crossCut.createdAt;
        }
      }
      crossCutsByTarget[targetSaudaId].details.push({
        sourceSaudaNo: crossCut.sourceSaudaId.saudaNo,
        sourceSaudaType: crossCut.sourceSaudaId.saudaType,
        crosscutQuantity: crossCut.crosscutQuantity,
        sourceRate: crossCut.sourceRate,
        targetRate: crossCut.targetRate,
        profitLoss: crossCut.profitLoss,
        creditDebitType: crossCut.creditDebitType,
        amount: crossCut.amount,
        crosscutDate: crossCut.crosscutDate
      });
    }

    // Add grouped cross cut entries to ledger
    for (const targetSaudaId in crossCutsByTarget) {
      const group = crossCutsByTarget[targetSaudaId];
      const totalProfitLoss = group.details.reduce((sum, d) => sum + d.profitLoss, 0);
      // Sort dates to get min and max
      const sortedDates = group.dates.sort((a, b) => new Date(a) - new Date(b));
      entries.push({
        date: sortedDates[0], // Use earliest date as main date
        createdAt: group.createdAt,
        type: 'crosscut',
        targetSaudaNo: group.targetSaudaNo,
        targetSaudaType: group.targetSaudaType,
        totalProfitLoss,
        creditDebitType: totalProfitLoss >= 0 ? 'credit' : 'debit',
        totalAmount: Math.abs(totalProfitLoss),
        details: group.details,
        dates: group.dates // Include all dates for reference
      });
    }

    // ---- Gold cross cuts ----
    const partyGoldSaudas = await GoldSauda.find({ partyId, isDeleted: false }).select('_id');
    const partyGoldSaudaIds = partyGoldSaudas.map(s => s._id);
    if (partyGoldSaudaIds.length > 0) {
      const goldCrossCuts = await GoldSaudaCrosscut.find({
        $or: [
          { sourceSaudaId: { $in: partyGoldSaudaIds } },
          { targetSaudaId: { $in: partyGoldSaudaIds } }
        ],
        ...crosscutFilter
      }).populate('sourceSaudaId', 'saudaNo saudaType partyId')
        .populate('targetSaudaId', 'saudaNo saudaType partyId')
        .sort({ crosscutDate: -1 });

      const goldByTarget = {};
      for (const cc of goldCrossCuts) {
        if (!cc.targetSaudaId || !cc.sourceSaudaId) continue;
        const tid = cc.targetSaudaId._id.toString();
        if (!goldByTarget[tid]) {
          goldByTarget[tid] = {
            createdAt: cc.createdAt,
            targetSaudaNo: cc.targetSaudaId.saudaNo,
            targetSaudaType: cc.targetSaudaId.saudaType,
            details: [],
            dates: []
          };
        }
        const g = goldByTarget[tid];
        g.dates.push(cc.crosscutDate);
        if (new Date(cc.createdAt) > new Date(g.createdAt)) g.createdAt = cc.createdAt;
        g.details.push({
          sourceSaudaNo: cc.sourceSaudaId.saudaNo,
          sourceSaudaType: cc.sourceSaudaId.saudaType,
          crosscutQuantity: cc.crosscutQuantity,
          sourceRate: cc.sourceRate,
          targetRate: cc.targetRate,
          ratePer: cc.ratePer || 10,
          profitLoss: cc.profitLoss,
          creditDebitType: cc.creditDebitType,
          amount: cc.amount,
          crosscutDate: cc.crosscutDate
        });
      }

      for (const tid in goldByTarget) {
        const g = goldByTarget[tid];
        const totalPL = g.details.reduce((sum, d) => sum + d.profitLoss, 0);
        const sortedDates = g.dates.sort((a, b) => new Date(a) - new Date(b));
        entries.push({
          date: sortedDates[0],
          createdAt: g.createdAt,
          type: 'crosscut',
          metal: 'gold',
          targetSaudaNo: g.targetSaudaNo,
          targetSaudaType: g.targetSaudaType,
          totalProfitLoss: totalPL,
          creditDebitType: totalPL >= 0 ? 'credit' : 'debit',
          totalAmount: Math.abs(totalPL),
          details: g.details,
          dates: g.dates
        });
      }
    }

    // Sort all entries by date ascending (old first date), then by createdAt ascending
    sortLedgerEntries(entries);

    // Compute Opening Balance as of the day before startDate (previous day's closing balance)
    const baseOpeningRaw = Math.abs(Math.trunc(party.openingBalance || 0));
    const baseOpeningType = party.openingBalanceType || (Number(party.openingBalance) < 0 ? 'dena' : 'lena');
    let effectiveOpeningBalance = baseOpeningRaw;
    let effectiveOpeningBalanceType = baseOpeningType;

    if (startDate) {
      const startCutoff = new Date(startDate.includes('T') ? startDate : `${startDate}T00:00:00.000Z`);
      const beforeFilter = { $lt: startCutoff };

      let prevDebit = (baseOpeningRaw > 0 && baseOpeningType === 'dena') ? baseOpeningRaw : 0;
      let prevCredit = (baseOpeningRaw > 0 && baseOpeningType !== 'dena') ? baseOpeningRaw : 0;

      const [
        prevIncomingInvoices,
        prevSalesInvoices,
        prevPakkiRecords,
        prevGoldInvoices,
        prevPayments,
        prevNotes,
        prevSilverCrossCuts,
        prevGoldCrossCuts
      ] = await Promise.all([
        Invoice.find({ partyId, isDeleted: false, isMetalPalta: { $ne: true }, invoiceDate: beforeFilter })
          .select('_id isReturn')
          .lean(),
        SalesInvoice.find({ partyId, isDeleted: false, invoiceDate: beforeFilter })
          .select('_id isReturn')
          .lean(),
        PakkiSalePurchase.find({ partyId, isDeleted: false, date: beforeFilter })
          .select('_id type')
          .lean(),
        GoldInvoice.find({ partyId, isDeleted: false, invoiceDate: beforeFilter })
          .select('_id invoiceType isReturn totalAmount totalFineWeight rate ratePer')
          .lean(),
        Payment.find({
          partyId,
          isDeleted: false,
          $or: [{ noteId: null }, { noteId: { $exists: false } }],
          paymentDate: beforeFilter
        })
          .select('paymentType amount')
          .lean(),
        Note.find({ partyId, isDeleted: false, date: beforeFilter })
          .select('noteType amount')
          .lean(),
        partySaudaIds.length > 0
          ? SaudaCrosscut.find({
              $or: [
                { sourceSaudaId: { $in: partySaudaIds } },
                { targetSaudaId: { $in: partySaudaIds } }
              ],
              isDeleted: false,
              crosscutDate: beforeFilter
            })
              .select('sourceSaudaId targetSaudaId profitLoss')
              .lean()
          : Promise.resolve([]),
        partyGoldSaudaIds.length > 0
          ? GoldSaudaCrosscut.find({
              $or: [
                { sourceSaudaId: { $in: partyGoldSaudaIds } },
                { targetSaudaId: { $in: partyGoldSaudaIds } }
              ],
              isDeleted: false,
              crosscutDate: beforeFilter
            })
              .select('sourceSaudaId targetSaudaId profitLoss')
              .lean()
          : Promise.resolve([])
      ]);

      const prevSilverInvIds = [
        ...prevIncomingInvoices.map(i => i._id),
        ...prevSalesInvoices.map(i => i._id),
        ...prevPakkiRecords.map(r => r._id)
      ];
      const prevGoldInvIds = prevGoldInvoices.map(i => i._id);

      const [prevSilverCuts, prevGoldCuts] = await Promise.all([
        prevSilverInvIds.length > 0
          ? InvoiceSauda.find({ invoiceId: { $in: prevSilverInvIds }, isDeleted: false })
              .populate('saudaId', 'rate')
              .lean()
          : Promise.resolve([]),
        prevGoldInvIds.length > 0
          ? GoldInvoiceSauda.find({ invoiceId: { $in: prevGoldInvIds }, isDeleted: false })
              .populate('saudaId', 'rate ratePer')
              .lean()
          : Promise.resolve([])
      ]);

      const prevSilverCutsMap = {};
      prevSilverCuts.forEach(c => {
        if (!c.saudaId || !c.invoiceId) return;
        const k = c.invoiceId.toString();
        if (!prevSilverCutsMap[k]) prevSilverCutsMap[k] = 0;
        prevSilverCutsMap[k] += Math.trunc(((c.fine || 0) * (c.saudaId.rate || 0)) / 1000);
      });

      const prevGoldCutsMap = {};
      prevGoldCuts.forEach(c => {
        if (!c.saudaId || !c.invoiceId) return;
        const k = c.invoiceId.toString();
        if (!prevGoldCutsMap[k]) prevGoldCutsMap[k] = 0;
        prevGoldCutsMap[k] += Math.round(((c.fine || 0) * (c.saudaId.rate || 0)) / (c.saudaId.ratePer || 10));
      });

      prevIncomingInvoices.forEach(inv => {
        const amt = prevSilverCutsMap[inv._id.toString()] || 0;
        if (inv.isReturn) prevCredit += amt;
        else prevDebit += amt;
      });

      prevSalesInvoices.forEach(si => {
        const amt = prevSilverCutsMap[si._id.toString()] || 0;
        if (si.isReturn) prevDebit += amt;
        else prevCredit += amt;
      });

      prevPakkiRecords.forEach(rec => {
        const amt = prevSilverCutsMap[rec._id.toString()] || 0;
        if (rec.type === 'buy') prevDebit += amt;
        else prevCredit += amt;
      });

      prevGoldInvoices.forEach(gInv => {
        const cutsAmount = prevGoldCutsMap[gInv._id.toString()] || 0;
        let amount = Number(gInv.totalAmount) || cutsAmount || 0;
        if (amount === 0 && gInv.rate > 0 && gInv.totalFineWeight > 0) {
          amount = Math.round((gInv.totalFineWeight * gInv.rate) / (gInv.ratePer || 10));
        }
        const amt = Math.trunc(Math.round(amount));
        const isPur = gInv.invoiceType === 'purchase';
        const isRet = gInv.isReturn === true;
        if (isPur) {
          if (isRet) prevCredit += amt;
          else prevDebit += amt;
        } else {
          if (isRet) prevDebit += amt;
          else prevCredit += amt;
        }
      });

      prevPayments.forEach(pay => {
        const amt = Math.trunc(pay.amount || 0);
        if (pay.paymentType === 'incoming') prevDebit += amt;
        else if (pay.paymentType === 'outgoing') prevCredit += amt;
      });

      prevNotes.forEach(note => {
        const amt = Math.trunc(note.amount || 0);
        if (note.noteType === 'debit') prevDebit += amt;
        else if (note.noteType === 'credit') prevCredit += amt;
      });

      const applyPrevCrossCuts = (list) => {
        const grouped = {};
        (list || []).forEach(cc => {
          if (!cc.targetSaudaId || !cc.sourceSaudaId) return;
          const tid = cc.targetSaudaId.toString();
          grouped[tid] = (grouped[tid] || 0) + (Number(cc.profitLoss) || 0);
        });
        Object.values(grouped).forEach(totalPL => {
          const amt = Math.abs(Math.trunc(totalPL));
          if (totalPL >= 0) prevCredit += amt;
          else prevDebit += amt;
        });
      };

      applyPrevCrossCuts(prevSilverCrossCuts);
      applyPrevCrossCuts(prevGoldCrossCuts);

      const prevNet = Math.trunc(prevDebit - prevCredit);
      effectiveOpeningBalance = Math.abs(prevNet);
      effectiveOpeningBalanceType = prevNet > 0 ? 'dena' : 'lena';
    }

    return {
      party: { 
        _id: party._id, 
        partyName: party.partyName, 
        contactNo: party.contactNo, 
        openingBalance: effectiveOpeningBalance,
        openingBalanceType: effectiveOpeningBalanceType,
        initialOpeningBalance: baseOpeningRaw,
        initialOpeningBalanceType: baseOpeningType,
        openingGoldBalance: party.openingGoldBalance || 0,
        openingGoldBalanceType: party.openingGoldBalanceType || 'lena'
      },
      entries,
      summary: {
        totalIncomingWeight,
        totalIncomingFine,
        totalSalesWeight,
        totalSalesReturnWeight,
        totalSalesFine,
        totalSalesReturnFine,
        balanceWeight: totalIncomingWeight - totalSalesWeight + totalSalesReturnWeight,
        balanceFine: totalIncomingFine - totalSalesFine + totalSalesReturnFine,
        totalIncomingPayment,
        totalOutgoingPayment,
        balancePayment: totalIncomingPayment - totalOutgoingPayment,
        totalCreditNoteAmount,
        totalDebitNoteAmount,
        totalCreditNoteFine,
        totalDebitNoteFine,
        totalGoldPurchaseGross: entries.filter(e => e.type === 'Gold Purchase').reduce((s, e) => s + (e.totalWeight || 0), 0),
        totalGoldPurchaseFine: entries.filter(e => e.type === 'Gold Purchase').reduce((s, e) => s + (e.totalFine || 0), 0),
        totalGoldSalesGross: entries.filter(e => e.type === 'Gold Sales').reduce((s, e) => s + (e.totalWeight || 0), 0),
        totalGoldSalesFine: entries.filter(e => e.type === 'Gold Sales').reduce((s, e) => s + (e.totalFine || 0), 0)
      },
      fineSummary: await computePartyFineSummary(party._id),
      pendingSaudas,
      pendingSaudasSummary,
      goldPendingSaudas: pendingGoldSaudas,
      goldPendingSaudasSummary,
      goldDeliveries: goldInvoices
    };
};

const getPartyLedger = async (req, res) => {
  try {
    const { partyId } = req.params;
    const { startDate, endDate } = req.query;

    const data = await fetchPartyLedgerData(partyId, startDate, endDate);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('Get Party Ledger Error:', error);
    if (error.message === 'Party not found') {
      return res.status(404).json({ success: false, message: 'Party not found' });
    }
    res.status(500).json({ 
      success: false, 
      message: 'Error fetching party ledger', 
      error: error.message 
    });
  }
};

const computePartyFineSummary = async (partyId) => {
  // 1. Kachi Purchase Invoices (Incoming)
  const incomingInvoices = await Invoice.find({ partyId, isDeleted: false, isMetalPalta: { $ne: true } })
    .sort({ invoiceDate: 1, createdAt: 1 })
    .lean();
  const incomingInvoiceIds = incomingInvoices.map(inv => inv._id);

  const incomingPuggas = await Pugga.find({ invoiceId: { $in: incomingInvoiceIds }, isDeleted: false }).lean();
  const puggasByInvoice = {};
  incomingPuggas.forEach(p => {
    const key = p.invoiceId.toString();
    if (!puggasByInvoice[key]) puggasByInvoice[key] = [];
    puggasByInvoice[key].push(p);
  });

  const incomingSaudaCuts = await InvoiceSauda.find({ invoiceId: { $in: incomingInvoiceIds }, isDeleted: false }).lean();
  const cutsByInvoice = {};
  incomingSaudaCuts.forEach(c => {
    const key = c.invoiceId.toString();
    if (!cutsByInvoice[key]) cutsByInvoice[key] = [];
    cutsByInvoice[key].push(c);
  });

  // 2. Kachi Sales Invoices
  const salesInvoices = await SalesInvoice.find({ partyId, isDeleted: false })
    .populate('paggaIds', 'weight touch')
    .sort({ invoiceDate: 1, createdAt: 1 })
    .lean();
  const salesInvoiceIds = salesInvoices.map(si => si._id);

  const salesSaudaCuts = await InvoiceSauda.find({ invoiceId: { $in: salesInvoiceIds }, isDeleted: false }).lean();
  const cutsBySalesInvoice = {};
  salesSaudaCuts.forEach(c => {
    const key = c.invoiceId.toString();
    if (!cutsBySalesInvoice[key]) cutsBySalesInvoice[key] = [];
    cutsBySalesInvoice[key].push(c);
  });

  // 3. Pakki Sale/Purchase records
  const pakkiRecords = await PakkiSalePurchase.find({ partyId, isDeleted: false })
    .sort({ date: 1, createdAt: 1 })
    .lean();
  const pakkiRecordIds = pakkiRecords.map(r => r._id);

  const pakkiSaudaCuts = await InvoiceSauda.find({ invoiceId: { $in: pakkiRecordIds }, isDeleted: false }).lean();
  const cutsByPakki = {};
  pakkiSaudaCuts.forEach(c => {
    const key = c.invoiceId.toString();
    if (!cutsByPakki[key]) cutsByPakki[key] = [];
    cutsByPakki[key].push(c);
  });

  const uncutEntries = [];
  let kachiJamaFine = 0;
  let kachiLeniFine = 0;
  let chorsaJamaFine = 0;
  let chorsaLeniFine = 0;
  let bankJamaFine = 0;
  let bankLeniFine = 0;

  // Process Incoming Invoices (Kachi Purchase)
  for (const inv of incomingInvoices) {
    const puggas = puggasByInvoice[inv._id.toString()] || [];
    const cuts = cutsByInvoice[inv._id.toString()] || [];
    const isReturn = inv.isReturn === true;

    const totalFine = puggas.length > 0
      ? puggas.reduce((sum, p) => sum + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0)
      : (Number(inv.fine) || Number(inv.weight) || 0);
    const cutFine = cuts.reduce((sum, c) => sum + (Number(c.fine) || 0), 0);
    const uncutFine = roundToHalf(Math.max(0, totalFine - cutFine));

    if (uncutFine > 0) {
      const direction = isReturn ? 'leni' : 'jama'; // Purchase = party deposited metal with us (jama/deni); Return = reversed (leni)
      if (direction === 'jama') {
        kachiJamaFine += uncutFine;
      } else {
        kachiLeniFine += uncutFine;
      }

      uncutEntries.push({
        _id: inv._id,
        invoiceNo: inv.invoiceNo,
        date: inv.invoiceDate,
        createdAt: inv.createdAt,
        source: 'Invoice',
        type: isReturn ? 'Purchase Return' : 'Purchase',
        saudaType: 'purchase',
        category: 'kachi',
        totalFine,
        cutFine,
        uncutFine,
        direction // 'jama' = party ki fine humare paas padi hai (deni); 'leni' = party se leni hai
      });
    }
  }

  // Process Sales Invoices (Kachi Sales)
  for (const si of salesInvoices) {
    const puggas = si.paggaIds || [];
    const cuts = cutsBySalesInvoice[si._id.toString()] || [];
    const isReturn = si.isReturn === true;

    const totalFine = puggas.length > 0
      ? puggas.reduce((sum, p) => sum + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0)
      : (Number(si.fine) || Number(si.weight) || 0);
    const cutFine = cuts.reduce((sum, c) => sum + (Number(c.fine) || 0), 0);
    const uncutFine = roundToHalf(Math.max(0, totalFine - cutFine));

    if (uncutFine > 0) {
      const direction = isReturn ? 'jama' : 'leni'; // Sales = we gave metal to party (leni); Return = reversed (jama)
      if (direction === 'leni') {
        kachiLeniFine += uncutFine;
      } else {
        kachiJamaFine += uncutFine;
      }

      uncutEntries.push({
        _id: si._id,
        invoiceNo: si.salesInvoiceNo,
        date: si.invoiceDate,
        createdAt: si.createdAt,
        source: 'SalesInvoice',
        type: isReturn ? 'Sales Return' : 'Sales',
        saudaType: 'sales',
        category: 'kachi',
        totalFine,
        cutFine,
        uncutFine,
        direction
      });
    }
  }

  // Process Pakki Records (Chorsa 999 & Bank 9999)
  for (const pr of pakkiRecords) {
    const cuts = cutsByPakki[pr._id.toString()] || [];
    const totalFine = Number(pr.weight) || 0;
    const cutFine = cuts.reduce((sum, c) => sum + (Number(c.fine) || 0), 0);
    const uncutFine = roundToHalf(Math.max(0, totalFine - cutFine));

    if (uncutFine > 0) {
      const isBuy = pr.type === 'buy';
      const direction = isBuy ? 'jama' : 'leni';
      const category = pr.chorsaType || 'chorsa-999';

      if (category === 'bank-9999') {
        if (direction === 'jama') bankJamaFine += uncutFine;
        else bankLeniFine += uncutFine;
      } else {
        if (direction === 'jama') chorsaJamaFine += uncutFine;
        else chorsaLeniFine += uncutFine;
      }

      uncutEntries.push({
        _id: pr._id,
        invoiceNo: pr.invoiceNo,
        date: pr.date,
        createdAt: pr.createdAt,
        source: 'PakkiSalePurchase',
        type: isBuy ? 'Pakki Buy' : 'Pakki Sell',
        saudaType: isBuy ? 'purchase' : 'sales',
        category,
        totalFine,
        cutFine,
        uncutFine,
        direction
      });
    }
  }

  // 4. Process Gold Invoices (Fine & Kacha Gold)
  const goldInvoices = await GoldInvoice.find({ partyId, isDeleted: false })
    .sort({ invoiceDate: 1, createdAt: 1 })
    .lean();
  const goldInvoiceIds = goldInvoices.map(gi => gi._id);

  const goldCuts = await GoldInvoiceSauda.find({ invoiceId: { $in: goldInvoiceIds }, isDeleted: false }).lean();
  const goldCutsByInvoice = {};
  goldCuts.forEach(c => {
    const k = c.invoiceId.toString();
    if (!goldCutsByInvoice[k]) goldCutsByInvoice[k] = [];
    goldCutsByInvoice[k].push(c);
  });

  let goldJamaFine = 0;
  let goldLeniFine = 0;

  for (const gi of goldInvoices) {
    const cuts = goldCutsByInvoice[gi._id.toString()] || [];
    const totalFine = Number(gi.totalFineWeight) || 0;
    const cutFine = cuts.reduce((sum, c) => sum + (Number(c.fine) || 0), 0);
    const uncutFine = Math.round(Math.max(0, totalFine - cutFine) * 100) / 100;

    const isPur = gi.invoiceType === 'purchase';
    const isRet = gi.isReturn === true;

    if (uncutFine > 0) {
      const direction = isPur ? (isRet ? 'leni' : 'jama') : (isRet ? 'jama' : 'leni');
      if (direction === 'jama') {
        goldJamaFine += uncutFine;
      } else {
        goldLeniFine += uncutFine;
      }

      uncutEntries.push({
        _id: gi._id,
        invoiceNo: gi.invoiceNo,
        date: gi.invoiceDate,
        createdAt: gi.createdAt,
        source: 'GoldInvoice',
        type: isPur ? (isRet ? 'Gold Purchase Return' : 'Gold Purchase') : (isRet ? 'Gold Sales Return' : 'Gold Sales'),
        saudaType: isPur ? 'purchase' : 'sales',
        metal: 'gold',
        category: 'gold-fine',
        categoryLabel: 'Gold Fine 99.50',
        totalFine,
        cutFine,
        uncutFine,
        direction
      });
    }
  }

  // Account for Party's opening gold balance
  const partyDoc = await Party.findById(partyId).select('openingGoldBalance openingGoldBalanceType').lean();
  const rawOpeningGold = Number(partyDoc?.openingGoldBalance) || 0;
  const isGoldDena = partyDoc?.openingGoldBalanceType === 'dena';
  if (rawOpeningGold > 0) {
    if (isGoldDena) {
      goldJamaFine += rawOpeningGold;
    } else {
      goldLeniFine += rawOpeningGold;
    }
  }

  sortLedgerEntries(uncutEntries);

  return {
    kachi: {
      jamaFine: parseFloat(kachiJamaFine.toFixed(2)),
      leniFine: parseFloat(kachiLeniFine.toFixed(2)),
      netFine: parseFloat((kachiJamaFine - kachiLeniFine).toFixed(2)) // positive = jama (deni hai); negative = leni hai
    },
    chorsa999: {
      jamaFine: parseFloat(chorsaJamaFine.toFixed(2)),
      leniFine: parseFloat(chorsaLeniFine.toFixed(2)),
      netFine: parseFloat((chorsaJamaFine - chorsaLeniFine).toFixed(2))
    },
    bank9999: {
      jamaFine: parseFloat(bankJamaFine.toFixed(2)),
      leniFine: parseFloat(bankLeniFine.toFixed(2)),
      netFine: parseFloat((bankJamaFine - bankLeniFine).toFixed(2))
    },
    goldFine: {
      jamaFine: parseFloat(goldJamaFine.toFixed(2)),
      leniFine: parseFloat(goldLeniFine.toFixed(2)),
      netFine: parseFloat((goldJamaFine - goldLeniFine).toFixed(2)), // positive = jama (deni hai); negative = leni hai
      openingGoldBalance: rawOpeningGold,
      openingGoldBalanceType: partyDoc?.openingGoldBalanceType || 'lena'
    },
    uncutEntries
  };
};

const getPartyFineSummary = async (req, res) => {
  try {
    const { partyId } = req.params;
    const party = await Party.findOne({ _id: partyId, isDeleted: false });
    if (!party) {
      return res.status(404).json({ success: false, message: 'Party not found' });
    }
    const fineSummary = await computePartyFineSummary(party._id);
    res.status(200).json({
      success: true,
      data: {
        party: { _id: party._id, partyName: party.partyName, contactNo: party.contactNo },
        ...fineSummary
      }
    });
  } catch (error) {
    console.error('Get Party Fine Summary Error:', error);
    res.status(500).json({ success: false, message: 'Error fetching party fine summary', error: error.message });
  }
};

const cutPartyFineBhav = async (req, res) => {
  try {
    const { partyId, category = 'kachi', saudaType, fine, rate, date, invoiceId } = req.body;

    if (!partyId || !fine || rate === undefined || rate === null || rate === '' || !saudaType) {
      return res.status(400).json({
        success: false,
        message: 'Party, fine weight, rate, and saudaType (purchase or sales) are required'
      });
    }

    const numFine = Number(fine);
    const numRate = Number(rate);

    if (numFine <= 0 || isNaN(numRate) || numRate < 0) {
      return res.status(400).json({
        success: false,
        message: 'Fine weight must be greater than 0 and rate cannot be negative'
      });
    }

    const party = await Party.findOne({ _id: partyId, isDeleted: false });
    if (!party) {
      return res.status(404).json({ success: false, message: 'Party not found' });
    }

    if (category === 'gold-fine' || category === 'gold') {
      const goldSaudaNo = await generateGoldSaudaNo();
      const newGoldSauda = await GoldSauda.create({
        saudaNo: goldSaudaNo,
        partyId,
        saudaDate: date ? new Date(date) : new Date(),
        quantity: numFine,
        delivered: numFine,
        rate: numRate,
        ratePer: 10,
        saudaType, // 'purchase' or 'sales'
        goldCategory: 'fine',
        isBhavCut: true,
        status: 'delivered',
        createdBy: req.user._id
      });

      let remainingToAllocate = numFine;
      const allocatedCuts = [];

      if (invoiceId) {
        const cutAmount = Math.round((numFine * numRate) / 10);
        await GoldInvoiceSauda.create({
          invoiceId,
          saudaId: newGoldSauda._id,
          weight: numFine,
          fine: numFine,
          rate: numRate,
          createdBy: req.user._id
        });
        await GoldInvoice.findByIdAndUpdate(invoiceId, {
          $inc: { totalAmount: cutAmount },
          rate: numRate
        });
        allocatedCuts.push({ invoiceId, fine: numFine, amount: cutAmount });
      } else {
        const goldInvoices = await GoldInvoice.find({
          partyId,
          invoiceType: saudaType,
          isDeleted: false,
          isReturn: false
        }).sort({ invoiceDate: 1, createdAt: 1 });

        for (const gInv of goldInvoices) {
          if (remainingToAllocate <= 0) break;
          const existingCuts = await GoldInvoiceSauda.find({ invoiceId: gInv._id, isDeleted: false }).lean();
          const cutF = existingCuts.reduce((s, c) => s + (Number(c.fine) || 0), 0);
          const avail = Math.max(0, (gInv.totalFineWeight || 0) - cutF);

          if (avail > 0) {
            const toCut = Math.min(remainingToAllocate, avail);
            const cutAmount = Math.round((toCut * numRate) / 10);
            await GoldInvoiceSauda.create({
              invoiceId: gInv._id,
              saudaId: newGoldSauda._id,
              weight: toCut,
              fine: toCut,
              rate: numRate,
              createdBy: req.user._id
            });
            await GoldInvoice.findByIdAndUpdate(gInv._id, {
              $inc: { totalAmount: cutAmount },
              rate: numRate
            });
            allocatedCuts.push({ invoiceId: gInv._id, fine: toCut, amount: cutAmount });
            remainingToAllocate -= toCut;
          }
        }
      }

      const totalCashAmount = Math.trunc((numFine * numRate) / 10);
      // User requested: do NOT send WhatsApp message for gold bhav cut

      return res.status(201).json({
        success: true,
        message: `Gold Bhav cut of ${numFine}g @ â‚¹${numRate.toLocaleString('en-IN')}/10g (â‚¹${totalCashAmount.toLocaleString('en-IN')}) completed successfully`,
        data: {
          sauda: newGoldSauda,
          totalCashAmount,
          allocatedCuts
        }
      });
    }

    // 1. Generate Sauda No & Create Sauda
    const saudaNo = await generateSaudaNo();
    const newSauda = await Sauda.create({
      saudaNo,
      partyId,
      saudaDate: date ? new Date(date) : new Date(),
      quantity: numFine,
      delivered: numFine,
      rate: numRate,
      saudaType, // 'purchase' if party ki fine jama thi; 'sales' if humari fine leni thi
      saudaCategory: category,
      isBhavCut: true,
      status: 'delivered',
      createdBy: req.user._id
    });

    // 2. Allocate to invoice(s)
    let remainingToAllocate = numFine;
    const allocatedCuts = [];

    if (invoiceId) {
      // Allocate to specific invoice
      await InvoiceSauda.create({
        invoiceId,
        saudaId: newSauda._id,
        weight: numFine,
        fine: numFine,
        createdBy: req.user._id
      });
      allocatedCuts.push({ invoiceId, fine: numFine });
    } else {
      // FIFO allocation to matching uncut transactions
      if (category === 'kachi') {
        if (saudaType === 'purchase') {
          const invoices = await Invoice.find({ partyId, isDeleted: false, isReturn: false, isMetalPalta: { $ne: true } })
            .sort({ invoiceDate: 1, createdAt: 1 });

          for (const inv of invoices) {
            if (remainingToAllocate <= 0) break;
            const puggas = await Pugga.find({ invoiceId: inv._id, isDeleted: false }).lean();
            const existingCuts = await InvoiceSauda.find({ invoiceId: inv._id, isDeleted: false }).lean();
            const totalF = puggas.reduce((s, p) => s + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0);
            const cutF = existingCuts.reduce((s, c) => s + (Number(c.fine) || 0), 0);
            const avail = roundToHalf(Math.max(0, totalF - cutF));

            if (avail > 0) {
              const toCut = roundToHalf(Math.min(remainingToAllocate, avail));
              await InvoiceSauda.create({
                invoiceId: inv._id,
                saudaId: newSauda._id,
                weight: toCut,
                fine: toCut,
                createdBy: req.user._id
              });
              allocatedCuts.push({ invoiceId: inv._id, fine: toCut });
              remainingToAllocate -= toCut;
            }
          }
        } else {
          const salesInvoices = await SalesInvoice.find({ partyId, isDeleted: false, isReturn: false })
            .populate('paggaIds', 'weight touch')
            .sort({ invoiceDate: 1, createdAt: 1 });

          for (const si of salesInvoices) {
            if (remainingToAllocate <= 0) break;
            const existingCuts = await InvoiceSauda.find({ invoiceId: si._id, isDeleted: false }).lean();
            const totalF = (si.paggaIds || []).reduce((s, p) => s + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0);
            const cutF = existingCuts.reduce((s, c) => s + (Number(c.fine) || 0), 0);
            const avail = roundToHalf(Math.max(0, totalF - cutF));

            if (avail > 0) {
              const toCut = roundToHalf(Math.min(remainingToAllocate, avail));
              await InvoiceSauda.create({
                invoiceId: si._id,
                saudaId: newSauda._id,
                weight: toCut,
                fine: toCut,
                createdBy: req.user._id
              });
              allocatedCuts.push({ invoiceId: si._id, fine: toCut });
              remainingToAllocate -= toCut;
            }
          }
        }
      } else {
        const pakkiRecords = await PakkiSalePurchase.find({
          partyId,
          chorsaType: category,
          type: saudaType === 'purchase' ? 'buy' : 'sell',
          isDeleted: false
        }).sort({ date: 1, createdAt: 1 });

        for (const pr of pakkiRecords) {
          if (remainingToAllocate <= 0) break;
          const existingCuts = await InvoiceSauda.find({ invoiceId: pr._id, isDeleted: false }).lean();
          const cutF = existingCuts.reduce((s, c) => s + (Number(c.fine) || 0), 0);
          const avail = roundToHalf(Math.max(0, (pr.weight || 0) - cutF));

          if (avail > 0) {
            const toCut = roundToHalf(Math.min(remainingToAllocate, avail));
            await InvoiceSauda.create({
              invoiceId: pr._id,
              saudaId: newSauda._id,
              weight: toCut,
              fine: toCut,
              createdBy: req.user._id
            });
            allocatedCuts.push({ invoiceId: pr._id, fine: toCut });
            remainingToAllocate -= toCut;
          }
        }
      }
    }

    const totalCashAmount = Math.trunc(numFine * numRate / 1000);

    if (party.contactNo) {
      try {
        const { sendSaudaCreatedMessage } = require('../utils/whatsapp.service');
        sendSaudaCreatedMessage(party, newSauda).catch(err => {
          console.error('WhatsApp message error for bhav cut:', err);
        });
      } catch (e) {
        console.error('WhatsApp notify error:', e);
      }
    }

    res.status(201).json({
      success: true,
      message: `Bhav cut of ${numFine}g @ â‚¹${numRate.toLocaleString('en-IN')} (â‚¹${totalCashAmount.toLocaleString('en-IN')}) completed successfully`,
      data: {
        sauda: newSauda,
        totalCashAmount,
        allocatedCuts
      }
    });
  } catch (error) {
    console.error('Cut Party Fine Bhav Error:', error);
    res.status(500).json({ success: false, message: 'Error cutting bhav', error: error.message });
  }
};

const getPartyNetBalance = async (partyId) => {
  try {
    const party = await Party.findOne({ _id: partyId, isDeleted: false }).lean();
    if (!party) return { net: 0, amount: 0, typeText: 'à¤¹à¤¿à¤¸à¤¾à¤¬ à¤šà¥à¤•à¤¤à¤¾', formattedText: 'â‚¹0' };

    const ledgerData = await fetchPartyLedgerData(partyId);

    const rawOpening = Math.abs(Math.trunc(party?.openingBalance || 0));
    const isDena = party?.openingBalanceType === 'dena';
    let tDebit = (rawOpening > 0 && isDena) ? rawOpening : 0;
    let tCredit = (rawOpening > 0 && !isDena) ? rawOpening : 0;

    const getDebitAmount = (entry) => {
      if (entry.type === 'payment') return entry.paymentType === 'incoming' ? Math.trunc(entry.amount || 0) : 0;
      if (entry.type === 'Purchase') return entry.amount ? Math.trunc(entry.amount) : (entry.saudaCuts?.reduce((s, c) => s + Math.trunc(c.cutFine * c.rate / 1000), 0) || 0);
      if (entry.type === 'Gold Purchase') return Math.trunc(entry.totalAmount || entry.amount || (entry.saudaCuts?.reduce((s, c) => s + Math.trunc((c.cutFine * c.rate) / (c.ratePer || 10)), 0) || 0));
      if (entry.type === 'crosscut') return entry.creditDebitType === 'debit' ? Math.abs(Math.trunc(entry.totalProfitLoss || entry.totalAmount || 0)) : 0;
      if (entry.type === 'sales-return') return entry.saudaCuts?.reduce((s, c) => s + Math.trunc(c.cutFine * c.rate / 1000), 0) || 0;
      if (entry.type === 'Gold Sales Return') return Math.trunc(entry.totalAmount || entry.amount || (entry.saudaCuts?.reduce((s, c) => s + Math.trunc((c.cutFine * c.rate) / (c.ratePer || 10)), 0) || 0));
      if (entry.type === 'debit-note') return Math.trunc(entry.amount || 0);
      return 0;
    };

    const getCreditAmount = (entry) => {
      if (entry.type === 'payment') return entry.paymentType === 'outgoing' ? Math.trunc(entry.amount || 0) : 0;
      if (entry.type === 'sales') return entry.saudaCuts?.reduce((s, c) => s + Math.trunc(c.cutFine * c.rate / 1000), 0) || 0;
      if (entry.type === 'Gold Sales') return Math.trunc(entry.totalAmount || entry.amount || (entry.saudaCuts?.reduce((s, c) => s + Math.trunc((c.cutFine * c.rate) / (c.ratePer || 10)), 0) || 0));
      if (entry.type === 'crosscut') return entry.creditDebitType === 'credit' ? Math.abs(Math.trunc(entry.totalProfitLoss || entry.totalAmount || 0)) : 0;
      if (entry.type === 'sales-return' || entry.type === 'Gold Sales Return') return 0;
      if (entry.type === 'Purchase Return') return entry.amount ? Math.trunc(entry.amount) : (entry.saudaCuts?.reduce((s, c) => s + Math.trunc(c.cutFine * c.rate / 1000), 0) || 0);
      if (entry.type === 'Gold Purchase Return') return Math.trunc(entry.totalAmount || entry.amount || (entry.saudaCuts?.reduce((s, c) => s + Math.trunc((c.cutFine * c.rate) / (c.ratePer || 10)), 0) || 0));
      if (entry.type === 'credit-note') return Math.trunc(entry.amount || 0);
      return 0;
    };

    (ledgerData.entries || []).forEach(e => {
      tDebit += getDebitAmount(e);
      tCredit += getCreditAmount(e);
    });

    const net = Math.trunc(tDebit - tCredit);
    const amount = Math.abs(net);
    const typeText = net < 0 ? 'Bal lena' : (net > 0 ? 'Adv jma' : 'à¤¹à¤¿à¤¸à¤¾à¤¬ à¤šà¥à¤•à¤¤à¤¾');
    return {
      net,
      amount,
      typeText,
      formattedText: net < 0 
        ? `â‚¹${amount.toLocaleString('en-IN')} (Bal lena)` 
        : (net > 0 ? `â‚¹${amount.toLocaleString('en-IN')} (Adv jma)` : 'â‚¹0 (à¤¹à¤¿à¤¸à¤¾à¤¬ à¤šà¥à¤•à¤¤à¤¾)')
    };
  } catch (err) {
    console.error('Error calculating party net balance:', err);
    return { net: 0, amount: 0, typeText: 'à¤¹à¤¿à¤¸à¤¾à¤¬ à¤šà¥à¤•à¤¤à¤¾', formattedText: 'â‚¹0' };
  }
};

module.exports = {
  createParty,
  getPartyDropdown,
  getAllParties,
  getPartyById,
  updateParty,
  deleteParty,
  getPartyLedger,
  fetchPartyLedgerData,
  getPartyNetBalance,
  getPartyFineSummary,
  cutPartyFineBhav,
  computePartyFineSummary
};
