const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/auth.middleware');

const {
  createGoldSauda,
  getAllGoldSaudas,
  getGoldSaudaById,
  updateGoldSauda,
  deleteGoldSauda,
  getPartyPendingGoldSaudas,
  closeOrAdjustGoldSauda,
  crossCutExistingGoldSauda
} = require('../controllers/goldSauda.controller');

const {
  createGoldInvoice,
  getAllGoldInvoices,
  getGoldInvoiceById,
  deleteGoldInvoice
} = require('../controllers/goldInvoice.controller');

const {
  createGoldPalta,
  getAllGoldPaltas,
  getGoldPaltaById,
  receiveGoldPalta,
  updateGoldPalta,
  deleteGoldPalta
} = require('../controllers/goldPalta.controller');

const { getGoldStockSummary } = require('../controllers/goldStock.controller');
const { getPartyGoldLedger } = require('../controllers/goldLedger.controller');

// All gold routes require authentication
router.use(authMiddleware);

// --- Gold Sauda Routes ---
router.post('/sauda', createGoldSauda);
router.get('/sauda', getAllGoldSaudas);
router.get('/sauda/party/:partyId/pending', getPartyPendingGoldSaudas);
router.post('/sauda/:id/close-adjust', closeOrAdjustGoldSauda);
router.post('/sauda/:id/crosscut', crossCutExistingGoldSauda);
router.get('/sauda/:id', getGoldSaudaById);
router.put('/sauda/:id', updateGoldSauda);
router.delete('/sauda/:id', deleteGoldSauda);

// --- Gold Delivery / Invoice Routes ---
router.post('/invoice', createGoldInvoice);
router.get('/invoice', getAllGoldInvoices);
router.get('/invoice/:id', getGoldInvoiceById);
router.delete('/invoice/:id', deleteGoldInvoice);

// --- Gold Palta (Melting) Routes ---
router.post('/palta', createGoldPalta);
router.get('/palta', getAllGoldPaltas);
router.post('/palta/:id/receive', receiveGoldPalta);
router.get('/palta/:id', getGoldPaltaById);
router.put('/palta/:id', updateGoldPalta);
router.delete('/palta/:id', deleteGoldPalta);

// --- Gold Stock Routes ---
router.get('/stock', getGoldStockSummary);

// --- Gold Ledger Routes ---
router.get('/party/:partyId/ledger', getPartyGoldLedger);

module.exports = router;
