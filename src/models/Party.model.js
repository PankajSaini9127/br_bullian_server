const mongoose = require('mongoose');
const tenantPlugin = require('../utils/tenantPlugin');

const partySchema = new mongoose.Schema({
  partyName: {
    type: String,
    required: true,
    trim: true
  },
  contactNo: {
    type: String,
    required: true,
    trim: true
  },
  address: {
    type: String,
    trim: true
  },
  email: {
    type: String,
    trim: true,
    lowercase: true
  },
  gstin: {
    type: String,
    trim: true
  },
  openingBalance: {
    type: Number,
    default: 0
  },
  openingBalanceType: {
    type: String,
    enum: ['lena', 'dena'],
    default: 'lena'
  },
  openingGoldBalance: {
    type: Number,
    default: 0
  },
  openingGoldBalanceType: {
    type: String,
    enum: ['lena', 'dena'],
    default: 'lena'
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

partySchema.plugin(tenantPlugin);
partySchema.index({ isDeleted: 1, partyName: 1 });
partySchema.index({ isDeleted: 1, createdAt: -1 });

module.exports = mongoose.models.Party || mongoose.model('Party', partySchema);
