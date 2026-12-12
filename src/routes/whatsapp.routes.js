const express = require('express');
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

// Public or authenticated status check
router.get('/status', checkWhatsAppStatus);

// Send test message
router.post('/send-test', auth, sendTestWhatsAppMessage);

// Send sauda confirmation message (Template: sauda_confirmation_template)
router.post('/send-sauda', auth, sendSaudaWhatsApp);

// Send invoice message
router.post('/send-invoice', auth, sendInvoiceWhatsApp);

// Send payment receipt/voucher message (Previous format with balance)
router.post('/send-payment', auth, sendPaymentWhatsApp);

// Send Chorsa / Bank invoice message (Template: chorsa_invoice_template)
router.post('/send-chorsa-invoice', auth, sendChorsaInvoiceWhatsApp);

// Send Gold Delivery invoice message (Template: chorsa_invoice_template)
router.post('/send-gold-invoice', auth, sendGoldInvoiceWhatsApp);

// Send payment reminder message (Cloud API template: payment_reminder)
router.post('/send-payment-reminder', auth, sendPaymentReminderWhatsApp);

// Send Party Ledger PDF via WhatsApp Cloud API (Template: party_leadger_pdf)
router.post('/send-ledger-pdf', auth, sendLedgerPdfWhatsApp);

// Send Pending Delivery Statement via WhatsApp
router.post('/send-pending-delivery', auth, sendPendingDeliveryWhatsApp);

// Download / stream Ledger PDF directly
router.get('/ledger-pdf/:partyId', auth, downloadLedgerPdf);

module.exports = router;
