const {
  sendWhatsAppRequest,
  sendSaudaCreatedMessage,
  sendInvoiceCreatedMessage,
  formatInvoiceWhatsAppMessage,
  sendPaymentReminderMessage,
  sendPartyLedgerPdfMessage,
  sendChorsaInvoiceMessage,
  sendGoldInvoiceMessage,
  sendPaymentWhatsAppMessage,
  sendPendingDeliveryMessage,
  formatPendingDeliveryWhatsAppMessage,
} = require('../utils/whatsapp.service');
const { fetchPartyLedgerData, getPartyNetBalance } = require('./party.controller');
const { generateLedgerPdfBuffer } = require('../utils/ledgerPdf.service');
const Party = require('../models/Party.model');
const Invoice = require('../models/Invoice.model');
const SalesInvoice = require('../models/SalesInvoice.model');
const Pugga = require('../models/Pugga.model');
const InvoiceSauda = require('../models/InvoiceSauda.model');
const PakkiSalePurchase = require('../models/PakkiSalePurchase.model');
const Payment = require('../models/Payment.model');
const Sauda = require('../models/Sauda.model');
const GoldSauda = require('../models/GoldSauda.model');
const GoldInvoice = require('../models/GoldInvoice.model');
const GoldInvoiceSauda = require('../models/GoldInvoiceSauda.model');

/**
 * Check WhatsApp API configuration & token validity with Meta Graph API
 */
const checkWhatsAppStatus = async (req, res) => {
  const apiUrl = process.env.WHATSAPP_API_URL || 'https://graph.facebook.com/v20.0';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const templateName = process.env.WHATSAPP_TEMPLATE_NAME || 'None';
  const invoiceTemplate = process.env.WHATSAPP_INVOICE_TEMPLATE_NAME || 'None';
  const paymentTemplate = process.env.WHATSAPP_PAYMENT_TEMPLATE_NAME || 'None';
  const reminderTemplate = process.env.WHATSAPP_PAYMENT_REMINDER_TEMPLATE_NAME || 'payment_reminder';
  const templateLang = process.env.WHATSAPP_TEMPLATE_LANG || 'en';

  if (!phoneNumberId || !accessToken) {
    return res.status(200).json({
      success: false,
      configured: false,
      message: 'WhatsApp API credentials missing in .env (WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN)',
      details: { phoneNumberId: !!phoneNumberId, accessToken: !!accessToken }
    });
  }

  try {
    const metaRes = await fetch(`${apiUrl}/${phoneNumberId}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`
      },
      signal: AbortSignal.timeout(10000)
    });

    const data = await metaRes.json();

    if (!metaRes.ok || data.error) {
      return res.status(200).json({
        success: false,
        configured: true,
        valid: false,
        message: data.error?.message || 'Invalid or expired WhatsApp Access Token',
        errorDetails: data.error,
        details: {
          phoneNumberId,
          templateName,
          templateLang
        }
      });
    }

    return res.status(200).json({
      success: true,
      configured: true,
      valid: true,
      message: 'WhatsApp Developer API is connected and active!',
      metaData: {
        verifiedName: data.verified_name || data.display_phone_number || 'Connected',
        displayPhoneNumber: data.display_phone_number,
        qualityRating: data.quality_rating,
        id: data.id
      },
      details: {
        phoneNumberId,
        templateName,
        invoiceTemplate,
        paymentTemplate,
        reminderTemplate,
        templateLang
      }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to verify WhatsApp API status: ' + error.message
    });
  }
};

/**
 * Send a test message to a specified number
 */
const sendTestWhatsAppMessage = async (req, res) => {
  const { phone, message } = req.body;
  if (!phone) {
    return res.status(400).json({ success: false, message: 'Phone number is required' });
  }

  const payload = {
    type: 'text',
    text: {
      preview_url: false,
      body: message || 'Hello from BR Jewellers! WhatsApp Developer API is connected successfully.'
    }
  };

  try {
    const result = await sendWhatsAppRequest(phone, payload);
    return res.status(200).json({
      success: true,
      message: 'Test message sent successfully!',
      result
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to send WhatsApp message',
      error: error.message
    });
  }
};

/**
 * Send invoice details via WhatsApp Developer API
 */
const sendInvoiceWhatsApp = async (req, res) => {
  const { invoiceId, invoiceType = 'purchase', phone } = req.body;

  try {
    let invoice = null;
    let party = null;
    let items = [];

    if (invoiceType === 'purchase' || invoiceType === 'purchase-return') {
      invoice = await Invoice.findById(invoiceId)
        .populate('partyId')
        .populate('bhavcutSaudaId')
        .lean();
      if (!invoice) return res.status(404).json({ success: false, message: 'Invoice not found' });
      party = invoice.partyId || {};
      items = await Pugga.find({
        $or: [{ invoiceId: invoice._id }, { returnInvoiceId: invoice._id }]
      }).lean();
    } else {
      invoice = await SalesInvoice.findById(invoiceId)
        .populate('partyId')
        .populate('bhavcutSaudaId')
        .populate('paggaIds')
        .lean();
      if (!invoice) return res.status(404).json({ success: false, message: 'Sales Invoice not found' });
      party = invoice.partyId || {};
      items = invoice.paggaIds || [];
    }

    // Populate sauda distribution with sauda details
    const saudaDist = await InvoiceSauda.find({ invoiceId: invoice._id, isDeleted: false })
      .populate('saudaId')
      .lean();
    invoice.saudaDistribution = saudaDist;

    if (phone) {
      party = { ...party, contactNo: phone };
    }

    if (!party.contactNo) {
      return res.status(400).json({ success: false, message: 'Party does not have a contact number' });
    }

    const result = await sendInvoiceCreatedMessage(party, invoice, items, invoiceType);
    return res.status(200).json({
      success: true,
      message: 'Invoice WhatsApp notification sent successfully!',
      result
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to send WhatsApp message',
      error: error.message
    });
  }
};

/**
 * Send Payment Reminder via WhatsApp Cloud API (Template: payment_reminder)
 */
const sendPaymentReminderWhatsApp = async (req, res) => {
  const { partyId, phone, partyName, amount, transactionType, isPaymentEntry } = req.body;

  try {
    let party = null;
    if (partyId) {
      party = await Party.findById(partyId).lean();
    }

    if (!party) {
      party = {
        partyName: partyName || 'Valued Party',
        contactNo: phone || ''
      };
    } else if (phone) {
      party.contactNo = phone;
    }

    if (!party.contactNo) {
      return res.status(400).json({
        success: false,
        message: 'Party does not have a valid contact number'
      });
    }

    let finalTransactionType = transactionType;
    if (partyId && isPaymentEntry) {
      const balanceInfo = await getPartyNetBalance(partyId);
      if (balanceInfo) {
        finalTransactionType = `${transactionType || 'पेमेंट'} | बाकी: ₹${Number(balanceInfo.amount || 0).toLocaleString('en-IN')} (${balanceInfo.typeText})`;
      }
    }

    const result = await sendPaymentReminderMessage({
      party,
      amount,
      transactionType: finalTransactionType,
      phone: party.contactNo
    });

    return res.status(200).json({
      success: true,
      message: 'Payment reminder sent successfully via WhatsApp Cloud API!',
      result
    });
  } catch (error) {
    console.error('[WhatsApp Cloud API] Payment Reminder error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to send WhatsApp payment reminder',
      error: error.message
    });
  }
};

/**
 * Send Party Ledger PDF via WhatsApp Cloud API (Template: party_leadger_pdf)
 */
const sendLedgerPdfWhatsApp = async (req, res) => {
  const { partyId, phone, startDate, endDate, amount, transactionType } = req.body;

  try {
    if (!partyId) {
      return res.status(400).json({ success: false, message: 'partyId is required' });
    }

    const party = await Party.findOne({ _id: partyId, isDeleted: false });
    if (!party) {
      return res.status(404).json({ success: false, message: 'Party not found' });
    }

    if (phone) {
      party.contactNo = phone;
    }

    if (!party.contactNo) {
      return res.status(400).json({ success: false, message: 'Party does not have a valid contact number' });
    }

    // 1. Fetch complete ledger data using shared backend controller logic
    const ledgerData = await fetchPartyLedgerData(partyId, startDate, endDate);

    // 2. Compute final closing amount & status in English if not provided
    let finalAmount = amount;
    let finalType = transactionType;

    if (finalAmount == null || !finalType) {
      const rawOpening = Math.abs(Math.trunc(party?.openingBalance || 0));
      const isDena = party?.openingBalanceType === 'dena';
      let tDebit = (rawOpening > 0 && isDena) ? rawOpening : 0;
      let tCredit = (rawOpening > 0 && !isDena) ? rawOpening : 0;

      const getDebitAmount = (entry) => {
        if (entry.type === 'payment') return entry.paymentType === 'incoming' ? Math.trunc(entry.amount || 0) : 0;
        if (entry.type === 'Purchase') return entry.amount ? Math.trunc(entry.amount) : (entry.saudaCuts?.reduce((s, c) => s + Math.trunc(c.cutFine * c.rate / 1000), 0) || 0);
        if (entry.type === 'crosscut') return entry.creditDebitType === 'debit' ? Math.trunc(entry.totalProfitLoss || 0) : 0;
        if (entry.type === 'sales-return') return entry.saudaCuts?.reduce((s, c) => s + Math.trunc(c.cutFine * c.rate / 1000), 0) || 0;
        if (entry.type === 'debit-note') return Math.trunc(entry.amount || 0);
        return 0;
      };

      const getCreditAmount = (entry) => {
        if (entry.type === 'payment') return entry.paymentType === 'outgoing' ? Math.trunc(entry.amount || 0) : 0;
        if (entry.type === 'sales') return entry.saudaCuts?.reduce((s, c) => s + Math.trunc(c.cutFine * c.rate / 1000), 0) || 0;
        if (entry.type === 'crosscut') return entry.creditDebitType === 'credit' ? Math.trunc(entry.totalProfitLoss || 0) : 0;
        if (entry.type === 'sales-return') return 0;
        if (entry.type === 'Purchase Return') return entry.amount ? Math.trunc(entry.amount) : (entry.saudaCuts?.reduce((s, c) => s + Math.trunc(c.cutFine * c.rate / 1000), 0) || 0);
        if (entry.type === 'credit-note') return Math.trunc(entry.amount || 0);
        return 0;
      };

      (ledgerData.entries || []).forEach(e => {
        tDebit += getDebitAmount(e);
        tCredit += getCreditAmount(e);
      });

      const net = Math.trunc(tDebit - tCredit);
      finalAmount = Math.abs(net);
      // In this system: net < 0 means lena hai (To Receive / Debit), net > 0 means dena hai (To Pay / Credit)
      finalType = net < 0 ? 'To Receive (Debit)' : (net > 0 ? 'To Pay (Credit)' : 'Settled');
    }

    // 3. Generate A4 Ledger PDF Buffer
    const pdfBuffer = await generateLedgerPdfBuffer({
      party: ledgerData.party || party,
      entries: ledgerData.entries || [],
      summary: ledgerData.summary || {},
      fineSummary: ledgerData.fineSummary || {},
      pendingSaudas: [
        ...(ledgerData.pendingSaudas || []),
        ...(ledgerData.goldPendingSaudas || []).map(s => ({
          ...(s.toObject ? s.toObject() : s),
          isGold: true,
          ratePer: s.ratePer || 10,
          goldCategory: s.goldCategory || 'fine'
        }))
      ],
      pendingSaudasSummary: ledgerData.pendingSaudasSummary || {},
      startDate,
      endDate
    });

    // 4. Send via Meta WhatsApp Cloud API with template 'party_leadger_pdf'
    const result = await sendPartyLedgerPdfMessage({
      party: ledgerData.party || party,
      pdfBuffer,
      amount: finalAmount,
      transactionType: finalType,
      startDate,
      endDate,
      phone: party.contactNo
    });

    return res.status(200).json({
      success: true,
      message: 'Party Ledger PDF successfully sent via WhatsApp!',
      result
    });
  } catch (error) {
    console.error('[WhatsApp Cloud API] Send Ledger PDF error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to send WhatsApp Ledger PDF',
      error: error.message
    });
  }
};

/**
 * Download / Stream Party Ledger PDF directly (for fallback or viewing)
 */
const downloadLedgerPdf = async (req, res) => {
  const { partyId } = req.params;
  const { startDate, endDate } = req.query;

  try {
    const party = await Party.findOne({ _id: partyId, isDeleted: false });
    if (!party) {
      return res.status(404).json({ success: false, message: 'Party not found' });
    }

    const ledgerData = await fetchPartyLedgerData(partyId, startDate, endDate);

    const pdfBuffer = await generateLedgerPdfBuffer({
      party: ledgerData.party || party,
      entries: ledgerData.entries || [],
      summary: ledgerData.summary || {},
      fineSummary: ledgerData.fineSummary || {},
      pendingSaudas: [
        ...(ledgerData.pendingSaudas || []),
        ...(ledgerData.goldPendingSaudas || []).map(s => ({
          ...(s.toObject ? s.toObject() : s),
          isGold: true,
          ratePer: s.ratePer || 10,
          goldCategory: s.goldCategory || 'fine'
        }))
      ],
      pendingSaudasSummary: ledgerData.pendingSaudasSummary || {},
      startDate,
      endDate
    });

    const filename = `Ledger_${party.partyName.replace(/\s+/g, '_')}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(pdfBuffer);
  } catch (error) {
    console.error('Download Ledger PDF error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to generate Ledger PDF',
      error: error.message
    });
  }
};

/**
 * Send Chorsa / Bank 9999 Invoice WhatsApp Message (Template: chorsa_invoice_template)
 */
const sendChorsaInvoiceWhatsApp = async (req, res) => {
  const { chorsaId, phone } = req.body;

  try {
    if (!chorsaId) {
      return res.status(400).json({ success: false, message: 'chorsaId is required' });
    }

    const record = await PakkiSalePurchase.findOne({ _id: chorsaId, isDeleted: false })
      .populate('partyId');
    if (!record) {
      return res.status(404).json({ success: false, message: 'Chorsa/Bank invoice not found' });
    }

    const party = record.partyId || { partyName: record.partyName, contactNo: phone };
    if (phone) {
      party.contactNo = phone;
    }

    if (!party.contactNo) {
      return res.status(400).json({ success: false, message: 'Party does not have a contact number' });
    }

    // Fetch sauda cuts for this record
    const saudaCuts = await InvoiceSauda.find({ invoiceId: record._id, isDeleted: false })
      .populate('saudaId', 'saudaNo saudaDate quantity delivered rate status isBhavCut');

    const formattedCuts = saudaCuts.map(cut => ({
      saudaNo: cut.saudaId?.saudaNo,
      cutWeight: cut.weight,
      cutFine: cut.fine,
      rate: cut.saudaId?.rate,
      isBhavCut: cut.saudaId?.isBhavCut
    }));

    const result = await sendChorsaInvoiceMessage({
      party,
      invoiceNo: record.invoiceNo,
      date: record.date,
      category: record.chorsaType,
      type: record.type,
      weight: record.weight,
      saudaCuts: formattedCuts,
      phone: party.contactNo
    });

    return res.status(200).json({
      success: true,
      message: 'Chorsa invoice WhatsApp message sent successfully!',
      result
    });
  } catch (error) {
    console.error('Send Chorsa Invoice WhatsApp error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to send WhatsApp message',
      error: error.message
    });
  }
};

/**
 * Send Gold Invoice / Delivery WhatsApp Message (Template: chorsa_invoice_template)
 */
const sendGoldInvoiceWhatsApp = async (req, res) => {
  const { invoiceId, phone } = req.body;

  try {
    if (!invoiceId) {
      return res.status(400).json({ success: false, message: 'invoiceId is required' });
    }

    const invoice = await GoldInvoice.findOne({ _id: invoiceId, isDeleted: false })
      .populate('partyId')
      .populate('bhavcutSaudaId');
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Gold delivery invoice not found' });
    }

    const party = invoice.partyId || { partyName: 'Valued Party', contactNo: phone };
    if (phone) {
      party.contactNo = phone;
    }

    if (!party.contactNo) {
      return res.status(400).json({ success: false, message: 'Party does not have a contact number' });
    }

    // Fetch sauda cuts for this gold invoice
    const saudaCuts = await GoldInvoiceSauda.find({ invoiceId: invoice._id, isDeleted: false })
      .populate('saudaId', 'saudaNo saudaDate quantity delivered rate status isBhavCut');

    const result = await sendGoldInvoiceMessage({
      party,
      invoice,
      saudaCuts,
      phone: party.contactNo
    });

    return res.status(200).json({
      success: true,
      message: 'Gold delivery WhatsApp message sent successfully!',
      result
    });
  } catch (error) {
    console.error('Send Gold Delivery WhatsApp error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to send WhatsApp message',
      error: error.message
    });
  }
};

/**
 * Send Payment Receipt/Voucher details via WhatsApp (Previous format with balance)
 */
const sendPaymentWhatsApp = async (req, res) => {
  const { paymentId, payment, partyId, phone } = req.body;
  try {
    let p = payment;
    if (paymentId && !p) {
      p = await Payment.findById(paymentId).populate('partyId').lean();
    }
    if (!p) {
      return res.status(404).json({ success: false, message: 'Payment not found' });
    }

    const resolvedPartyId = partyId || (p.partyId && p.partyId._id ? p.partyId._id : p.partyId);
    let party = null;
    if (resolvedPartyId) {
      party = await Party.findById(resolvedPartyId).lean();
    }
    if (!party) {
      party = {
        partyName: (p.partyId && p.partyId.partyName) || p.partyName || 'Valued Party',
        contactNo: phone || (p.partyId && p.partyId.contactNo) || ''
      };
    } else if (phone) {
      party.contactNo = phone;
    }

    if (!party.contactNo) {
      return res.status(400).json({ success: false, message: 'Party does not have a valid contact number' });
    }

    const balanceInfo = resolvedPartyId ? await getPartyNetBalance(resolvedPartyId) : null;
    const result = await sendPaymentWhatsAppMessage(party, p, balanceInfo);

    return res.status(200).json({
      success: true,
      message: 'Payment WhatsApp message sent successfully!',
      result
    });
  } catch (error) {
    console.error('[WhatsApp Service] Send payment error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to send WhatsApp payment message',
      error: error.message
    });
  }
};

/**
 * Send Pending Delivery statement message via WhatsApp
 */
const sendPendingDeliveryWhatsApp = async (req, res) => {
  const { partyId, phone, pendingDelivery } = req.body;
  try {
    if (!partyId) {
      return res.status(400).json({ success: false, message: 'partyId is required' });
    }
    const party = await Party.findOne({ _id: partyId, isDeleted: false });
    if (!party) {
      return res.status(404).json({ success: false, message: 'Party not found' });
    }
    if (phone) party.contactNo = phone;
    if (!party.contactNo) {
      return res.status(400).json({ success: false, message: 'Party does not have a contact number' });
    }

    let deliveryData = pendingDelivery;
    if (!deliveryData || !deliveryData.saudas || deliveryData.saudas.length === 0) {
      const ledgerData = await fetchPartyLedgerData(partyId);
      const silverSaudas = (ledgerData.pendingSaudas || []).map(s => {
        const sqty = parseFloat(s.quantity) || 0;
        const sdel = parseFloat(s.delivered) || 0;
        const scross = parseFloat(s.crossQuantity) || 0;
        return {
          _id: s._id,
          saudaNo: s.saudaNo,
          saudaDate: s.saudaDate,
          quantity: sqty,
          delivered: sdel,
          crossQuantity: scross,
          pendingQty: Math.max(0, sqty - sdel - scross),
          rate: parseFloat(s.rate) || 0,
          ratePer: 1000,
          saudaType: s.saudaType,
          saudaCategory: s.saudaCategory || 'kachi',
          isGold: false
        };
      });

      const goldSaudas = (ledgerData.goldPendingSaudas || []).map(s => {
        const sqty = parseFloat(s.quantity) || 0;
        const sdel = parseFloat(s.delivered) || 0;
        return {
          _id: s._id,
          saudaNo: s.saudaNo,
          saudaDate: s.saudaDate,
          quantity: sqty,
          delivered: sdel,
          pendingQty: Math.max(0, sqty - sdel),
          rate: parseFloat(s.rate) || 0,
          ratePer: s.ratePer || 10,
          saudaType: s.saudaType,
          goldCategory: s.goldCategory || 'fine',
          saudaCategory: s.goldCategory || 'fine',
          isGold: true
        };
      });

      deliveryData = {
        ...(deliveryData || {}),
        silverSummary: ledgerData.pendingSaudasSummary,
        goldSummary: ledgerData.goldPendingSaudasSummary,
        saudas: [...silverSaudas, ...goldSaudas]
      };
    }

    const result = await sendPendingDeliveryMessage({
      party,
      pendingDelivery: deliveryData,
      phone: party.contactNo
    });

    return res.status(200).json({
      success: true,
      message: 'Pending delivery message sent successfully via WhatsApp!',
      result
    });
  } catch (error) {
    console.error('[WhatsApp Cloud API] Pending delivery error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to send pending delivery WhatsApp message',
      error: error.message
    });
  }
};

/**
 * Send Sauda confirmation message via WhatsApp Cloud API (Template: sauda_confirmation_template)
 */
const sendSaudaWhatsApp = async (req, res) => {
  const { saudaId, metal = 'silver', phone } = req.body;

  try {
    if (!saudaId) {
      return res.status(400).json({ success: false, message: 'saudaId is required' });
    }

    let sauda = null;
    if (metal === 'gold') {
      sauda = await GoldSauda.findById(saudaId).populate('partyId');
    } else {
      sauda = await Sauda.findById(saudaId).populate('partyId');
    }

    if (!sauda) {
      // Try opposite model just in case metal wasn't set correctly
      if (metal === 'gold') {
        sauda = await Sauda.findById(saudaId).populate('partyId');
      } else {
        sauda = await GoldSauda.findById(saudaId).populate('partyId');
      }
    }

    if (!sauda) {
      return res.status(404).json({ success: false, message: 'Sauda not found' });
    }

    const party = sauda.partyId;
    if (!party) {
      return res.status(404).json({ success: false, message: 'Party not found for this sauda' });
    }

    const recipientParty = {
      ...party.toObject ? party.toObject() : party,
      contactNo: phone || party.contactNo
    };

    if (!recipientParty.contactNo) {
      return res.status(400).json({ success: false, message: 'Party does not have a contact number' });
    }

    const result = await sendSaudaCreatedMessage(recipientParty, sauda);

    return res.status(200).json({
      success: true,
      message: 'WhatsApp Sauda confirmation message sent successfully!',
      result
    });
  } catch (error) {
    console.error('Error sending WhatsApp sauda message:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to send WhatsApp sauda message',
      error: error.message
    });
  }
};

module.exports = {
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
};
