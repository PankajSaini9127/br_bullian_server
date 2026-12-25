const mongoose = require('mongoose');
const tenantPlugin = require('../utils/tenantPlugin');

const goldSaudaSchema = new mongoose.Schema({
  saudaNo: {
    type: String,
    trim: true,
    required: true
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
    required: true // in grams (2 decimals)
  },
  originalQuantity: {
    type: Number,
    default: null
  },
  delivered: {
    type: Number,
    default: 0
  },
  rate: {
    type: Number,
    required: true // rate per 10g (or per 1g based on ratePer)
  },
  ratePer: {
    type: Number,
    default: 10 // default 10g (standard Indian bullion rate format)
  },
  saudaType: {
    type: String,
    enum: ['purchase', 'sales'],
    required: true
  },
  goldCategory: {
    type: String,
    enum: ['fine', 'kacha'],
    default: 'fine'
  },
  crossQuantity: {
    type: Number,
    default: 0 // grams settled via cross cut (not physically delivered)
  },
  isCrosscut: {
    type: Boolean,
    default: false
  },
  isBhavCut: {
    type: Boolean,
    default: false
  },
  status: {
    type: String,
    enum: ['pending', 'partial', 'delivered', 'closed'],
    default: 'pending'
  },
  isFullDeliveredAdjusted: {
    type: Boolean,
    default: false
  },
  adjustmentNote: {
    type: String,
    default: null
  },
  remarks: {
    type: String,
    trim: true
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

goldSaudaSchema.plugin(tenantPlugin);
goldSaudaSchema.index({ companyId: 1, saudaNo: 1 }, { unique: true, sparse: true });
goldSaudaSchema.index({ partyId: 1, isDeleted: 1, saudaDate: -1 });
goldSaudaSchema.index({ isDeleted: 1, saudaType: 1, status: 1 });

module.exports = mongoose.model('GoldSauda', goldSaudaSchema);
