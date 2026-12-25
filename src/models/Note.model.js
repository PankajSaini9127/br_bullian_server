const mongoose = require('mongoose');
const tenantPlugin = require('../utils/tenantPlugin');

const noteSchema = new mongoose.Schema({
  noteNo: {
    type: String,
    trim: true
  },
  noteType: {
    type: String,
    enum: ['credit', 'debit'],
    required: true
  },
  date: {
    type: Date,
    required: true
  },
  partyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Party',
    required: true
  },
  reason: {
    type: String,
    trim: true
  },
  amount: {
    type: Number,
    default: 0
  },
  fine: {
    type: Number,
    default: 0
  },
  paymentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Payment',
    default: null
  },
  revertedInvoiceId: {
    type: mongoose.Schema.Types.ObjectId,
    default: null
  },
  revertedInvoiceNo: {
    type: String,
    default: ''
  },
  revertedInvoiceType: {
    type: String,
    default: ''
  },
  revertedSaudas: [{
    saudaId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Sauda'
    },
    saudaNo: String,
    fine: Number,
    previousDelivered: Number,
    newDelivered: Number
  }],
  isActive: {
    type: Boolean,
    default: true
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  isDeleted: {
    type: Boolean,
    default: false
  },
  deletedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  }
}, {
  timestamps: true
});

noteSchema.plugin(tenantPlugin);
noteSchema.index({ companyId: 1, noteNo: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('Note', noteSchema);
