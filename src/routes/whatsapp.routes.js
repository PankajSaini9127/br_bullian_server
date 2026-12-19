const express = require('express');
const { rateLimit } = require('express-rate-limit');
const router = express.Router();
const {
  checkWhatsAppStatus,
  sendTestWhatsAppMessage,
  sendInvoiceWhatsApp,
  sendPaymentReminderWhatsApp,
  sendLedgerPdfWhatsApp,
  downloadLedgerPdf,
  sendChorsaInvoiceWhatsApp,
  sendGoldInvoiceWhatsApp,
  sendPaymentWhatsApp,
  sendPendingDeliveryWhatsApp,
  sendSaudaWhatsApp
} = require('../controllers/whatsapp.controller');
const auth = require('../middleware/auth.middleware');

const whatsappLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many WhatsApp/PDF requests. Please try again shortly.'
  }
});

// Authenticated status check
router.get('/status', auth, whatsappLimiter, checkWhatsAppStatus);

// Send test message
router.post('/send-test', auth, whatsappLimiter, sendTestWhatsAppMessage);

// Send sauda confirmation message (Template: sauda_confirmation_template)
router.post('/send-sauda', auth, whatsappLimiter, sendSaudaWhatsApp);

// Send invoice message
router.post('/send-invoice', auth, whatsappLimiter, sendInvoiceWhatsApp);

// Send payment receipt/voucher message (Previous format with balance)
router.post('/send-payment', auth, whatsappLimiter, sendPaymentWhatsApp);

// Send Chorsa / Bank invoice message (Template: chorsa_invoice_template)
router.post('/send-chorsa-invoice', auth, whatsappLimiter, sendChorsaInvoiceWhatsApp);

// Send Gold Delivery invoice message (Template: chorsa_invoice_template)
router.post('/send-gold-invoice', auth, whatsappLimiter, sendGoldInvoiceWhatsApp);

// Send payment reminder message (Cloud API template: payment_reminder)
router.post('/send-payment-reminder', auth, whatsappLimiter, sendPaymentReminderWhatsApp);

// Send Party Ledger PDF via WhatsApp Cloud API (Template: party_leadger_pdf)
router.post('/send-ledger-pdf', auth, whatsappLimiter, sendLedgerPdfWhatsApp);

// Send Pending Delivery Statement via WhatsApp
router.post('/send-pending-delivery', auth, whatsappLimiter, sendPendingDeliveryWhatsApp);

// Download / stream Ledger PDF directly
router.get('/ledger-pdf/:partyId', auth, whatsappLimiter, downloadLedgerPdf);

module.exports = router;
