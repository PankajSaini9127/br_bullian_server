const GoldInvoice = require('../models/GoldInvoice.model');
const GoldSauda = require('../models/GoldSauda.model');
const GoldInvoiceSauda = require('../models/GoldInvoiceSauda.model');
const Party = require('../models/Party.model');
const { generateGoldInvoiceNo, generateGoldSaudaNo, roundTo2Decimals } = require('../utils/goldGenerators');
const { sendGoldInvoiceMessage } = require('../utils/whatsapp.service');

const createGoldInvoice = async (req, res) => {
  try {
    const {
      invoiceType, // 'purchase' or 'sales'
      partyId,
      invoiceDate,
      goldType = 'kacha', // 'kacha', 'fine', 'both'
      fineWeight = 0,
      fineRate = 0,
      kachaItems = [],
      rate = 0,
      ratePer = 10,
      totalAmount = 0,
      bhavcut,
      isFullCloseSauda,
      closeSaudaId,
      closeSaudaRemark,
      isReturn = false,
      remarks
    } = req.body;

    if (!invoiceType || !partyId || !invoiceDate) {
      return res.status(400).json({
        success: false,
        message: 'Invoice type (purchase/sales), Party, and Invoice Date are required'
      });
    }

    // Process Kacha items: ensure serialNo and auto-calculate fine with 2 decimal places
    let cleanKachaItems = [];
    let kachaGrossSum = 0;
    let kachaFineSum = 0;

    if (Array.isArray(kachaItems) && kachaItems.length > 0) {
      cleanKachaItems = kachaItems.map((item, idx) => {
        const wt = roundTo2Decimals(Number(item.weight) || 0);
        const pur = roundTo2Decimals(Number(item.purity) || 0);
        const calcFine = roundTo2Decimals((wt * pur) / 100);
        kachaGrossSum += wt;
        kachaFineSum += calcFine;
        return {
          serialNo: Number(item.serialNo) || (idx + 1),
          itemName: item.itemName ? String(item.itemName).trim() : `Item ${idx + 1}`,
          weight: wt,
          purity: pur,
          fine: calcFine,
          remark: item.remark ? String(item.remark).trim() : ''
        };
      });
    }

    kachaGrossSum = roundTo2Decimals(kachaGrossSum);
    kachaFineSum = roundTo2Decimals(kachaFineSum);

    const cleanFineWeight = roundTo2Decimals(Number(fineWeight) || 0);
    const totalGross = roundTo2Decimals(kachaGrossSum + cleanFineWeight);
    const totalFine = roundTo2Decimals(kachaFineSum + cleanFineWeight);

    if (totalGross <= 0 && totalFine <= 0) {
      return res.status(400).json({
        success: false,
        message: 'At least one item with valid weight is required'
      });
    }

    if (bhavcut && Number(bhavcut.weight) > 0) {
      const bRate = Number(bhavcut.rate);
      if (bhavcut.rate === undefined || bhavcut.rate === null || bhavcut.rate === '' || isNaN(bRate) || bRate < 0) {
        return res.status(400).json({
          success: false,
          message: 'भाव काट (Bhav Cut) के लिए मान्य भाव दर्ज करें!'
        });
      }
    }

    const hasBhavcut = !isReturn && bhavcut && Number(bhavcut.weight) > 0 && bhavcut.rate !== undefined && bhavcut.rate !== null && bhavcut.rate !== '' && !isNaN(Number(bhavcut.rate)) && Number(bhavcut.rate) >= 0;
    const [invoiceNo, bhavcutSaudaNo] = await Promise.all([
      generateGoldInvoiceNo(invoiceType),
      hasBhavcut ? generateGoldSaudaNo() : Promise.resolve(null)
    ]);

    // Create Bhavcut Sauda if provided
    let bhavcutSauda = null;
    if (hasBhavcut) {
      bhavcutSauda = await GoldSauda.create({
        saudaNo: bhavcutSaudaNo,
        partyId,
        saudaDate: new Date(invoiceDate),
        quantity: roundTo2Decimals(bhavcut.weight),
        originalQuantity: roundTo2Decimals(bhavcut.weight),
        delivered: roundTo2Decimals(bhavcut.weight),
        rate: Number(bhavcut.rate),
        ratePer: Number(ratePer) || 10,
        saudaType: invoiceType, // 'purchase' or 'sales'
        goldCategory: goldType === 'fine' ? 'fine' : 'kacha',
        isBhavCut: true,
        status: 'delivered',
        createdBy: req.user._id
      });
    }

    const bhavcutAmount = hasBhavcut ? roundTo2Decimals(Number(bhavcut.weight) * (Number(bhavcut.rate) / (Number(ratePer) || 10))) : 0;
    const billFinalAmount = Number(totalAmount) > 0 ? roundTo2Decimals(totalAmount) : bhavcutAmount;

    const goldInvoice = await GoldInvoice.create({
      invoiceNo,
      invoiceType,
      partyId,
      invoiceDate: new Date(invoiceDate),
      goldType,
      fineWeight: cleanFineWeight,
      fineRate: Number(fineRate) || 0,
      fineAmount: roundTo2Decimals(cleanFineWeight * (Number(fineRate) / (Number(ratePer) || 10))),
      kachaItems: cleanKachaItems,
      totalGrossWeight: totalGross,
      totalFineWeight: totalFine,
      rate: Number(rate) || (hasBhavcut ? Number(bhavcut.rate) : 0),
      ratePer: Number(ratePer) || 10,
      totalAmount: billFinalAmount,
      isBhavCut: Boolean(hasBhavcut),
      bhavcut: hasBhavcut ? {
        weight: roundTo2Decimals(bhavcut.weight),
        rate: Number(bhavcut.rate),
        amount: bhavcutAmount
      } : { weight: 0, rate: 0, amount: 0 },
      bhavcutSaudaId: bhavcutSauda ? bhavcutSauda._id : null,
      isReturn: Boolean(isReturn),
      remarks,
      createdBy: req.user._id
    });

    // Auto-cut pending saudas FIFO (Oldest saudaDate first + createdAt: 1)
    const saudaUpdates = [];
    const invoiceSaudaRecords = [];

    if (!isReturn) {
      // Find matching pending/partial saudas for this party
      const saudas = await GoldSauda.find({
        partyId,
        saudaType: invoiceType,
        status: { $in: ['pending', 'partial'] },
        isDeleted: false
      }).sort({ saudaDate: 1 });

      const excessFine = bhavcutSauda ? roundTo2Decimals(bhavcut.weight) : 0;
      let remainingFine = roundTo2Decimals(Math.max(0, totalFine - excessFine));

      // Handle Full Close Sauda
      if (isFullCloseSauda) {
        const targetSaudaId = closeSaudaId || (saudas.length > 0 ? saudas[0]._id : null);
        let targetSauda = null;
        if (targetSaudaId) {
          targetSauda = saudas.find(s => s._id.toString() === targetSaudaId.toString()) || await GoldSauda.findById(targetSaudaId);
        }

        if (targetSauda) {
          const prevDelivered = Number(targetSauda.delivered) || 0;
          const newTotalDelivered = roundTo2Decimals(prevDelivered + totalFine);

          if (!targetSauda.originalQuantity) {
            targetSauda.originalQuantity = targetSauda.quantity;
          }
          targetSauda.quantity = newTotalDelivered;
          targetSauda.delivered = newTotalDelivered;
          targetSauda.status = 'delivered';
          targetSauda.isFullDeliveredAdjusted = true;
          targetSauda.adjustmentNote = closeSaudaRemark || `Full delivered on ${totalFine}g (Original: ${targetSauda.originalQuantity}g)`;
          targetSauda.updatedBy = req.user._id;
          await targetSauda.save();

          invoiceSaudaRecords.push({
            invoiceId: goldInvoice._id,
            saudaId: targetSauda._id,
            weight: totalFine,
            fine: totalFine,
            rate: targetSauda.rate,
            createdBy: req.user._id
          });
          remainingFine = 0;
        }
      }

      // Distribute remaining fine FIFO across available saudas
      for (const sauda of saudas) {
        if (remainingFine <= 0) break;

        const saudaRem = roundTo2Decimals(Number(sauda.quantity) - Number(sauda.delivered) - (Number(sauda.crossQuantity) || 0));
        if (saudaRem <= 0) continue;

        const fineToUse = roundTo2Decimals(Math.min(remainingFine, saudaRem));
        const newDelivered = roundTo2Decimals(Number(sauda.delivered) + fineToUse);
        const newStatus = (newDelivered + (Number(sauda.crossQuantity) || 0)) >= Number(sauda.quantity) ? 'delivered' : 'partial';

        saudaUpdates.push({
          updateOne: {
            filter: { _id: sauda._id },
            update: { delivered: newDelivered, status: newStatus, updatedBy: req.user._id }
          }
        });

        invoiceSaudaRecords.push({
          invoiceId: goldInvoice._id,
          saudaId: sauda._id,
          weight: fineToUse,
          fine: fineToUse,
          rate: sauda.rate,
          createdBy: req.user._id
        });

        remainingFine = roundTo2Decimals(remainingFine - fineToUse);
      }

      // Link bhavcut sauda if created
      if (bhavcutSauda) {
        invoiceSaudaRecords.push({
          invoiceId: goldInvoice._id,
          saudaId: bhavcutSauda._id,
          weight: roundTo2Decimals(bhavcut.weight),
          fine: roundTo2Decimals(bhavcut.weight),
          rate: Number(bhavcut.rate),
          createdBy: req.user._id
        });
      }
    }

    if (saudaUpdates.length > 0) {
      await GoldSauda.bulkWrite(saudaUpdates);
    }
    if (invoiceSaudaRecords.length > 0) {
      await GoldInvoiceSauda.insertMany(invoiceSaudaRecords);
    }

    // Calculate total amount from all sauda cuts (including bhav cut sauda)
    let computedCutsAmount = 0;
    invoiceSaudaRecords.forEach(r => {
      const fine = Number(r.fine || r.weight) || 0;
      const rRate = Number(r.rate) || 0;
      if (fine > 0 && rRate > 0) {
        computedCutsAmount += (fine * rRate) / (Number(ratePer) || 10);
      }
    });
    computedCutsAmount = roundTo2Decimals(computedCutsAmount);

    const calculatedTotalAmount = computedCutsAmount > 0 
      ? computedCutsAmount 
      : (Number(totalAmount) > 0 ? roundTo2Decimals(totalAmount) : bhavcutAmount);

    let effectiveRate = Number(rate) || 0;
    if (effectiveRate <= 0 && calculatedTotalAmount > 0 && totalFine > 0) {
      effectiveRate = roundTo2Decimals((calculatedTotalAmount * (Number(ratePer) || 10)) / totalFine);
    } else if (hasBhavcut && Number(bhavcut.rate) > 0) {
      effectiveRate = Number(bhavcut.rate);
    }

    if (calculatedTotalAmount !== goldInvoice.totalAmount || effectiveRate !== goldInvoice.rate) {
      goldInvoice.totalAmount = calculatedTotalAmount;
      goldInvoice.rate = effectiveRate;
      await goldInvoice.save();
    }

    const populated = await GoldInvoice.findById(goldInvoice._id)
      .populate('partyId', 'partyName contactNo')
      .populate('bhavcutSaudaId', 'saudaNo quantity rate isBhavCut goldCategory saudaType saudaDate');

    // Fetch populated sauda cuts so saudaNo, rate, isBhavCut are present for WhatsApp & frontend
    const savedSaudaCuts = await GoldInvoiceSauda.find({ invoiceId: goldInvoice._id, isDeleted: false })
      .populate('saudaId', 'saudaNo saudaDate quantity delivered rate status isBhavCut')
      .lean();

    // Trigger WhatsApp notification for Gold Delivery (Template: chorsa_invoice_template)
    if (populated?.partyId?.contactNo) {
      sendGoldInvoiceMessage({
        party: populated.partyId,
        invoice: populated,
        saudaCuts: savedSaudaCuts
      }).catch(err => {
        console.error('Failed to send WhatsApp message for Gold Delivery:', err);
      });
    }

    res.status(201).json({
      success: true,
      message: `Gold ${invoiceType === 'purchase' ? 'Purchase' : 'Sales'} bill created successfully`,
      data: { invoice: populated, saudaCuts: savedSaudaCuts }
    });
  } catch (error) {
    console.error('Create Gold Invoice Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error creating gold invoice',
      error: error.message
    });
  }
};

const getAllGoldInvoices = async (req, res) => {
  try {
    const {
      invoiceType,
      partyId,
      goldType,
      startDate,
      endDate,
      page = 1,
      limit = 10
    } = req.query;

    const filter = { isDeleted: false };
    if (invoiceType) filter.invoiceType = invoiceType;
    if (partyId) filter.partyId = partyId;
    if (goldType) filter.goldType = goldType;

    if (startDate && endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      filter.invoiceDate = {
        $gte: new Date(startDate),
        $lte: end
      };
    }

    const total = await GoldInvoice.countDocuments(filter);
    const pageNum = parseInt(page) || 1;
    const limitNum = parseInt(limit) || 10;
    const skip = (pageNum - 1) * limitNum;

    const invoices = await GoldInvoice.find(filter)
      .populate('partyId', 'partyName contactNo')
      .populate('bhavcutSaudaId', 'saudaNo quantity rate')
      .sort({ invoiceDate: -1, createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean();

    // Fetch sauda cuts for these invoices
    const invoiceIds = invoices.map(i => i._id);
    const cuts = await GoldInvoiceSauda.find({ invoiceId: { $in: invoiceIds }, isDeleted: false })
      .populate('saudaId', 'saudaNo saudaDate rate quantity delivered')
      .lean();

    const cutsByInvoice = {};
    cuts.forEach(c => {
      const key = c.invoiceId.toString();
      if (!cutsByInvoice[key]) cutsByInvoice[key] = [];
      cutsByInvoice[key].push(c);
    });

    const populatedInvoices = invoices.map(inv => {
      const invCuts = cutsByInvoice[inv._id.toString()] || [];
      let calcAmount = Number(inv.totalAmount) || 0;
      let calcRate = Number(inv.rate) || 0;
      if (calcAmount === 0 && invCuts.length > 0) {
        invCuts.forEach(c => {
          const fine = Number(c.fine || c.weight) || 0;
          const r = Number(c.rate || c.saudaId?.rate) || 0;
          if (fine > 0 && r > 0) {
            calcAmount += (fine * r) / (Number(inv.ratePer) || 10);
          }
        });
        calcAmount = roundTo2Decimals(calcAmount);
        if (calcRate === 0 && calcAmount > 0 && Number(inv.totalFineWeight) > 0) {
          calcRate = roundTo2Decimals((calcAmount * (Number(inv.ratePer) || 10)) / Number(inv.totalFineWeight));
        }
      }
      return {
        ...inv,
        rate: calcRate,
        totalAmount: calcAmount,
        saudaCuts: invCuts
      };
    });

    // Overall summary across matching filter
    const allMatching = await GoldInvoice.find(filter).lean();
    const allMatchingIds = allMatching.map(i => i._id);
    const allCuts = await GoldInvoiceSauda.find({ invoiceId: { $in: allMatchingIds }, isDeleted: false })
      .populate('saudaId', 'rate')
      .lean();
    const allCutsByInvoice = {};
    allCuts.forEach(c => {
      const key = c.invoiceId.toString();
      if (!allCutsByInvoice[key]) allCutsByInvoice[key] = [];
      allCutsByInvoice[key].push(c);
    });

    let totalGross = 0;
    let totalFine = 0;
    let totalAmount = 0;

    allMatching.forEach(i => {
      totalGross += Number(i.totalGrossWeight) || 0;
      totalFine += Number(i.totalFineWeight) || 0;
      let invAmt = Number(i.totalAmount) || 0;
      if (invAmt === 0 && allCutsByInvoice[i._id.toString()]) {
        allCutsByInvoice[i._id.toString()].forEach(c => {
          const fine = Number(c.fine || c.weight) || 0;
          const r = Number(c.rate || c.saudaId?.rate) || 0;
          if (fine > 0 && r > 0) {
            invAmt += (fine * r) / (Number(i.ratePer) || 10);
          }
        });
        invAmt = roundTo2Decimals(invAmt);
      }
      totalAmount += invAmt;
    });

    res.status(200).json({
      success: true,
      data: {
        invoices: populatedInvoices,
        summary: {
          totalGrossWeight: roundTo2Decimals(totalGross),
          totalFineWeight: roundTo2Decimals(totalFine),
          totalAmount: roundTo2Decimals(totalAmount)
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
    console.error('Get All Gold Invoices Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching gold invoices',
      error: error.message
    });
  }
};

const getGoldInvoiceById = async (req, res) => {
  try {
    const invoice = await GoldInvoice.findOne({ _id: req.params.id, isDeleted: false })
      .populate('partyId', 'partyName contactNo address gstin')
      .populate('bhavcutSaudaId', 'saudaNo quantity rate');

    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Gold invoice not found' });
    }

    const saudaCuts = await GoldInvoiceSauda.find({ invoiceId: invoice._id, isDeleted: false })
      .populate('saudaId', 'saudaNo saudaDate rate quantity delivered status isBhavCut')
      .lean();

    const invoiceObj = invoice.toObject();
    invoiceObj.saudaCuts = saudaCuts;

    let calcAmount = Number(invoiceObj.totalAmount) || 0;
    let calcRate = Number(invoiceObj.rate) || 0;
    if (calcAmount === 0 && saudaCuts.length > 0) {
      saudaCuts.forEach(c => {
        const fine = Number(c.fine || c.weight) || 0;
        const r = Number(c.rate || c.saudaId?.rate) || 0;
        if (fine > 0 && r > 0) {
          calcAmount += (fine * r) / (Number(invoiceObj.ratePer) || 10);
        }
      });
      calcAmount = roundTo2Decimals(calcAmount);
      invoiceObj.totalAmount = calcAmount;
      if (calcRate === 0 && calcAmount > 0 && Number(invoiceObj.totalFineWeight) > 0) {
        invoiceObj.rate = roundTo2Decimals((calcAmount * (Number(invoiceObj.ratePer) || 10)) / Number(invoiceObj.totalFineWeight));
      }
    }

    res.status(200).json({ success: true, data: { invoice: invoiceObj } });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error fetching gold invoice', error: error.message });
  }
};

const deleteGoldInvoice = async (req, res) => {
  try {
    const invoice = await GoldInvoice.findOne({ _id: req.params.id, isDeleted: false });
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Gold invoice not found' });
    }

    // Cancel bhavcut sauda if created
    if (invoice.bhavcutSaudaId) {
      await GoldSauda.findByIdAndUpdate(invoice.bhavcutSaudaId, {
        isDeleted: true,
        deletedBy: req.user._id,
        status: 'closed'
      });
    }

    // Revert normal sauda cuts
    const cuts = await GoldInvoiceSauda.find({ invoiceId: invoice._id, isDeleted: false });
    for (const cut of cuts) {
      if (invoice.bhavcutSaudaId && String(cut.saudaId) === String(invoice.bhavcutSaudaId)) {
        continue;
      }
      const sauda = await GoldSauda.findById(cut.saudaId);
      if (sauda) {
        const newDelivered = Math.max(0, roundTo2Decimals(Number(sauda.delivered) - Number(cut.fine || cut.weight)));
        const crossQty = Number(sauda.crossQuantity) || 0;
        const newStatus = (newDelivered + crossQty) >= sauda.quantity ? 'delivered' : (newDelivered <= 0 ? 'pending' : 'partial');
        await GoldSauda.findByIdAndUpdate(sauda._id, { delivered: newDelivered, status: newStatus });
      }
    }

    await GoldInvoiceSauda.deleteMany({ invoiceId: invoice._id });

    invoice.isDeleted = true;
    invoice.deletedBy = req.user._id;
    await invoice.save();

    res.status(200).json({ success: true, message: 'Gold invoice deleted successfully' });
  } catch (error) {
    console.error('Delete Gold Invoice Error:', error);
    res.status(500).json({ success: false, message: 'Error deleting gold invoice', error: error.message });
  }
};

module.exports = {
  createGoldInvoice,
  getAllGoldInvoices,
  getGoldInvoiceById,
  deleteGoldInvoice
};
