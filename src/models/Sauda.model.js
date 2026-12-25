const mongoose = require('mongoose');
const tenantPlugin = require('../utils/tenantPlugin');

const saudaSchema = new mongoose.Schema({
  saudaNo: {
    type: String,
    trim: true
  },
  partyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Party',
    required: true
  },
  saudaDate: {
    type: Date,
    required: true
  },
  quantity: {
    type: Number,
    required: true
  },
  originalQuantity: {
    type: Number,
    default: null
  },
  isFullDeliveredAdjusted: {
    type: Boolean,
    default: false
  },
  adjustmentNote: {
    type: String,
    default: null
  },
  delivered: {
    type: Number,
    default: 0
  },
  crossQuantity: {
    type: Number,
    default: 0
  },
  returnedFine: {
    type: Number,
    default: 0
  },
  rate: {
    type: Number,
    required: true
  },
  saudaType: {
    type: String,
    enum: ['sales', 'purchase'],
    required: true
  },
  saudaCategory: {
    type: String,
    enum: ['kachi', 'chorsa-999', 'bank-9999'],
    default: 'kachi'
  },
  isBhavCut: {
    type: Boolean,
    default: false
  },
  paymentStatus: {
    type: String,
    enum: ['unpaid', 'partial', 'paid'],
    default: 'unpaid'
  },
  paidAmount: {
    type: Number,
    default: 0
  },
  isCrosscut: {
    type: Boolean,
    default: false
  },
  status: {
    type: String,
    enum: ['pending', 'delivered', 'closed', 'partial', 'cross'],
    default: 'pending'
  },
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

saudaSchema.plugin(tenantPlugin);
saudaSchema.index({ companyId: 1, saudaNo: 1 }, { unique: true, sparse: true });
saudaSchema.index({ partyId: 1, isDeleted: 1, saudaDate: -1 });
saudaSchema.index({ isDeleted: 1, saudaType: 1, status: 1 });

module.exports = mongoose.model('Sauda', saudaSchema);
