const mongoose = require('mongoose');
const tenantPlugin = require('../utils/tenantPlugin');

const goldInvoiceSaudaSchema = new mongoose.Schema({
  invoiceId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GoldInvoice',
    required: true
  },
  saudaId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GoldSauda',
    required: true
  },
  weight: {
    type: Number,
    required: true
  },
  fine: {
    type: Number,
    required: true
  },
  rate: {
    type: Number,
    default: 0
  },
  isDeleted: {
    type: Boolean,
    default: false
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  }
}, {
  timestamps: true
});

goldInvoiceSaudaSchema.plugin(tenantPlugin);

module.exports = mongoose.model('GoldInvoiceSauda', goldInvoiceSaudaSchema);
