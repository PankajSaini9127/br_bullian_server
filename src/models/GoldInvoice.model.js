const mongoose = require('mongoose');
const tenantPlugin = require('../utils/tenantPlugin');

const kachaGoldItemSchema = new mongoose.Schema({
  serialNo: {
    type: Number,
    required: true
  },
  itemName: {
    type: String,
    trim: true,
    default: ''
  },
  weight: {
    type: Number,
    required: true // Gross weight in grams (2 decimals)
  },
  purity: {
    type: Number,
    required: true // Purity / Touch percentage, e.g. 91.60
  },
  fine: {
    type: Number,
    required: true // Auto calculated: (weight * purity) / 100 (2 decimals)
  },
  remark: {
    type: String,
    trim: true,
    default: ''
  }
}, { _id: true });

const goldInvoiceSchema = new mongoose.Schema({
  invoiceNo: {
    type: String,
    trim: true,
    required: true
  },
  invoiceType: {
    type: String,
    enum: ['purchase', 'sales'],
    required: true
  },
  partyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Party',
    required: true
  },
  invoiceDate: {
    type: Date,
    required: true
  },
  goldType: {
    type: String,
    enum: ['kacha', 'fine', 'both'],
    default: 'kacha'
  },
  // Direct Fine Gold section (if fine gold is delivered/bought)
  fineWeight: {
    type: Number,
    default: 0
  },
  fineRate: {
    type: Number,
    default: 0 // rate per 10g
  },
  fineAmount: {
    type: Number,
    default: 0
  },
  // Kacha Gold items (multiple items per bill)
  kachaItems: [kachaGoldItemSchema],
  totalGrossWeight: {
    type: Number,
    default: 0
  },
  totalFineWeight: {
    type: Number,
    default: 0
  },
  rate: {
    type: Number,
    default: 0 // rate per 10g (if applicable for bill)
  },
  ratePer: {
    type: Number,
    default: 10
  },
  totalAmount: {
    type: Number,
    default: 0
  },
  isBhavCut: {
    type: Boolean,
    default: false
  },
  bhavcut: {
    weight: { type: Number, default: 0 },
    rate: { type: Number, default: 0 },
    amount: { type: Number, default: 0 }
  },
  bhavcutSaudaId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GoldSauda',
    default: null
  },
  isReturn: {
    type: Boolean,
    default: false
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

goldInvoiceSchema.plugin(tenantPlugin);
goldInvoiceSchema.index({ companyId: 1, invoiceNo: 1 }, { unique: true, sparse: true });
goldInvoiceSchema.index({ partyId: 1, isDeleted: 1, invoiceDate: -1 });
goldInvoiceSchema.index({ isDeleted: 1, invoiceType: 1, invoiceDate: -1 });

module.exports = mongoose.model('GoldInvoice', goldInvoiceSchema);
