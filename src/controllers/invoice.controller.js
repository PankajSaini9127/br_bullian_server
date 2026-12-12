const Invoice = require('../models/Invoice.model');
const Pugga = require('../models/Pugga.model');
const Sauda = require('../models/Sauda.model');
const InvoiceSauda = require('../models/InvoiceSauda.model');
const SalesInvoice = require('../models/SalesInvoice.model');
const Party = require('../models/Party.model');
const { generateInvoiceNo } = require('../utils/invoiceGenerator');
const { generateSaudaNo } = require('../utils/saudaGenerator');
const { roundToHalf } = require('../utils/rounding.util');
const { sendInvoiceCreatedMessage, sendSaudaCreatedMessage } = require('../utils/whatsapp.service');

const createInvoice = async (req, res) => {
  try {
    const { partyId, invoiceDate, totalAmount, paggaItems, bhavcut, isReturn, puggaIds } = req.body;

    if (!partyId || !invoiceDate) {
      return res.status(400).json({
        success: false,
        message: 'Party id and invoice date are required'
      });
    }

    const hasBhavcut = !isReturn && bhavcut && Number(bhavcut.weight) > 0 && bhavcut.rate !== undefined && bhavcut.rate !== null && bhavcut.rate !== '' && !isNaN(Number(bhavcut.rate));

    // Parallel: generate invoice no + sauda no (if bhavcut)
    const [invoiceNo, saudaNo] = await Promise.all([
      generateInvoiceNo(),
      hasBhavcut ? generateSaudaNo() : Promise.resolve(null)
    ]);

    const invoice = await Invoice.create({
      invoiceNo,
      partyId,
      invoiceDate,
      totalAmount: totalAmount || 0,
      isReturn: isReturn || false,
      createdBy: req.user._id
    });

    let saudaUpdates = [];
    let invoiceSaudaRecords = [];
    let totalFine = 0;
    let createdPuggas = [];
    let bhavcutSauda = null;
    let saudas = [];

    if (isReturn === true && puggaIds && puggaIds.length > 0) {
      // Parallel: fetch returned puggas + saudas for reversal
      const [returnedPuggas, fetchedReturnSaudas] = await Promise.all([
        Pugga.find({ _id: { $in: puggaIds } }).select('weight touch invoiceId').lean(),
        Sauda.find({
          partyId,
          saudaType: 'purchase',
          saudaCategory: 'kachi',
          status: { $in: ['partial', 'delivered'] },
          isDeleted: false
        }).sort({ createdAt: -1 }).lean()
      ]);
      saudas = fetchedReturnSaudas;

      totalFine = returnedPuggas.reduce((sum, p) => sum + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0);

      let remainingFine = totalFine;
      for (const sauda of saudas) {
        const saudaRemainingQty = Number(sauda.delivered);
        if (saudaRemainingQty <= 0) continue;

        const fineToUse = roundToHalf(Math.min(remainingFine, saudaRemainingQty));
        if (fineToUse <= 0) break;

        const newDelivered = Math.max(0, Number(sauda.delivered) - fineToUse);
        const newReturnedFine = Number(sauda.returnedFine || 0) + fineToUse;
        const newStatus = newDelivered <= 0 ? (sauda.crossQuantity > 0 ? 'cross' : 'pending') : ((newDelivered + (sauda.crossQuantity || 0)) >= Number(sauda.quantity) ? 'delivered' : (sauda.crossQuantity > 0 ? 'cross' : 'partial'));

        saudaUpdates.push({
          updateOne: {
            filter: { _id: sauda._id },
            update: { delivered: newDelivered, returnedFine: newReturnedFine, status: newStatus, updatedBy: req.user._id }
          }
        });

        invoiceSaudaRecords.push({
          invoiceId: invoice._id,
          saudaId: sauda._id,
          weight: fineToUse,
          fine: fineToUse,
          createdBy: req.user._id
        });

        remainingFine -= fineToUse;
      }
    }

    if (isReturn !== true) {
      // Parallel: create bhavcut sauda + insert puggas
      const [createdBhavcutSauda, insertedPuggas] = await Promise.all([
        hasBhavcut ? Sauda.create({
          saudaNo,
          partyId,
          saudaDate: invoiceDate,
          quantity: bhavcut.weight,
          delivered: bhavcut.weight,
          rate: bhavcut.rate,
          saudaType: 'purchase',
          saudaCategory: 'kachi',
          isBhavCut: true,
          status: 'delivered',
          createdBy: req.user._id
        }) : Promise.resolve(null),
        (paggaItems && Array.isArray(paggaItems) && paggaItems.length > 0)
          ? Pugga.insertMany(paggaItems.map(item => ({
              paggaNo: item.paggaNo,
              weight: item.weight,
              touch: item.touch,
              remark: item.remark,
              invoiceId: invoice._id,
              isDukanStock: false,
              createdBy: req.user._id
            })))
          : Promise.resolve([])
      ]);
      bhavcutSauda = createdBhavcutSauda;

      if (bhavcutSauda) {
        await Invoice.findByIdAndUpdate(invoice._id, { bhavcutSaudaId: bhavcutSauda._id });
        invoice.bhavcutSaudaId = bhavcutSauda._id;
      }

      createdPuggas = insertedPuggas;
      totalFine = createdPuggas.reduce((sum, p) => sum + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0);

      saudas = await Sauda.find({
        partyId,
        saudaType: 'purchase',
        saudaCategory: 'kachi',
        status: { $in: ['pending', 'partial', 'cross'] },
        isDeleted: false
      }).sort({ saudaDate: 1, createdAt: 1 }).lean();

      // Only normal saudas take the non-excess fine
      const excessFine = bhavcutSauda ? Number(bhavcut.weight) : 0;
      let remainingFine = roundToHalf(Math.max(0, totalFine - excessFine));

      if (req.body.isFullCloseSauda) {
        const targetSaudaId = req.body.closeSaudaId || (saudas.length > 0 ? saudas[0]._id : null);
        let targetSauda = null;
        if (targetSaudaId) {
          targetSauda = await Sauda.findById(targetSaudaId);
        }
        if (targetSauda) {
          const prevDelivered = Number(targetSauda.delivered) || 0;
          const newTotalDelivered = prevDelivered + totalFine;

          if (!targetSauda.originalQuantity) {
            targetSauda.originalQuantity = targetSauda.quantity;
          }
          targetSauda.quantity = newTotalDelivered;
          targetSauda.delivered = newTotalDelivered;
          targetSauda.status = 'delivered';
          targetSauda.isFullDeliveredAdjusted = true;
          targetSauda.adjustmentNote = req.body.closeSaudaRemark || `Full delivered on ${totalFine}g (Original: ${targetSauda.originalQuantity}g)`;
          targetSauda.updatedBy = req.user._id;
          await targetSauda.save();

          invoiceSaudaRecords.push({
            invoiceId: invoice._id,
            saudaId: targetSauda._id,
            weight: totalFine,
            fine: totalFine,
            createdBy: req.user._id
          });
          remainingFine = 0;
        }
      }

      for (const sauda of saudas) {
        if (remainingFine <= 0) break;

        const saudaRemainingQty = sauda.quantity - sauda.delivered - (sauda.crossQuantity || 0);
        if (saudaRemainingQty <= 0) continue;

        const fineToUse = roundToHalf(Math.min(remainingFine, saudaRemainingQty));
        const newDelivered = sauda.delivered + fineToUse;
        const newStatus = (newDelivered + (sauda.crossQuantity || 0)) >= sauda.quantity ? 'delivered' : (sauda.crossQuantity > 0 ? 'cross' : 'partial');

        saudaUpdates.push({
          updateOne: {
            filter: { _id: sauda._id },
            update: { delivered: newDelivered, status: newStatus, updatedBy: req.user._id }
          }
        });

        invoiceSaudaRecords.push({
          invoiceId: invoice._id,
          saudaId: sauda._id,
          weight: fineToUse,
          fine: fineToUse,
          createdBy: req.user._id
        });

        remainingFine -= fineToUse;
      }

      if (bhavcutSauda) {
        invoiceSaudaRecords.push({
          invoiceId: invoice._id,
          saudaId: bhavcutSauda._id,
          weight: bhavcut.weight,
          fine: bhavcut.weight,
          createdBy: req.user._id
        });
      }
    } else {
      if (puggaIds && Array.isArray(puggaIds) && puggaIds.length > 0) {
        await Pugga.updateMany(
          { _id: { $in: puggaIds } },
          { returnInvoiceId: invoice._id, isPurchaseReturn: true, updatedBy: req.user._id }
        );
        createdPuggas = await Pugga.find({ _id: { $in: puggaIds } }).lean();
      }
    }

    // Parallel: bulk write saudas + insert invoice-sauda records
    const writeOps = [];
    if (saudaUpdates.length > 0) writeOps.push(Sauda.bulkWrite(saudaUpdates));
    if (invoiceSaudaRecords.length > 0) writeOps.push(InvoiceSauda.insertMany(invoiceSaudaRecords));
    if (writeOps.length > 0) await Promise.all(writeOps);

    const invoiceObj = invoice.toObject();
    invoiceObj.items = createdPuggas;
    if (bhavcutSauda) {
      invoiceObj.bhavcutSaudaId = bhavcutSauda.toObject ? bhavcutSauda.toObject() : bhavcutSauda;
    }
    if (bhavcut) {
      invoiceObj.bhavcut = bhavcut;
    }
    invoiceObj.saudaDistribution = invoiceSaudaRecords.map(r => {
      if (bhavcutSauda && String(r.saudaId) === String(bhavcutSauda._id)) {
        return {
          ...r,
          saudaId: bhavcutSauda.toObject ? bhavcutSauda.toObject() : bhavcutSauda,
          isBhavCut: true
        };
      }
      const matched = (saudas || []).find(s => String(s._id) === String(r.saudaId));
      return {
        ...r,
        saudaId: matched || r.saudaId
      };
    });

    // Trigger WhatsApp notification asynchronously
    Party.findById(partyId)
      .then(party => {
        if (party && party.contactNo) {
          sendInvoiceCreatedMessage(party, invoiceObj, createdPuggas, isReturn ? 'purchase-return' : 'purchase').catch(err => {
            console.error('Failed to send WhatsApp message for purchase invoice:', err);
          });
          if (bhavcutSauda) {
            sendSaudaCreatedMessage(party, bhavcutSauda).catch(err => {
              console.error('Failed to send WhatsApp message for Bhav Cut sauda:', err);
            });
          }
        }
      })
      .catch(err => {
        console.error('Failed to fetch party for WhatsApp message (purchase):', err);
      });

    res.status(201).json({
      success: true,
      message: 'Invoice created successfully',
      data: { invoice: invoiceObj }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false,
      message: 'Error creating invoice', 
      error: error.message 
    });
  }
};

const getAllInvoices = async (req, res) => {
  try {
    const { partyId, startDate, endDate, page = 1, limit = 10 } = req.query;
    const filter = {   };
    if (partyId) {
      filter.partyId = partyId;
    }
    if (startDate && endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      filter.invoiceDate = {
        $gte: new Date(startDate),
        $lte: end
      };
    }
    
    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;
    
    const invoices = await Invoice.find(filter)
      .populate('partyId', 'partyName contactNo address email gstin')
      .populate('bhavcutSaudaId', 'saudaNo quantity delivered rate isBhavCut')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum);
    
    const total = await Invoice.countDocuments(filter);
    
    // Fetch puggas for each invoice (both normal and return invoices)
    const invoiceIds = invoices.map(inv => inv._id);
    const puggas = await Pugga.find({
      $or: [
        { invoiceId: { $in: invoiceIds } },
        { returnInvoiceId: { $in: invoiceIds } }
      ]
    });

    // Group puggas by invoiceId or returnInvoiceId (without population)
    const puggasByInvoice = {};
    puggas.forEach(pugga => {
      // Check each invoice ID and determine if it's a return invoice
      for (const invoiceId of invoiceIds) {
        const invoice = invoices.find(inv => inv._id.toString() === invoiceId.toString());
        if (!invoice) continue;

        // If invoice is return, group by returnInvoiceId
        if (invoice.isReturn && pugga.returnInvoiceId && pugga.returnInvoiceId.toString() === invoiceId.toString()) {
          const key = invoiceId.toString();
          if (!puggasByInvoice[key]) puggasByInvoice[key] = [];
          puggasByInvoice[key].push(pugga);
        }
        // If invoice is normal, group by invoiceId
        else if (!invoice.isReturn && pugga.invoiceId && pugga.invoiceId.toString() === invoiceId.toString()) {
          const key = invoiceId.toString();
          if (!puggasByInvoice[key]) puggasByInvoice[key] = [];
          puggasByInvoice[key].push(pugga);
        }
      }
    });

    // Populate invoice details after grouping
    const allPuggaIds = puggas.map(p => p._id);
    const populatedPuggas = await Pugga.find({ _id: { $in: allPuggaIds } })
      .populate('invoiceId', 'invoiceNo invoiceDate partyId')
      .populate('returnInvoiceId', 'invoiceNo invoiceDate partyId');

    // Rebuild puggasByInvoice with populated puggas
    const populatedPuggasByInvoice = {};
    puggas.forEach(pugga => {
      // Check each invoice ID and determine if it's a return invoice
      for (const invoiceId of invoiceIds) {
        const invoice = invoices.find(inv => inv._id.toString() === invoiceId.toString());
        if (!invoice) continue;

        // If invoice is return, group by returnInvoiceId
        if (invoice.isReturn && pugga.returnInvoiceId && pugga.returnInvoiceId.toString() === invoiceId.toString()) {
          const key = invoiceId.toString();
          if (!populatedPuggasByInvoice[key]) populatedPuggasByInvoice[key] = [];
          const populated = populatedPuggas.find(p => p._id.toString() === pugga._id.toString());
          if (populated) populatedPuggasByInvoice[key].push(populated);
        }
        // If invoice is normal, group by invoiceId
        else if (!invoice.isReturn && pugga.invoiceId && pugga.invoiceId.toString() === invoiceId.toString()) {
          const key = invoiceId.toString();
          if (!populatedPuggasByInvoice[key]) populatedPuggasByInvoice[key] = [];
          const populated = populatedPuggas.find(p => p._id.toString() === pugga._id.toString());
          if (populated) populatedPuggasByInvoice[key].push(populated);
        }
      }
    });

    // Add puggas to each invoice
    const invoicesWithPuggas = invoices.map(invoice => {
      const invoiceObj = invoice.toObject();
      const items = populatedPuggasByInvoice[invoice._id.toString()] || [];
      invoiceObj.items = items;
      return invoiceObj;
    });
    
    res.status(200).json({
      success: true,
      data: { 
        invoices: invoicesWithPuggas,
        pagination: {
          currentPage: pageNum,
          totalPages: Math.ceil(total / limitNum),
          totalItems: total,
          itemsPerPage: limitNum
        }
      }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error fetching invoices', 
      error: error.message 
    });
  }
};

const getInvoiceById = async (req, res) => {
  try {
    const { page = 1, limit = 10 } = req.query;
    const invoice = await Invoice.findOne({ _id: req.params.id })
      .populate('partyId', 'partyName contactNo address email gstin')
      .populate('bhavcutSaudaId', 'saudaNo quantity delivered rate isBhavCut');
    
    if (!invoice) {
      return res.status(404).json({ 
        success: false, 
        message: 'Invoice not found' 
      });
    }
    
    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;
    
    // Fetch puggas for this invoice with pagination (both normal and return invoices)
    const puggas = await Pugga.find({
      $or: [
        { invoiceId: invoice._id },
        { returnInvoiceId: invoice._id }
      ]
    })
      .skip(skip)
      .limit(limitNum);

    const total = await Pugga.countDocuments({
      $or: [
        { invoiceId: invoice._id },
        { returnInvoiceId: invoice._id }
      ]
    });
    
    const invoiceObj = invoice.toObject();
    invoiceObj.items = puggas;
    invoiceObj.pagination = {
      currentPage: pageNum,
      totalPages: Math.ceil(total / limitNum),
      totalItems: total,
      itemsPerPage: limitNum
    };

    res.status(200).json({
      success: true,
      data: { invoice: invoiceObj }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error fetching invoice', 
      error: error.message 
    });
  }
};

const updateInvoice = async (req, res) => {
  try {
    const { invoiceNo, partyId, invoiceDate, totalAmount, isActive, paggaItems, bhavcut } = req.body;

    const existingInvoice = await Invoice.findById(req.params.id);
    if (!existingInvoice) {
      return res.status(404).json({ 
        success: false, 
        message: 'Invoice not found' 
      });
    }

    const currentPartyId = partyId || existingInvoice.partyId;
    const currentInvoiceDate = invoiceDate || existingInvoice.invoiceDate;

    // 1. Identify existing Bhav Cut Sauda (if any)
    let existingBhavcutSauda = null;
    if (existingInvoice.bhavcutSaudaId) {
      existingBhavcutSauda = await Sauda.findById(existingInvoice.bhavcutSaudaId);
    }
    const oldInvoiceSaudas = await InvoiceSauda.find({ invoiceId: existingInvoice._id, isDeleted: false });
    if (!existingBhavcutSauda) {
      for (const is of oldInvoiceSaudas) {
        const s = await Sauda.findById(is.saudaId);
        if (s && s.isBhavCut) {
          existingBhavcutSauda = s;
          break;
        }
      }
    }

    // 2. Revert old normal sauda distributions (exclude bhavcut sauda)
    for (const is of oldInvoiceSaudas) {
      if (existingBhavcutSauda && String(is.saudaId) === String(existingBhavcutSauda._id)) {
        continue;
      }
      const sauda = await Sauda.findById(is.saudaId);
      if (sauda) {
        const newDelivered = Math.max(0, Number(sauda.delivered) - is.weight);
        const newStatus = newDelivered <= 0 
          ? (sauda.crossQuantity > 0 ? 'cross' : 'pending') 
          : ((newDelivered + (sauda.crossQuantity || 0)) >= Number(sauda.quantity) ? 'delivered' : (sauda.crossQuantity > 0 ? 'cross' : 'partial'));
        await Sauda.findByIdAndUpdate(is.saudaId, { delivered: newDelivered, status: newStatus });
      }
    }
    await InvoiceSauda.deleteMany({ invoiceId: existingInvoice._id });

    // 3. Update or recreate pugga items
    if (existingInvoice.isReturn) {
      if (paggaItems && Array.isArray(paggaItems)) {
        for (const item of paggaItems) {
          if (item._id) {
            await Pugga.findByIdAndUpdate(
              item._id,
              {
                paggaNo: item.paggaNo,
                weight: item.weight,
                touch: item.touch,
                remark: item.remark,
                updatedBy: req.user._id
              },
              { new: true, runValidators: true }
            );
          }
        }
      }
    } else {
      const existingPuggas = await Pugga.find({ invoiceId: existingInvoice._id });
      const existingPuggaIds = existingPuggas.map(p => p._id.toString());
      
      if (paggaItems && Array.isArray(paggaItems)) {
        const providedPuggaIds = [];
        for (const item of paggaItems) {
          if (item._id) {
            providedPuggaIds.push(item._id.toString());
            await Pugga.findByIdAndUpdate(
              item._id,
              {
                paggaNo: item.paggaNo,
                weight: item.weight,
                touch: item.touch,
                remark: item.remark,
                updatedBy: req.user._id
              },
              { new: true, runValidators: true }
            );
          } else {
            await Pugga.create({
              paggaNo: item.paggaNo,
              weight: item.weight,
              touch: item.touch,
              remark: item.remark,
              invoiceId: existingInvoice._id,
              createdBy: req.user._id
            });
          }
        }
        const puggasToDelete = existingPuggaIds.filter(id => !providedPuggaIds.includes(id));
        if (puggasToDelete.length > 0) {
          await Pugga.deleteMany({ _id: { $in: puggasToDelete } });
        }
      } else {
        await Pugga.deleteMany({ invoiceId: existingInvoice._id });
      }
    }

    // 4. Calculate new total fine
    let totalFine = 0;
    if (existingInvoice.isReturn) {
      const returnPuggas = await Pugga.find({ returnInvoiceId: existingInvoice._id }).lean();
      totalFine = returnPuggas.reduce((sum, p) => sum + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0);
    } else {
      const updatedPuggas = await Pugga.find({ invoiceId: existingInvoice._id }).lean();
      totalFine = updatedPuggas.reduce((sum, p) => sum + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0);
    }

    // 5. Sauda distribution & Bhav Cut update/create/cancel
    let bhavcutSauda = existingBhavcutSauda;
    const saudaUpdates = [];
    const invoiceSaudaRecords = [];

    if (!existingInvoice.isReturn && totalFine > 0) {
      const excludeId = existingBhavcutSauda ? existingBhavcutSauda._id : null;
      const saudaFilter = {
        partyId: currentPartyId,
        saudaType: 'purchase',
        saudaCategory: 'kachi',
        status: { $in: ['pending', 'partial', 'cross'] },
        isDeleted: false
      };
      if (excludeId) saudaFilter._id = { $ne: excludeId };

      const availableSaudas = await Sauda.find(saudaFilter).sort({ saudaDate: 1, createdAt: 1 });

      const totalAvailablePending = availableSaudas.reduce((sum, s) => {
        const rem = Number(s.quantity) - Number(s.delivered) - (Number(s.crossQuantity) || 0);
        return sum + Math.max(0, rem);
      }, 0);

      const excessFine = totalFine > totalAvailablePending ? roundToHalf(totalFine - totalAvailablePending) : 0;

      // Handle Bhav Cut Sauda: update existing, or create new, or cancel if excess is 0
      if (excessFine > 0) {
        const rate = (bhavcut && bhavcut.rate !== undefined && bhavcut.rate !== null && !isNaN(Number(bhavcut.rate)))
          ? Number(bhavcut.rate)
          : ((existingBhavcutSauda && existingBhavcutSauda.rate !== undefined) ? Number(existingBhavcutSauda.rate) : 0);
        if (existingBhavcutSauda) {
          bhavcutSauda = await Sauda.findByIdAndUpdate(
            existingBhavcutSauda._id,
            {
              partyId: currentPartyId,
              saudaDate: currentInvoiceDate,
              quantity: excessFine,
              delivered: excessFine,
              rate: rate,
              saudaType: 'purchase',
              saudaCategory: 'kachi',
              isBhavCut: true,
              status: 'delivered',
              isDeleted: false,
              updatedBy: req.user._id
            },
            { new: true }
          );
        } else {
          const saudaNo = await generateSaudaNo();
          bhavcutSauda = await Sauda.create({
            saudaNo,
            partyId: currentPartyId,
            saudaDate: currentInvoiceDate,
            quantity: excessFine,
            delivered: excessFine,
            rate: rate,
            saudaType: 'purchase',
            saudaCategory: 'kachi',
            isBhavCut: true,
            status: 'delivered',
            createdBy: req.user._id
          });
        }
      } else {
        if (existingBhavcutSauda) {
          await Sauda.findByIdAndUpdate(existingBhavcutSauda._id, {
            isDeleted: true,
            deletedBy: req.user._id,
            status: 'cancelled'
          });
          bhavcutSauda = null;
        }
      }

      // Distribute fine across available normal saudas
      let remainingFine = roundToHalf(totalFine - excessFine);

      if (req.body.isFullCloseSauda) {
        const targetSaudaId = req.body.closeSaudaId || (availableSaudas.length > 0 ? availableSaudas[0]._id : null);
        let targetSauda = null;
        if (targetSaudaId) {
          targetSauda = await Sauda.findById(targetSaudaId);
        }
        if (targetSauda) {
          const prevDelivered = Number(targetSauda.delivered) || 0;
          const newTotalDelivered = prevDelivered + totalFine;

          if (!targetSauda.originalQuantity) {
            targetSauda.originalQuantity = targetSauda.quantity;
          }
          targetSauda.quantity = newTotalDelivered;
          targetSauda.delivered = newTotalDelivered;
          targetSauda.status = 'delivered';
          targetSauda.isFullDeliveredAdjusted = true;
          targetSauda.adjustmentNote = req.body.closeSaudaRemark || `Full delivered on ${totalFine}g (Original: ${targetSauda.originalQuantity}g)`;
          targetSauda.updatedBy = req.user._id;
          await targetSauda.save();

          invoiceSaudaRecords.push({
            invoiceId: existingInvoice._id,
            saudaId: targetSauda._id,
            weight: totalFine,
            fine: totalFine,
            createdBy: req.user._id
          });
          remainingFine = 0;
        }
      }

      for (const sauda of availableSaudas) {
        if (remainingFine <= 0) break;

        const saudaRemainingQty = Number(sauda.quantity) - Number(sauda.delivered) - (Number(sauda.crossQuantity) || 0);
        if (saudaRemainingQty <= 0) continue;

        const fineToUse = roundToHalf(Math.min(remainingFine, saudaRemainingQty));
        const newDelivered = Number(sauda.delivered) + fineToUse;
        const newStatus = (newDelivered + (sauda.crossQuantity || 0)) >= Number(sauda.quantity) ? 'delivered' : (sauda.crossQuantity > 0 ? 'cross' : 'partial');

        saudaUpdates.push({
          updateOne: {
            filter: { _id: sauda._id },
            update: { delivered: newDelivered, status: newStatus, updatedBy: req.user._id }
          }
        });

        invoiceSaudaRecords.push({
          invoiceId: existingInvoice._id,
          saudaId: sauda._id,
          weight: fineToUse,
          fine: fineToUse,
          createdBy: req.user._id
        });

        remainingFine -= fineToUse;
      }

      // Link Bhav Cut Sauda to InvoiceSauda if excessFine > 0
      if (bhavcutSauda && excessFine > 0) {
        invoiceSaudaRecords.push({
          invoiceId: existingInvoice._id,
          saudaId: bhavcutSauda._id,
          weight: excessFine,
          fine: excessFine,
          createdBy: req.user._id
        });
      }

      if (saudaUpdates.length > 0) {
        await Sauda.bulkWrite(saudaUpdates);
      }
      if (invoiceSaudaRecords.length > 0) {
        await InvoiceSauda.insertMany(invoiceSaudaRecords);
      }
    }

    const updatedInvoice = await Invoice.findByIdAndUpdate(
      req.params.id,
      {
        invoiceNo,
        partyId: currentPartyId,
        invoiceDate: currentInvoiceDate,
        totalAmount,
        isActive,
        bhavcutSaudaId: bhavcutSauda ? bhavcutSauda._id : null,
        updatedBy: req.user._id
      },
      { new: true, runValidators: true }
    );

    res.status(200).json({
      success: true,
      message: 'Invoice updated successfully',
      data: { invoice: updatedInvoice }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error updating invoice', 
      error: error.message 
    });
  }
};

const deleteInvoice = async (req, res) => {
  try {
    const invoice = await Invoice.findByIdAndUpdate(
      req.params.id,
      { isDeleted: true, deletedBy: req.user._id },
      { new: true }
    );

    if (!invoice) {
      return res.status(404).json({ 
        success: false, 
        message: 'Invoice not found' 
      });
    }

    // Cancel / delete bhavcut sauda if linked
    if (invoice.bhavcutSaudaId) {
      await Sauda.findByIdAndUpdate(invoice.bhavcutSaudaId, {
        isDeleted: true,
        deletedBy: req.user._id,
        status: 'cancelled'
      });
    }

    // Revert sauda cuts
    const oldInvoiceSaudas = await InvoiceSauda.find({ invoiceId: invoice._id });
    for (const is of oldInvoiceSaudas) {
      if (invoice.bhavcutSaudaId && String(is.saudaId) === String(invoice.bhavcutSaudaId)) {
        continue;
      }
      const sauda = await Sauda.findById(is.saudaId);
      if (sauda) {
        if (sauda.isBhavCut) {
          await Sauda.findByIdAndUpdate(is.saudaId, { isDeleted: true, deletedBy: req.user._id, status: 'cancelled' });
        } else {
          const newDelivered = Math.max(0, Number(sauda.delivered) - is.weight);
          const newStatus = newDelivered <= 0 ? (sauda.crossQuantity > 0 ? 'cross' : 'pending') : ((newDelivered + (sauda.crossQuantity || 0)) >= Number(sauda.quantity) ? 'delivered' : (sauda.crossQuantity > 0 ? 'cross' : 'partial'));
          await Sauda.findByIdAndUpdate(is.saudaId, { delivered: newDelivered, status: newStatus });
        }
      }
    }
    await InvoiceSauda.deleteMany({ invoiceId: invoice._id });

    // If return invoice is deleted, revert purchase-returned puggas
    if (invoice.isReturn) {
      await Pugga.updateMany(
        { returnInvoiceId: invoice._id },
        { returnInvoiceId: null, isPurchaseReturn: false, updatedBy: req.user._id }
      );
    }

    res.status(200).json({
      success: true,
      message: 'Invoice deleted successfully'
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error deleting invoice', 
      error: error.message 
    });
  }
};

const getInvoiceSaudaReport = async (req, res) => {
  try {
    const { partyId, startDate, endDate, page = 1, limit = 10 } = req.query;
    const filter = { isDeleted: false };

    // Fetch all invoice-sauda links with populated data
    let invoiceSaudas = await InvoiceSauda.find(filter)
      .populate({
        path: 'invoiceId',
        select: 'invoiceNo invoiceDate partyId',
        populate: { path: 'partyId', select: 'partyName' }
      })
      .populate('saudaId', 'saudaNo saudaDate quantity delivered rate saudaType status')
      .sort({ createdAt: -1 });

    // Apply date filter
    if (startDate && endDate) {
      const start = new Date(startDate);
      const end = new Date(endDate);
      invoiceSaudas = invoiceSaudas.filter(is => {
        const invDate = new Date(is.invoiceId.invoiceDate);
        return invDate >= start && invDate <= end;
      });
    }

    // Group by party
    const partyMap = {};
    for (const is of invoiceSaudas) {
      if (!is.invoiceId || !is.invoiceId.partyId) continue;
      const pId = is.invoiceId.partyId._id.toString();
      const pName = is.invoiceId.partyId.partyName;

      if (partyId && pId !== partyId) continue;

      if (!partyMap[pId]) {
        partyMap[pId] = {
          partyId: pId,
          partyName: pName,
          totalWeight: 0,
          totalFine: 0,
          invoiceCount: 0,
          saudaCount: 0,
          invoices: {}
        };
      }

      const invId = is.invoiceId._id.toString();
      if (!partyMap[pId].invoices[invId]) {
        partyMap[pId].invoices[invId] = {
          invoiceId: invId,
          invoiceNo: is.invoiceId.invoiceNo,
          invoiceDate: is.invoiceId.invoiceDate,
          totalWeight: 0,
          totalFine: 0,
          saudaCuts: []
        };
        partyMap[pId].invoiceCount++;
      }

      partyMap[pId].invoices[invId].saudaCuts.push({
        saudaId: is.saudaId._id,
        saudaNo: is.saudaId.saudaNo,
        saudaDate: is.saudaId.saudaDate,
        quantity: is.saudaId.quantity,
        delivered: is.saudaId.delivered,
        rate: is.saudaId.rate,
        status: is.saudaId.status,
        weight: is.weight,
        fine: is.fine
      });

      partyMap[pId].invoices[invId].totalWeight += is.weight || 0;
      partyMap[pId].invoices[invId].totalFine += is.fine || 0;
      partyMap[pId].totalWeight += is.weight || 0;
      partyMap[pId].totalFine += is.fine || 0;
      partyMap[pId].saudaCount++;
    }

    // Convert to array and sort
    let parties = Object.values(partyMap);
    for (const p of parties) {
      p.invoices = Object.values(p.invoices).sort((a, b) => new Date(b.invoiceDate) - new Date(a.invoiceDate));
    }
    parties.sort((a, b) => b.totalFine - a.totalFine);

    // Paginate
    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const total = parties.length;
    const paginatedParties = parties.slice((pageNum - 1) * limitNum, pageNum * limitNum);

    res.status(200).json({
      success: true,
      data: {
        parties: paginatedParties,
        pagination: {
          currentPage: pageNum,
          totalPages: Math.ceil(total / limitNum),
          totalItems: total,
          itemsPerPage: limitNum
        }
      }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error fetching invoice sauda report', 
      error: error.message 
    });
  }
};

module.exports = {
  createInvoice,
  getAllInvoices,
  getInvoiceById,
  updateInvoice,
  deleteInvoice,
  getInvoiceSaudaReport
};
