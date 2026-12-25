const mongoose = require('mongoose');
const tenantPlugin = require('../utils/tenantPlugin');

const puggaSchema = new mongoose.Schema({
  paggaNo: {
    type: String,
    required: true,
    trim: true
  },
  weight: {
    type: Number,
    required: true
  },
  touch: {
    type: Number,
    required: true
  },
  remark: {
    type: String,
    trim: true
  },
  invoiceId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Invoice',
    default: null
  },
  returnInvoiceId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Invoice',
    default: null
  },
  isActive: {
    type: Boolean,
    default: true
  },
  isSold: {
    type: Boolean,
    default: false
  },
  isDukanStock: {
    type: Boolean,
    default: false
  },
  isReturned: {
    type: Boolean,
    default: false
  },
  isPurchaseReturn: {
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

puggaSchema.plugin(tenantPlugin);
puggaSchema.index({ invoiceId: 1, isDeleted: 1 });
puggaSchema.index({ isDeleted: 1, isSold: 1, isReturned: 1 });
puggaSchema.index({ paggaNo: 1 });

module.exports = mongoose.model('Pugga', puggaSchema);
