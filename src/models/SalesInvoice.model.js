const mongoose = require('mongoose');
const tenantPlugin = require('../utils/tenantPlugin');

const salesInvoiceSchema = new mongoose.Schema({
  salesInvoiceNo: {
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
  paggaIds: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Pugga'
  }],
  totalAmount: {
    type: Number,
    default: 0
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
  isReturn: {
    type: Boolean,
    default: false
  },
  isActive: {
    type: Boolean,
    default: true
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

salesInvoiceSchema.plugin(tenantPlugin);
salesInvoiceSchema.index({ companyId: 1, salesInvoiceNo: 1 }, { unique: true, sparse: true });
salesInvoiceSchema.index({ isDeleted: 1, invoiceDate: 1 });
salesInvoiceSchema.index({ partyId: 1, isDeleted: 1 });

module.exports = mongoose.models.SalesInvoice || mongoose.model('SalesInvoice', salesInvoiceSchema);
