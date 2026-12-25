const mongoose = require('mongoose');
const tenantPlugin = require('../utils/tenantPlugin');

const goldPaltaSchema = new mongoose.Schema({
  paltaNo: {
    type: String,
    trim: true,
    required: true
  },
  partyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Party',
    required: true // Refiner / Melting artisan
  },
  date: {
    type: Date,
    required: true // Date given for melting
  },
  // Kacha gold given for melting
  grossWeight: {
    type: Number,
    required: true // Total gross weight in grams (2 decimals)
  },
  estimatedPurity: {
    type: Number,
    default: 0
  },
  estimatedFine: {
    type: Number,
    default: 0
  },
  kachaItems: [{
    serialNo: Number,
    itemName: String,
    weight: Number,
    purity: Number,
    fine: Number,
    remark: String
  }],
  // Testing & Tukde addition
  testedPurity: {
    type: Number,
    default: 0 // e.g. 94.80
  },
  tukde: {
    type: Number,
    default: 0 // e.g. 30 (added after decimal: +0.30 -> 95.10)
  },
  finalPurity: {
    type: Number,
    default: 0 // testedPurity + (tukde / 100) -> e.g. 95.10
  },
  expectedFine: {
    type: Number,
    default: 0 // (grossWeight * finalPurity) / 100 (2 decimals)
  },
  // Return fine gold details
  receivedDate: {
    type: Date,
    default: null
  },
  receivedFine: {
    type: Number,
    default: 0 // Actual fine gold returned
  },
  fineDifference: {
    type: Number,
    default: 0 // receivedFine - expectedFine (negative = shortage / कम आया, positive = excess / ज्यादा आया)
  },
  differenceType: {
    type: String,
    enum: ['exact', 'shortage', 'excess'],
    default: 'exact'
  },
  // Settlement calculation
  settlementType: {
    type: String,
    enum: ['cash', 'account_gold', 'both', 'none'],
    default: 'none'
  },
  rate: {
    type: Number,
    default: 0 // Gold rate per 10g
  },
  ratePer: {
    type: Number,
    default: 10
  },
  cashAmount: {
    type: Number,
    default: 0 // Cash amount calculated: Math.abs(fineDifference) * (rate / ratePer)
  },
  cashAction: {
    type: String,
    enum: ['none', 'received', 'paid'],
    default: 'none' // 'received' = kam aaya to bhav katkar cash liya; 'paid' = jyada aaya to cash diya
  },
  cashStatus: {
    type: String,
    enum: ['pending', 'settled'],
    default: 'pending'
  },
  accountGoldWeight: {
    type: Number,
    default: 0 // Fine gold grams to adjust in party gold account
  },
  accountGoldDirection: {
    type: String,
    enum: ['none', 'lena', 'dena'],
    default: 'none' // 'lena' = party se gold lena hai (shortage); 'dena' = party ko gold dena hai (excess)
  },
  status: {
    type: String,
    enum: ['sent', 'received', 'completed', 'cancelled'],
    default: 'sent'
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

goldPaltaSchema.plugin(tenantPlugin);
goldPaltaSchema.index({ companyId: 1, paltaNo: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('GoldPalta', goldPaltaSchema);
