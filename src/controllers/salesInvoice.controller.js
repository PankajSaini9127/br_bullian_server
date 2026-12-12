const SalesInvoice = require('../models/SalesInvoice.model');
const Pugga = require('../models/Pugga.model');
const Sauda = require('../models/Sauda.model');
const InvoiceSauda = require('../models/InvoiceSauda.model');
const Party = require('../models/Party.model');
const { generateSalesInvoiceNo } = require('../utils/salesInvoiceGenerator');
const { generateSaudaNo } = require('../utils/saudaGenerator');
const { roundToHalf } = require('../utils/rounding.util');
const { sendInvoiceCreatedMessage, sendSaudaCreatedMessage } = require('../utils/whatsapp.service');

const createSalesInvoice = async (req, res) => {
  try {
    console.log('[SALES INVOICE CREATE] Starting sales invoice creation');
    const { partyId, invoiceDate, paggaIds, totalAmount, bhavcut, isReturn } = req.body;
    console.log('[SALES INVOICE CREATE] Request body:', { partyId, invoiceDate, paggaIdsCount: paggaIds?.length, totalAmount, bhavcut, isReturn });

    if (!partyId || !invoiceDate || !paggaIds || !Array.isArray(paggaIds) || paggaIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Party id, invoice date, and pugga ids array are required'
      });
    }

    // Validation: check if any pugga is already sold or already in another sales invoice (skip for return invoices)
    if (!isReturn) {
      const existingPuggas = await Pugga.find({ _id: { $in: paggaIds }, isDeleted: { $ne: true } });
      const alreadySold = existingPuggas.filter(p => p.isSold);
      if (alreadySold.length > 0) {
        const soldPaggaNos = alreadySold.map(p => p.paggaNo).join(', ');
        return res.status(400).json({
          success: false,
          message: `These puggas are already sold: ${soldPaggaNos}`
        });
      }

    }

    const salesInvoiceNo = await generateSalesInvoiceNo();

    const salesInvoice = await SalesInvoice.create({
      salesInvoiceNo,
      partyId,
      invoiceDate,
      paggaIds,
      totalAmount: totalAmount || 0,
      isReturn: isReturn || false,
      createdBy: req.user._id
    });

    // Create sauda from bhavcut data if provided
    let bhavcutSauda = null;
    if (bhavcut && Number(bhavcut.weight) > 0 && bhavcut.rate !== undefined && bhavcut.rate !== null && bhavcut.rate !== '' && !isNaN(Number(bhavcut.rate))) {
      const saudaNo = await generateSaudaNo();
      bhavcutSauda = await Sauda.create({
        saudaNo,
        partyId,
        saudaDate: invoiceDate,
        quantity: bhavcut.weight,
        delivered: bhavcut.weight,
        rate: Number(bhavcut.rate),
        saudaType: 'sales',
        saudaCategory: 'kachi',
        isBhavCut: true,
        status: 'delivered',
        createdBy: req.user._id
      });
      await SalesInvoice.findByIdAndUpdate(salesInvoice._id, { bhavcutSaudaId: bhavcutSauda._id });
      salesInvoice.bhavcutSaudaId = bhavcutSauda._id;
    }

    // Fetch puggas for fine calculation
    const puggas = await Pugga.find({ _id: { $in: paggaIds } });

    // Calculate total fine from puggas (each rounded to nearest 0.5)
    const totalFine = puggas.reduce((sum, p) => sum + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0);

    // Find party's sales saudas based on isReturn
    let saudas;
    if (isReturn === true) {
      // For return: fetch partial first (latest), then delivered (latest)
      const partialSaudas = await Sauda.find({
        partyId,
        saudaType: 'sales',
        saudaCategory: 'kachi',
        status: 'partial',
        isDeleted: false
      }).sort({ saudaDate: -1 });

      const deliveredSaudas = await Sauda.find({
        partyId,
        saudaType: 'sales',
        saudaCategory: 'kachi',
        status: 'delivered',
        isDeleted: false
      }).sort({ saudaDate: -1 });

      saudas = [...partialSaudas, ...deliveredSaudas];
    } else {
      // For normal sales: fetch oldest saudas first based on saudaDate (FIFO)
      saudas = await Sauda.find({
        partyId,
        saudaType: 'sales',
        saudaCategory: 'kachi',
        status: { $in: ['pending', 'partial', 'cross'] },
        isDeleted: false
      }).sort({ saudaDate: 1, createdAt: 1 }).lean();
    }

    // Distribute sales invoice fine across sales saudas (excess goes to bhavcutSauda)
    const excessFine = (bhavcutSauda && isReturn !== true) ? Number(bhavcut.weight) : 0;
    let remainingFine = roundToHalf(Math.max(0, totalFine - excessFine));
    const saudaUpdates = [];
    const invoiceSaudaRecords = [];

    if (req.body.isFullCloseSauda && isReturn !== true) {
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
          invoiceId: salesInvoice._id,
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

      let saudaRemainingQty;
      if (isReturn === true) {
        // For return: check how much can be returned (delivered)
        saudaRemainingQty = Number(sauda.delivered);
      } else {
        // For normal sales: check remaining quantity (quantity - delivered - cross)
        saudaRemainingQty = Number(sauda.quantity) - Number(sauda.delivered) - (Number(sauda.crossQuantity) || 0);
      }


      console.log('saudaRemainingQty', saudaRemainingQty);
      if (saudaRemainingQty <= 0) continue;

      const fineToUse = roundToHalf(Math.min(remainingFine, saudaRemainingQty));
      const weightToUse = fineToUse;

      console.log('fineToUse', fineToUse);
      console.log('weightToUse', weightToUse);
      console.log('isReturn', isReturn);

      if (isReturn === true) {
        // Return invoice: reduce delivered (reverse) and add to returnedFine for record
        const newDelivered = Math.max(0, Number(sauda.delivered) - weightToUse);
        const newReturnedFine = Number(sauda.returnedFine) + weightToUse;
        const newStatus = newDelivered <= 0 ? (sauda.crossQuantity > 0 ? 'cross' : 'pending') : ((newDelivered + (sauda.crossQuantity || 0)) >= Number(sauda.quantity) ? 'delivered' : (sauda.crossQuantity > 0 ? 'cross' : 'partial'));
        console.log(`[SAUDA CUT - RETURN] Sauda: ${sauda.saudaNo}, Old Delivered: ${sauda.delivered}, New Delivered: ${newDelivered}, Old ReturnedFine: ${sauda.returnedFine}, New ReturnedFine: ${newReturnedFine}, Old Status: ${sauda.status}, New Status: ${newStatus}, Weight Used: ${weightToUse}`);
        saudaUpdates.push({
          updateOne: {
            filter: { _id: sauda._id },
            update: { delivered: newDelivered, returnedFine: newReturnedFine, status: newStatus, updatedBy: req.user._id }
          }
        });
      } else {
        // Normal sales invoice: update delivered
        const newDelivered = Number(sauda.delivered) + weightToUse;
        const newStatus = (newDelivered + (sauda.crossQuantity || 0)) >= Number(sauda.quantity) ? 'delivered' : (sauda.crossQuantity > 0 ? 'cross' : 'partial');
        console.log(`[SAUDA CUT - SALES] Sauda: ${sauda.saudaNo}, Old Delivered: ${sauda.delivered}, New Delivered: ${newDelivered}, Old Status: ${sauda.status}, New Status: ${newStatus}, Weight Used: ${weightToUse}`);
        saudaUpdates.push({
          updateOne: {
            filter: { _id: sauda._id },
            update: { delivered: newDelivered, status: newStatus, updatedBy: req.user._id }
          }
        });
      }

      invoiceSaudaRecords.push({
        invoiceId: salesInvoice._id,
        saudaId: sauda._id,
        weight: weightToUse,
        fine: fineToUse,
        createdBy: req.user._id
      });

      remainingFine -= fineToUse;
    }

    // Link bhavcut sauda to invoice if it was created (only for normal sales)
    if (bhavcutSauda && isReturn !== true) {
      invoiceSaudaRecords.push({
        invoiceId: salesInvoice._id,
        saudaId: bhavcutSauda._id,
        weight: bhavcut.weight,
        fine: bhavcut.weight,
        createdBy: req.user._id
      });
    }

    if (saudaUpdates.length > 0) {
      console.log(`[SAUDA CUT] Total saudas to update: ${saudaUpdates.length}`);
      await Sauda.bulkWrite(saudaUpdates);
      console.log(`[SAUDA CUT] Sauda updates completed successfully`);
    } else {
      console.log(`[SAUDA CUT] No sauda updates needed (saudaUpdates.length = 0)`);
    }
    if (invoiceSaudaRecords.length > 0) {
      console.log('[SALES INVOICE CREATE] Inserting invoice-sauda records:', invoiceSaudaRecords.length);
      await InvoiceSauda.insertMany(invoiceSaudaRecords);
      console.log('[SALES INVOICE CREATE] Invoice-sauda records inserted successfully');
    }

    // Update puggas based on isReturn
    console.log('[SALES INVOICE CREATE] Updating puggas, isReturn:', isReturn);
    if (isReturn === true) {
      // Mark puggas as returned
      await Pugga.updateMany(
        { _id: { $in: paggaIds } },
        { isReturned: true, isSold: false, updatedBy: req.user._id }
      );
      console.log('[SALES INVOICE CREATE] Puggas marked as returned');
    } else {
      // Mark puggas as sold and reset isReturned
      await Pugga.updateMany(
        { _id: { $in: paggaIds } },
        { isSold: true, isReturned: false, updatedBy: req.user._id }
      );
      console.log('[SALES INVOICE CREATE] Puggas marked as sold');
    }

    const salesInvoiceObj = salesInvoice.toObject();
    if (bhavcutSauda) {
      salesInvoiceObj.bhavcutSaudaId = bhavcutSauda.toObject ? bhavcutSauda.toObject() : bhavcutSauda;
    }
    if (bhavcut) {
      salesInvoiceObj.bhavcut = bhavcut;
    }
    salesInvoiceObj.saudaDistribution = invoiceSaudaRecords.map(r => {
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
          Pugga.find({ _id: { $in: paggaIds } }).lean()
            .then(soldPuggas => {
              sendInvoiceCreatedMessage(party, salesInvoiceObj, soldPuggas, isReturn ? 'sale-return' : 'sale').catch(err => {
                console.error('Failed to send WhatsApp message for sales invoice:', err);
              });
              if (bhavcutSauda) {
                sendSaudaCreatedMessage(party, bhavcutSauda).catch(err => {
                  console.error('Failed to send WhatsApp message for Sales Bhav Cut sauda:', err);
                });
              }
            })
            .catch(err => {
              console.error('Failed to fetch puggas for WhatsApp message (sales):', err);
            });
        }
      })
      .catch(err => {
        console.error('Failed to fetch party for WhatsApp message (sales):', err);
      });

    res.status(201).json({
      success: true,
      message: 'Sales invoice created successfully',
      data: { salesInvoice: salesInvoiceObj }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error creating sales invoice', 
      error: error.message 
    });
  }
};

const getAllSalesInvoices = async (req, res) => {
  try {
    const { partyId, startDate, endDate, page = 1, limit = 10 } = req.query;
    const filter = {     };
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
    
    const salesInvoices = await SalesInvoice.find(filter)
      .populate('partyId', 'partyName contactNo')
      .populate('paggaIds')
      .populate('bhavcutSaudaId', 'saudaNo quantity delivered rate isBhavCut')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum);
    
    const total = await SalesInvoice.countDocuments(filter);
    
    res.status(200).json({
      success: true,
      data: { 
        salesInvoices,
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
      message: 'Error fetching sales invoices', 
      error: error.message 
    });
  }
};

const getSalesInvoiceById = async (req, res) => {
  try {
    const { page = 1, limit = 10 } = req.query;
    
    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    
    const salesInvoice = await SalesInvoice.findOne({ _id: req.params.id })
      .populate('partyId', 'partyName contactNo address email gstin')
      .populate('bhavcutSaudaId', 'saudaNo quantity delivered rate isBhavCut');
    
    if (!salesInvoice) {
      return res.status(404).json({ 
        success: false, 
        message: 'Sales invoice not found' 
      });
    }

    const total = salesInvoice.paggaIds.length;
    const skip = (pageNum - 1) * limitNum;
    const paginatedPaggaIds = salesInvoice.paggaIds.slice(skip, skip + limitNum);
    
    const paggas = await Pugga.find({ _id: { $in: paginatedPaggaIds } });
    
    const salesInvoiceObj = salesInvoice.toObject();
    salesInvoiceObj.paggaIds = paggas;
    salesInvoiceObj.pagination = {
      currentPage: pageNum,
      totalPages: Math.ceil(total / limitNum),
      totalItems: total,
      itemsPerPage: limitNum
    };

    res.status(200).json({
      success: true,
      data: { salesInvoice: salesInvoiceObj }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error fetching sales invoice', 
      error: error.message 
    });
  }
};

const updateSalesInvoice = async (req, res) => {
  try {
    const { partyId, invoiceDate, paggaIds, totalAmount, isActive, bhavcut, isReturn } = req.body;

    const existingSalesInvoice = await SalesInvoice.findById(req.params.id);
    if (!existingSalesInvoice) {
      return res.status(404).json({ 
        success: false, 
        message: 'Sales invoice not found' 
      });
    }

    const currentPartyId = partyId || existingSalesInvoice.partyId;
    const currentInvoiceDate = invoiceDate || existingSalesInvoice.invoiceDate;

    // 1. Identify existing Bhavcut Sauda (if any)
    let existingBhavcutSauda = null;
    if (existingSalesInvoice.bhavcutSaudaId) {
      existingBhavcutSauda = await Sauda.findById(existingSalesInvoice.bhavcutSaudaId);
    }
    const oldInvoiceSaudas = await InvoiceSauda.find({ invoiceId: existingSalesInvoice._id, isDeleted: false });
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
        if (existingSalesInvoice.isReturn) {
          const newDelivered = Number(sauda.delivered) + is.weight;
          const newReturnedFine = Math.max(0, Number(sauda.returnedFine) - is.weight);
          const newStatus = (newDelivered + (sauda.crossQuantity || 0)) >= Number(sauda.quantity) ? 'delivered' : (sauda.crossQuantity > 0 ? 'cross' : 'partial');
          await Sauda.findByIdAndUpdate(is.saudaId, { delivered: newDelivered, returnedFine: newReturnedFine, status: newStatus });
        } else {
          const newDelivered = Math.max(0, Number(sauda.delivered) - is.weight);
          const newStatus = newDelivered <= 0 ? (sauda.crossQuantity > 0 ? 'cross' : 'pending') : ((newDelivered + (sauda.crossQuantity || 0)) >= Number(sauda.quantity) ? 'delivered' : (sauda.crossQuantity > 0 ? 'cross' : 'partial'));
          await Sauda.findByIdAndUpdate(is.saudaId, { delivered: newDelivered, status: newStatus });
        }
      }
    }
    await InvoiceSauda.deleteMany({ invoiceId: existingSalesInvoice._id });

    // 3. Mark newly added and removed puggas
    const oldPaggaIds = existingSalesInvoice.paggaIds.map(id => id.toString());
    const newPaggaIds = paggaIds ? paggaIds.map(id => (id._id || id).toString()) : [];
    const addedPaggaIds = newPaggaIds.filter(id => !oldPaggaIds.includes(id));
    if (addedPaggaIds.length > 0) {
      if (isReturn) {
        await Pugga.updateMany(
          { _id: { $in: addedPaggaIds } },
          { isReturned: true, isSold: false, updatedBy: req.user._id }
        );
      } else {
        await Pugga.updateMany(
          { _id: { $in: addedPaggaIds } },
          { isSold: true, isReturned: false, updatedBy: req.user._id }
        );
      }
    }

    const removedPaggaIds = oldPaggaIds.filter(id => !newPaggaIds.includes(id));
    if (removedPaggaIds.length > 0) {
      if (existingSalesInvoice.isReturn) {
        await Pugga.updateMany(
          { _id: { $in: removedPaggaIds } },
          { isReturned: false, updatedBy: req.user._id }
        );
      } else {
        await Pugga.updateMany(
          { _id: { $in: removedPaggaIds } },
          { isSold: false, updatedBy: req.user._id }
        );
      }
    }

    // 4. Calculate total fine from new puggas
    const updatedPuggas = await Pugga.find({ _id: { $in: newPaggaIds } });
    const totalFine = updatedPuggas.reduce((sum, p) => sum + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0);

    let bhavcutSauda = existingBhavcutSauda;
    const saudaUpdates = [];
    const invoiceSaudaRecords = [];

    if (totalFine > 0) {
      if (isReturn === true) {
        // Return logic
        const partialSaudas = await Sauda.find({
          partyId: currentPartyId,
          saudaType: 'sales',
          saudaCategory: 'kachi',
          status: 'partial',
          isDeleted: false
        }).sort({ saudaDate: -1 });

        const crossSaudas = await Sauda.find({
          partyId: currentPartyId,
          saudaType: 'sales',
          saudaCategory: 'kachi',
          status: 'cross',
          isDeleted: false
        }).sort({ saudaDate: -1 });

        const deliveredSaudas = await Sauda.find({
          partyId: currentPartyId,
          saudaType: 'sales',
          saudaCategory: 'kachi',
          status: 'delivered',
          isDeleted: false
        }).sort({ saudaDate: -1 });

        const saudas = [...partialSaudas, ...crossSaudas, ...deliveredSaudas];
        let remainingFine = totalFine;

        for (const sauda of saudas) {
          if (remainingFine <= 0) break;
          const saudaRemainingQty = Number(sauda.delivered);
          if (saudaRemainingQty <= 0) continue;

          const fineToUse = roundToHalf(Math.min(remainingFine, saudaRemainingQty));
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
            invoiceId: existingSalesInvoice._id,
            saudaId: sauda._id,
            weight: fineToUse,
            fine: fineToUse,
            createdBy: req.user._id
          });

          remainingFine -= fineToUse;
        }
      } else {
        // Normal sales invoice: check pending saudas and excess fine
        const excludeId = existingBhavcutSauda ? existingBhavcutSauda._id : null;
        const saudaFilter = {
          partyId: currentPartyId,
          saudaType: 'sales',
          saudaCategory: 'kachi',
          status: { $in: ['pending', 'partial', 'cross'] },
          isDeleted: false
        };
        if (excludeId) saudaFilter._id = { $ne: excludeId };

        const saudas = await Sauda.find(saudaFilter).sort({ saudaDate: 1, createdAt: 1 });

        const totalAvailablePending = saudas.reduce((sum, s) => {
          const rem = Number(s.quantity) - Number(s.delivered) - (Number(s.crossQuantity) || 0) - (Number(s.returnedFine) || 0);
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
                saudaType: 'sales',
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
              saudaType: 'sales',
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

        // Distribute fine across normal sales saudas
        let remainingFine = roundToHalf(totalFine - excessFine);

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
              invoiceId: existingSalesInvoice._id,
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
          const saudaRemainingQty = Number(sauda.quantity) - Number(sauda.delivered) - (Number(sauda.crossQuantity) || 0) - (Number(sauda.returnedFine) || 0);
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
            invoiceId: existingSalesInvoice._id,
            saudaId: sauda._id,
            weight: fineToUse,
            fine: fineToUse,
            createdBy: req.user._id
          });

          remainingFine -= fineToUse;
        }

        // Link Bhav Cut Sauda if excessFine > 0
        if (bhavcutSauda && excessFine > 0) {
          invoiceSaudaRecords.push({
            invoiceId: existingSalesInvoice._id,
            saudaId: bhavcutSauda._id,
            weight: excessFine,
            fine: excessFine,
            createdBy: req.user._id
          });
        }
      }

      if (saudaUpdates.length > 0) {
        await Sauda.bulkWrite(saudaUpdates);
      }
      if (invoiceSaudaRecords.length > 0) {
        await InvoiceSauda.insertMany(invoiceSaudaRecords);
      }
    }

    const updatedSalesInvoice = await SalesInvoice.findByIdAndUpdate(
      req.params.id,
      {
        partyId: currentPartyId,
        invoiceDate: currentInvoiceDate,
        paggaIds,
        totalAmount,
        isActive,
        isReturn,
        bhavcutSaudaId: bhavcutSauda ? bhavcutSauda._id : null,
        updatedBy: req.user._id
      },
      { new: true, runValidators: true }
    );

    res.status(200).json({
      success: true,
      message: 'Sales invoice updated successfully',
      data: { salesInvoice: updatedSalesInvoice }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error updating sales invoice', 
      error: error.message 
    });
  }
};

const deleteSalesInvoice = async (req, res) => {
  try {
    const salesInvoice = await SalesInvoice.findByIdAndUpdate(
      req.params.id,
      { isDeleted: true, deletedBy: req.user._id },
      { new: true }
    );

    if (!salesInvoice) {
      return res.status(404).json({ 
        success: false, 
        message: 'Sales invoice not found' 
      });
    }

    // Cancel bhavcut sauda if linked
    if (salesInvoice.bhavcutSaudaId) {
      await Sauda.findByIdAndUpdate(salesInvoice.bhavcutSaudaId, {
        isDeleted: true,
        deletedBy: req.user._id,
        status: 'cancelled'
      });
    }

    // Revert sauda cuts
    const oldInvoiceSaudas = await InvoiceSauda.find({ invoiceId: salesInvoice._id });
    for (const is of oldInvoiceSaudas) {
      if (salesInvoice.bhavcutSaudaId && String(is.saudaId) === String(salesInvoice.bhavcutSaudaId)) {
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
    await InvoiceSauda.deleteMany({ invoiceId: salesInvoice._id });

    res.status(200).json({
      success: true,
      message: 'Sales invoice deleted successfully'
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error deleting sales invoice', 
      error: error.message 
    });
  }
};

const markAsDukanStock = async (req, res) => {
  try {
    const { paggaIds } = req.body;

    if (!paggaIds || !Array.isArray(paggaIds) || paggaIds.length === 0) {
      return res.status(400).json({ 
        success: false, 
        message: 'paggaIds array is required' 
      });
    }

    await Pugga.updateMany(
      { _id: { $in: paggaIds } },
      { isDukanStock: true, updatedBy: req.user._id }
    );

    res.status(200).json({
      success: true,
      message: 'Puggas marked as dukan stock successfully'
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error marking puggas as dukan stock', 
      error: error.message 
    });
  }
};

module.exports = {
  createSalesInvoice,
  getAllSalesInvoices,
  getSalesInvoiceById,
  updateSalesInvoice,
  deleteSalesInvoice,
  markAsDukanStock
};
