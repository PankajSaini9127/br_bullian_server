const mongoose = require('mongoose');
const tenantPlugin = require('../utils/tenantPlugin');

const invoiceSchema = new mongoose.Schema({
  invoiceNo: {
    type: String,
    trim: true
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
  totalAmount: {
    type: Number,
    default: 0
  },
  status: {
    type: String,
    enum: ['pending', 'delivered', 'partial', 'closed', 'cross'],
    default: 'pending'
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
  isActive: {
    type: Boolean,
    default: true
  },
  isReturn: {
    type: Boolean,
    default: false
  },
  isMetalPalta: {
    type: Boolean,
    default: false
  },
  referenceInvoiceId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Invoice',
    default: null
  },
  bhavcutSaudaId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Sauda',
    default: null
  },
  isDirect: {
    type: Boolean,
    default: false
  },
  paggaNo: {
    type: String,
    trim: true,
    default: ''
  },
  weight: {
    type: Number,
    default: 0
  },
  touch: {
    type: Number,
    default: 0
  },
  fine: {
    type: Number,
    default: 0
  },
  remark: {
    type: String,
    trim: true,
    default: ''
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

invoiceSchema.plugin(tenantPlugin);
invoiceSchema.index({ companyId: 1, invoiceNo: 1 }, { unique: true, sparse: true });
invoiceSchema.index({ isDeleted: 1, invoiceDate: 1 });
invoiceSchema.index({ partyId: 1, isDeleted: 1 });

module.exports = mongoose.models.Invoice || mongoose.model('Invoice', invoiceSchema);
