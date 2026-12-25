const mongoose = require('mongoose');
const tenantPlugin = require('../utils/tenantPlugin');

const pakkiSalePurchaseSchema = new mongoose.Schema({
  invoiceNo: {
    type: String,
    trim: true
  },
  partyName: {
    type: String,
    trim: true
  },
  partyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Party',
    required: true
  },
  date: {
    type: Date,
    required: true
  },
  weight: {
    type: Number,
    default: 0
  },
  grossWeight: {
    type: Number,
    default: 0
  },
  touch: {
    type: Number,
    default: 0
  },
  pcs: {
    type: Number,
    default: 0
  },
  remark: {
    type: String,
    trim: true,
    default: ''
  },
  type: {
    type: String,
    enum: ['buy', 'sell'],
    required: true
  },
  chorsaType: {
    type: String,
    enum: ['chorsa-999', 'bank-9999', 'kachi'],
    default: 'chorsa-999'
  },
  isActive: {
    type: Boolean,
    default: true
  },
  skipSaudaCut: {
    type: Boolean,
    default: false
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

pakkiSalePurchaseSchema.plugin(tenantPlugin);
pakkiSalePurchaseSchema.index({ companyId: 1, invoiceNo: 1 }, { unique: true, sparse: true });
pakkiSalePurchaseSchema.index({ isDeleted: 1, date: 1 });
pakkiSalePurchaseSchema.index({ partyId: 1, isDeleted: 1 });

module.exports = mongoose.model('PakkiSalePurchase', pakkiSalePurchaseSchema);
