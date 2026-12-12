const express = require('express');
const router = express.Router();
const {
  createDirectInvoice,
  getAllDirectInvoices,
  getDirectInvoiceById,
  deleteDirectInvoice
} = require('../controllers/directInvoice.controller');
const authMiddleware = require('../middleware/auth.middleware');

// All direct invoice routes require authentication
router.use(authMiddleware);

router.post('/', createDirectInvoice);
router.get('/', getAllDirectInvoices);
router.get('/:id', getDirectInvoiceById);
router.delete('/:id', deleteDirectInvoice);

module.exports = router;
