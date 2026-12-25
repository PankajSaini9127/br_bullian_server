const mongoose = require('mongoose');
const tenantPlugin = require('../utils/tenantPlugin');

const goldSaudaCrosscutSchema = new mongoose.Schema({
  sourceSaudaId: { type: mongoose.Schema.Types.ObjectId, ref: 'GoldSauda', required: true },
  targetSaudaId: { type: mongoose.Schema.Types.ObjectId, ref: 'GoldSauda', required: true },
  crosscutDate: { type: Date, required: true },
  crosscutQuantity: { type: Number, required: true }, // grams
  sourceRate: { type: Number, required: true },
  targetRate: { type: Number, required: true },
  ratePer: { type: Number, default: 10 },
  targetQuantity: { type: Number, required: true },
  profitLoss: { type: Number, required: true },
  creditDebitType: { type: String, enum: ['credit', 'debit'], required: true },
  amount: { type: Number, required: true },
  description: { type: String, trim: true },
  status: { type: String, enum: ['pending', 'completed', 'cancelled'], default: 'pending' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  isDeleted: { type: Boolean, default: false },
  deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

goldSaudaCrosscutSchema.plugin(tenantPlugin);

module.exports = mongoose.model('GoldSaudaCrosscut', goldSaudaCrosscutSchema);
