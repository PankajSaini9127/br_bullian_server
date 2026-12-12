const Note = require('../models/Note.model');
const Payment = require('../models/Payment.model');
const Sauda = require('../models/Sauda.model');
const Invoice = require('../models/Invoice.model');
const SalesInvoice = require('../models/SalesInvoice.model');
const InvoiceSauda = require('../models/InvoiceSauda.model');
const { generateNoteNo } = require('../utils/noteGenerator');
const { generatePaymentNo } = require('../utils/paymentGenerator');

/**
 * Helper to revert fine from party's latest invoice's sauda
 */
async function revertSaudaFine({ partyId, noteType, fineToRevert, userId }) {
  const revertedSaudas = [];
  let remainingFine = Number(fineToRevert) || 0;
  if (remainingFine <= 0) {
    return { revertedSaudas, revertedInvoiceId: null, revertedInvoiceNo: '', revertedInvoiceType: '' };
  }

  // 1. Find latest invoice for this party
  // Credit note -> party returned goods / credited -> revert Sales Invoice
  // Debit note -> we returned goods / debited -> revert Purchase Invoice
  let latestInvoice = null;
  let revertedInvoiceType = '';
  let revertedInvoiceNo = '';

  if (noteType === 'credit') {
    latestInvoice = await SalesInvoice.findOne({ partyId, isDeleted: false, isReturn: false })
      .sort({ invoiceDate: -1, createdAt: -1 });
    if (latestInvoice) {
      revertedInvoiceType = 'SalesInvoice';
      revertedInvoiceNo = latestInvoice.salesInvoiceNo;
    } else {
      latestInvoice = await Invoice.findOne({ partyId, isDeleted: false, isReturn: false })
        .sort({ invoiceDate: -1, createdAt: -1 });
      if (latestInvoice) {
        revertedInvoiceType = 'Invoice';
        revertedInvoiceNo = latestInvoice.invoiceNo;
      }
    }
  } else {
    // Debit note
    latestInvoice = await Invoice.findOne({ partyId, isDeleted: false, isReturn: false })
      .sort({ invoiceDate: -1, createdAt: -1 });
    if (latestInvoice) {
      revertedInvoiceType = 'Invoice';
      revertedInvoiceNo = latestInvoice.invoiceNo;
    } else {
      latestInvoice = await SalesInvoice.findOne({ partyId, isDeleted: false, isReturn: false })
        .sort({ invoiceDate: -1, createdAt: -1 });
      if (latestInvoice) {
        revertedInvoiceType = 'SalesInvoice';
        revertedInvoiceNo = latestInvoice.salesInvoiceNo;
      }
    }
  }

  const revertedInvoiceId = latestInvoice ? latestInvoice._id : null;

  // 2. Revert from saudas linked to this latest invoice via InvoiceSauda
  if (latestInvoice) {
    const invSaudaRecords = await InvoiceSauda.find({
      invoiceId: latestInvoice._id,
      isDeleted: false
    }).populate('saudaId').sort({ createdAt: -1 });

    for (const record of invSaudaRecords) {
      if (remainingFine <= 0) break;
      const sauda = record.saudaId;
      if (!sauda || sauda.isDeleted) continue;

      const currentDelivered = Number(sauda.delivered) || 0;
      if (currentDelivered <= 0) continue;

      const cutAmount = Math.min(remainingFine, currentDelivered);
      const newDelivered = Math.max(0, currentDelivered - cutAmount);
      const newReturnedFine = Number(sauda.returnedFine || 0) + cutAmount;
      const newStatus = (newDelivered <= 0)
        ? (sauda.crossQuantity > 0 ? 'cross' : 'pending')
        : ((newDelivered + (sauda.crossQuantity || 0)) >= Number(sauda.quantity) ? 'delivered' : (sauda.crossQuantity > 0 ? 'cross' : 'partial'));

      await Sauda.findByIdAndUpdate(sauda._id, {
        delivered: newDelivered,
        returnedFine: newReturnedFine,
        status: newStatus,
        updatedBy: userId
      });

      revertedSaudas.push({
        saudaId: sauda._id,
        saudaNo: sauda.saudaNo,
        fine: cutAmount,
        previousDelivered: currentDelivered,
        newDelivered
      });

      remainingFine -= cutAmount;
    }
  }

  // 3. If remainingFine > 0, also revert from other delivered saudas of this party
  if (remainingFine > 0) {
    const targetSaudaType = noteType === 'credit' ? 'sales' : 'purchase';
    const alreadyRevertedIds = revertedSaudas.map(r => r.saudaId);

    const otherSaudas = await Sauda.find({
      partyId,
      saudaType: targetSaudaType,
      delivered: { $gt: 0 },
      isDeleted: false,
      _id: { $nin: alreadyRevertedIds }
    }).sort({ saudaDate: -1, createdAt: -1 });

    for (const sauda of otherSaudas) {
      if (remainingFine <= 0) break;
      const currentDelivered = Number(sauda.delivered) || 0;
      if (currentDelivered <= 0) continue;

      const cutAmount = Math.min(remainingFine, currentDelivered);
      const newDelivered = Math.max(0, currentDelivered - cutAmount);
      const newReturnedFine = Number(sauda.returnedFine || 0) + cutAmount;
      const newStatus = (newDelivered <= 0)
        ? (sauda.crossQuantity > 0 ? 'cross' : 'pending')
        : ((newDelivered + (sauda.crossQuantity || 0)) >= Number(sauda.quantity) ? 'delivered' : (sauda.crossQuantity > 0 ? 'cross' : 'partial'));

      await Sauda.findByIdAndUpdate(sauda._id, {
        delivered: newDelivered,
        returnedFine: newReturnedFine,
        status: newStatus,
        updatedBy: userId
      });

      revertedSaudas.push({
        saudaId: sauda._id,
        saudaNo: sauda.saudaNo,
        fine: cutAmount,
        previousDelivered: currentDelivered,
        newDelivered
      });

      remainingFine -= cutAmount;
    }
  }

  return {
    revertedSaudas,
    revertedInvoiceId,
    revertedInvoiceNo,
    revertedInvoiceType
  };
}

/**
 * Helper to restore previously reverted saudas (used on note delete or update)
 */
async function restoreRevertedSaudas(revertedSaudas, userId) {
  if (!revertedSaudas || !Array.isArray(revertedSaudas)) return;

  for (const item of revertedSaudas) {
    if (!item.saudaId || !item.fine) continue;
    const sauda = await Sauda.findById(item.saudaId);
    if (!sauda) continue;

    const restoredDelivered = Number(sauda.delivered || 0) + Number(item.fine);
    const restoredReturnedFine = Math.max(0, Number(sauda.returnedFine || 0) - Number(item.fine));
    const restoredStatus = (restoredDelivered + (sauda.crossQuantity || 0)) >= Number(sauda.quantity)
      ? 'delivered'
      : (restoredDelivered > 0 ? 'partial' : (sauda.crossQuantity > 0 ? 'cross' : 'pending'));

    await Sauda.findByIdAndUpdate(sauda._id, {
      delivered: restoredDelivered,
      returnedFine: restoredReturnedFine,
      status: restoredStatus,
      updatedBy: userId
    });
  }
}

const createNote = async (req, res) => {
  try {
    const { noteType, date, partyId, reason, amount, fine } = req.body;

    if (!noteType || !date || !partyId) {
      return res.status(400).json({
        success: false,
        message: 'Note type, date, and party id are required'
      });
    }

    if (!['credit', 'debit'].includes(noteType)) {
      return res.status(400).json({
        success: false,
        message: 'Note type must be either credit or debit'
      });
    }

    const numAmount = amount ? parseFloat(amount) : 0;
    const numFine = fine ? parseFloat(fine) : 0;

    const noteNo = await generateNoteNo(noteType);

    // 1. Revert fine from latest invoice's sauda
    let reversalResult = { revertedSaudas: [], revertedInvoiceId: null, revertedInvoiceNo: '', revertedInvoiceType: '' };
    if (numFine > 0) {
      reversalResult = await revertSaudaFine({
        partyId,
        noteType,
        fineToRevert: numFine,
        userId: req.user._id
      });
    }

    // 2. Create Note record
    const note = await Note.create({
      noteNo,
      noteType,
      date,
      partyId,
      reason: reason || '',
      amount: numAmount,
      fine: numFine,
      revertedSaudas: reversalResult.revertedSaudas,
      revertedInvoiceId: reversalResult.revertedInvoiceId,
      revertedInvoiceNo: reversalResult.revertedInvoiceNo,
      revertedInvoiceType: reversalResult.revertedInvoiceType,
      createdBy: req.user._id
    });

    // 3. Create linked Payment if amount > 0
    // Debit note = Debit party = incoming payment
    // Credit note = Credit party = outgoing payment
    if (numAmount > 0) {
      const paymentType = noteType === 'debit' ? 'incoming' : 'outgoing';
      const paymentNo = await generatePaymentNo(paymentType);

      const savedPayment = await Payment.create({
        paymentNo,
        partyId,
        paymentDate: date,
        amount: numAmount,
        advanceRemaining: numAmount,
        paymentType,
        paymentMode: 'cash',
        remark: `${noteType === 'credit' ? 'Credit Note' : 'Debit Note'} #${noteNo}${reason ? ' - ' + reason : ''}`,
        noteId: note._id,
        createdBy: req.user._id
      });

      note.paymentId = savedPayment._id;
      await note.save();
    }

    res.status(201).json({
      success: true,
      message: `${noteType === 'credit' ? 'Credit' : 'Debit'} note created successfully`,
      data: { note }
    });
  } catch (error) {
    console.error('Create Note Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error creating note',
      error: error.message
    });
  }
};

const getAllNotes = async (req, res) => {
  try {
    const { noteType, partyId, startDate, endDate, page = 1, limit = 10 } = req.query;

    const filter = { isDeleted: false };
    if (noteType) filter.noteType = noteType;
    if (partyId) filter.partyId = partyId;
    if (startDate && endDate) {
      filter.date = {
        $gte: new Date(startDate),
        $lte: new Date(endDate)
      };
    }

    const query = Note.find(filter)
      .populate('partyId', 'partyName contactNo')
      .populate('paymentId', 'paymentNo amount paymentType paymentDate')
      .populate('revertedSaudas.saudaId', 'saudaNo rate quantity delivered')
      .sort({ createdAt: -1 });

    const total = await Note.countDocuments(filter);

    let notes;
    let paginationData;

    if (limit === 'all' || limit === '0' || parseInt(limit) <= 0) {
      notes = await query;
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
      notes = await query.skip(skip).limit(limitNum);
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
        notes,
        pagination: paginationData
      }
    });
  } catch (error) {
    console.error('Get All Notes Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching notes',
      error: error.message
    });
  }
};

const getNoteById = async (req, res) => {
  try {
    const note = await Note.findOne({ _id: req.params.id, isDeleted: false })
      .populate('partyId', 'partyName contactNo address email gstin')
      .populate('paymentId', 'paymentNo amount paymentType paymentDate')
      .populate('revertedSaudas.saudaId', 'saudaNo rate quantity delivered');

    if (!note) {
      return res.status(404).json({
        success: false,
        message: 'Note not found'
      });
    }

    res.status(200).json({
      success: true,
      data: { note }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error fetching note',
      error: error.message
    });
  }
};

const updateNote = async (req, res) => {
  try {
    const { date, partyId, reason, amount, fine, isActive } = req.body;
    const note = await Note.findOne({ _id: req.params.id, isDeleted: false });
    if (!note) {
      return res.status(404).json({
        success: false,
        message: 'Note not found'
      });
    }

    const newAmount = amount !== undefined ? (parseFloat(amount) || 0) : note.amount;
    const newFine = fine !== undefined ? (parseFloat(fine) || 0) : note.fine;
    const targetPartyId = partyId || note.partyId;

    // 1. If fine or party changed, restore previously reverted saudas and re-run reversal
    let newRevertedSaudas = note.revertedSaudas;
    let newRevertedInvoiceId = note.revertedInvoiceId;
    let newRevertedInvoiceNo = note.revertedInvoiceNo;
    let newRevertedInvoiceType = note.revertedInvoiceType;

    if (newFine !== note.fine || String(targetPartyId) !== String(note.partyId)) {
      if (note.revertedSaudas && note.revertedSaudas.length > 0) {
        await restoreRevertedSaudas(note.revertedSaudas, req.user._id);
      }

      if (newFine > 0) {
        const reversalResult = await revertSaudaFine({
          partyId: targetPartyId,
          noteType: note.noteType,
          fineToRevert: newFine,
          userId: req.user._id
        });
        newRevertedSaudas = reversalResult.revertedSaudas;
        newRevertedInvoiceId = reversalResult.revertedInvoiceId;
        newRevertedInvoiceNo = reversalResult.revertedInvoiceNo;
        newRevertedInvoiceType = reversalResult.revertedInvoiceType;
      } else {
        newRevertedSaudas = [];
        newRevertedInvoiceId = null;
        newRevertedInvoiceNo = '';
        newRevertedInvoiceType = '';
      }
    }

    // 2. Handle linked payment update
    let paymentId = note.paymentId;
    if (newAmount > 0) {
      const paymentType = note.noteType === 'debit' ? 'incoming' : 'outgoing';
      if (paymentId) {
        await Payment.findByIdAndUpdate(paymentId, {
          partyId: targetPartyId,
          paymentDate: date || note.date,
          amount: newAmount,
          advanceRemaining: newAmount,
          remark: `${note.noteType === 'credit' ? 'Credit Note' : 'Debit Note'} #${note.noteNo}${reason ? ' - ' + reason : ''}`,
          updatedBy: req.user._id
        });
      } else {
        const paymentNo = await generatePaymentNo(paymentType);
        const savedPayment = await Payment.create({
          paymentNo,
          partyId: targetPartyId,
          paymentDate: date || note.date,
          amount: newAmount,
          advanceRemaining: newAmount,
          paymentType,
          paymentMode: 'cash',
          remark: `${note.noteType === 'credit' ? 'Credit Note' : 'Debit Note'} #${note.noteNo}${reason ? ' - ' + reason : ''}`,
          noteId: note._id,
          createdBy: req.user._id
        });
        paymentId = savedPayment._id;
      }
    } else if (newAmount === 0 && paymentId) {
      await Payment.findByIdAndUpdate(paymentId, {
        isDeleted: true,
        deletedBy: req.user._id,
        deletedAt: new Date()
      });
      paymentId = null;
    }

    // 3. Update Note
    const updateData = {
      date: date || note.date,
      partyId: targetPartyId,
      reason: reason !== undefined ? reason : note.reason,
      amount: newAmount,
      fine: newFine,
      paymentId,
      revertedSaudas: newRevertedSaudas,
      revertedInvoiceId: newRevertedInvoiceId,
      revertedInvoiceNo: newRevertedInvoiceNo,
      revertedInvoiceType: newRevertedInvoiceType,
      isActive: isActive !== undefined ? isActive : note.isActive,
      updatedBy: req.user._id
    };

    const updatedNote = await Note.findByIdAndUpdate(note._id, updateData, { new: true, runValidators: true });

    res.status(200).json({
      success: true,
      message: 'Note updated successfully',
      data: { note: updatedNote }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error updating note',
      error: error.message
    });
  }
};

const deleteNote = async (req, res) => {
  try {
    const note = await Note.findOne({ _id: req.params.id, isDeleted: false });
    if (!note) {
      return res.status(404).json({
        success: false,
        message: 'Note not found'
      });
    }

    // 1. Restore previously reverted saudas
    if (note.revertedSaudas && note.revertedSaudas.length > 0) {
      await restoreRevertedSaudas(note.revertedSaudas, req.user._id);
    }

    // 2. Soft-delete linked payment
    if (note.paymentId) {
      await Payment.findByIdAndUpdate(note.paymentId, {
        isDeleted: true,
        deletedBy: req.user._id,
        deletedAt: new Date()
      });
    }

    // 3. Soft-delete Note
    note.isDeleted = true;
    note.deletedBy = req.user._id;
    await note.save();

    res.status(200).json({
      success: true,
      message: 'Note deleted successfully'
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error deleting note',
      error: error.message
    });
  }
};

module.exports = {
  createNote,
  getAllNotes,
  getNoteById,
  updateNote,
  deleteNote
};
