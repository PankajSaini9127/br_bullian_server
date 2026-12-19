/**
 * WhatsApp Cloud API Service
 */

const { generateInvoicePdfBuffer } = require('./invoicePdf.service');
const WHATSAPP_API_URL = process.env.WHATSAPP_API_URL || 'https://graph.facebook.com/v20.0';
const WHATSAPP_PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID;
const WHATSAPP_ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN;
const WHATSAPP_TEMPLATE_NAME = process.env.WHATSAPP_TEMPLATE_NAME || 'sauda_confirmation_template';
const WHATSAPP_PAYMENT_REMINDER_TEMPLATE_NAME = process.env.WHATSAPP_PAYMENT_REMINDER_TEMPLATE_NAME || 'payment_reminder';
const WHATSAPP_LEDGER_PDF_TEMPLATE_NAME = process.env.WHATSAPP_LEDGER_PDF_TEMPLATE_NAME || 'party_leadger_pdf';
const WHATSAPP_TEMPLATE_LANG = process.env.WHATSAPP_TEMPLATE_LANG || 'en';

/**
 * Sends a WhatsApp message using the WhatsApp Cloud API.
 * @param {string} to - Recipient phone number
 * @param {object} payload - The message payload
 */
async function sendWhatsAppRequest(to, payload) {
  if (!WHATSAPP_PHONE_NUMBER_ID || !WHATSAPP_ACCESS_TOKEN) {
    console.warn('[WhatsApp Service] WhatsApp configuration is missing (WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN). Message not sent.');
    return null;
  }

  // Clean phone number: remove non-digits
  let formattedPhone = to.replace(/\D/g, '');
  
  // Format for Indian numbers: if 10 digits, prepend country code '91'
  if (formattedPhone.length === 10) {
    formattedPhone = '91' + formattedPhone;
  }

  const url = `${WHATSAPP_API_URL}/${WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const headers = {
    'Authorization': `Bearer ${WHATSAPP_ACCESS_TOKEN}`,
    'Content-Type': 'application/json'
  };

  const body = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: formattedPhone,
    ...payload
  };

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    });

    const data = await response.json();
    if (!response.ok) {
      console.error('[WhatsApp Service] Error response from Meta API:', JSON.stringify(data));
      throw new Error(data.error?.message || 'Failed to send WhatsApp message');
    }

    console.log(`[WhatsApp Service] Message sent successfully to ${formattedPhone}. Message ID:`, data.messages?.[0]?.id);
    return data;
  } catch (error) {
    console.error('[WhatsApp Service] Error sending WhatsApp message:', error);
    throw error;
  }
}

/**
 * Uploads a document/media buffer to Meta WhatsApp Media API
 * @param {Buffer} buffer - File buffer
 * @param {string} filename - Filename with extension
 * @param {string} mimeType - MIME type (default application/pdf)
 * @returns {Promise<string>} mediaId
 */
async function uploadMediaToWhatsApp(buffer, filename = 'invoice.pdf', mimeType = 'application/pdf') {
  if (!WHATSAPP_PHONE_NUMBER_ID || !WHATSAPP_ACCESS_TOKEN) return null;
  const url = `${WHATSAPP_API_URL}/${WHATSAPP_PHONE_NUMBER_ID}/media`;

  const formData = new FormData();
  const blob = new Blob([buffer], { type: mimeType });
  formData.append('file', blob, filename);
  formData.append('type', mimeType);
  formData.append('messaging_product', 'whatsapp');

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}`
    },
    body: formData,
    signal: AbortSignal.timeout(20000)
  });

  const data = await response.json();
  if (!response.ok) {
    console.error('[WhatsApp Service] Meta Media API upload error:', JSON.stringify(data));
    throw new Error(data.error?.message || 'Failed to upload media to WhatsApp');
  }

  console.log('[WhatsApp Service] Meta Media uploaded successfully. Media ID:', data.id);
  return data.id;
}

/**
 * Sends a notification when a new Sauda is created.
 * @param {object} party - The party object
 * @param {object} sauda - The sauda object
 */
async function sendSaudaCreatedMessage(party, sauda) {
  const partyName = party.partyName || '-';
  const saudaNo = sauda.saudaNo || '-';
  const isGold = Boolean(sauda.goldCategory || sauda.isGold || sauda.metal === 'gold');

  const quantityFormatted = isGold
    ? (Number(sauda.quantity) >= 1000 
        ? `${(Number(sauda.quantity) / 1000).toFixed(3)} Kg (${Number(sauda.quantity).toFixed(2)} g)`
        : `${Number(sauda.quantity).toFixed(2)} g`)
    : (Number(sauda.quantity) >= 1000 
        ? (Number(sauda.quantity) / 1000).toFixed(3) + ' Kg' 
        : Number(sauda.quantity).toFixed(2) + ' g');

  const rateFormatted = sauda.rate ? Number(sauda.rate).toLocaleString('en-IN') : '0';
  const saudaType = sauda.saudaType === 'sales' ? 'Sale (बिक्री)' : 'Purchase (खरीद)';
  const dateStr = sauda.saudaDate ? new Date(sauda.saudaDate).toLocaleDateString('en-GB') : new Date().toLocaleDateString('en-GB');
  
  let saudaCategoryStr = '';
  if (isGold) {
    if (sauda.goldCategory === 'fine') {
      saudaCategoryStr = 'Gold Fine 99.50 (सोना)';
    } else if (sauda.goldCategory === 'kacha') {
      saudaCategoryStr = 'Gold Kacha (सोना कच्चा)';
    } else {
      saudaCategoryStr = 'Gold (सोना)';
    }
  } else {
    saudaCategoryStr = sauda.saudaCategory || 'kachi';
    if (saudaCategoryStr === 'kachi') {
      saudaCategoryStr = 'Silver Kachi (चांदी कच्ची)';
    } else if (saudaCategoryStr === 'chorsa-999') {
      saudaCategoryStr = 'Silver Chorsa 999 (चौरसा)';
    } else if (saudaCategoryStr === 'bank-9999') {
      saudaCategoryStr = 'Silver Bank 9999 (बैंक)';
    }
  }

  if (sauda.isBhavCut) {
    saudaCategoryStr += ' [भाव काट]';
  }

  if (WHATSAPP_TEMPLATE_NAME) {
    // Template-based message structure (Template: sauda_confirmation / sauda_confirmation_template)
    // Format:
    // *सौदा पुष्टि / SAUDA CONFIRMATION*
    // नमस्ते *{{1}}*,
    // 
    // आपका सौदा सफलतापूर्वक बुक हो गया है:
    // 
    // 📋 सौदा नंबर: *#{{2}}*
    // 🔹 सौदा प्रकार: *{{3}}*
    // 🔹 मेटल: *{{4}}*
    // ⚖️ वज़न: *{{5}}*
    // 💰 भाव (Rate): *₹{{6}}*
    // 📅 तारीख: *{{7}}*
    // 
    // धन्यवाद! 🙏
    // *BR BULLION*
    const payload = {
      type: 'template',
      template: {
        name: WHATSAPP_TEMPLATE_NAME,
        language: {
          code: WHATSAPP_TEMPLATE_LANG
        }
      }
    };

    // If template is 'hello_world', it has 0 variables, so we don't send any parameters
    if (WHATSAPP_TEMPLATE_NAME !== 'hello_world') {
      payload.template.components = [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: partyName },            // {{1}} पार्टी नाम
            { type: 'text', text: saudaNo },              // {{2}} सौदा नंबर
            { type: 'text', text: saudaType },            // {{3}} सौदा प्रकार
            { type: 'text', text: saudaCategoryStr },     // {{4}} मेटल / कैटेगरी
            { type: 'text', text: quantityFormatted },    // {{5}} वज़न
            { type: 'text', text: rateFormatted },        // {{6}} भाव (Rate)
            { type: 'text', text: dateStr }               // {{7}} तारीख
          ]
        }
      ];
    }

    try {
      return await sendWhatsAppRequest(party.contactNo, payload);
    } catch (templateError) {
      console.warn(`[WhatsApp Service] Template '${WHATSAPP_TEMPLATE_NAME}' failed with code ${WHATSAPP_TEMPLATE_LANG}: ${templateError.message}`);
      
      // If language was 'en', retry once with 'hi' (Hindi) in case template was created in Hindi
      if (WHATSAPP_TEMPLATE_LANG !== 'hi') {
        try {
          console.log(`[WhatsApp Service] Retrying template '${WHATSAPP_TEMPLATE_NAME}' with language 'hi'...`);
          payload.template.language.code = 'hi';
          return await sendWhatsAppRequest(party.contactNo, payload);
        } catch (hiErr) {
          console.warn(`[WhatsApp Service] Template retry with 'hi' also failed: ${hiErr.message}`);
        }
      }

      console.log('[WhatsApp Service] Falling back to direct WhatsApp text message...');
    }
  }

  // Direct Fallback text message matching exact template format
  const rateLabel = isGold ? `₹${rateFormatted} / 10g` : `₹${rateFormatted}`;
  const textMessage = `*सौदा पुष्टि / SAUDA CONFIRMATION*\nनमस्ते *${partyName}*,\n\nआपका सौदा सफलतापूर्वक बुक हो गया है:\n\n📋 सौदा नंबर: *#${saudaNo}*\n🔹 सौदा प्रकार: *${saudaType}*\n🔹 मेटल: *${saudaCategoryStr}*\n⚖️ वज़न: *${quantityFormatted}*\n💰 भाव (Rate): *${rateLabel}*\n📅 तारीख: *${dateStr}*\n\nधन्यवाद! 🙏\n*BR BULLION*`;
  const payload = {
    type: 'text',
    text: {
      preview_url: false,
      body: textMessage
    }
  };
  return sendWhatsAppRequest(party.contactNo, payload);
}

/**
 * Formats WhatsApp text message for Invoice (Purchase or Sale)
 */
function formatInvoiceWhatsAppMessage({ party, invoice, items = [], invoiceType = 'purchase', saudaCutInfo = '', bhavcutInfo = '' }) {
  const isSale = invoiceType === 'sale';
  const partyName = party.partyName || '-';
  const invNo = invoice.invoiceNo || invoice.salesInvoiceNo || '-';
  const invDate = invoice.invoiceDate ? new Date(invoice.invoiceDate).toLocaleDateString('en-GB') : new Date().toLocaleDateString('en-GB');

  let totalGrossWt = 0;
  let totalFine = 0;

  const validItems = (items || []).filter(item => item && (item.paggaNo || item.weight || item.touch || item.fine));
  const totalPaggas = validItems.length;

  const itemsLines = validItems.map((item, idx) => {
    const weight = parseFloat(item.weight) || 0;
    const touch = parseFloat(item.touch) || 0;
    const fine = item.fine != null ? parseFloat(item.fine) : (weight * touch / 100);
    totalGrossWt += weight;
    totalFine += fine;
    return `${idx + 1}. *#${item.paggaNo || '-'}* | Wt: ${weight.toFixed(2)}g | Touch: ${touch.toFixed(2)}% | Fine: ${fine.toFixed(2)}g`;
  }).join('\n');

  if (totalGrossWt === 0 && invoice.totalGrossWeight) totalGrossWt = parseFloat(invoice.totalGrossWeight) || 0;
  if (totalFine === 0 && invoice.totalFine) totalFine = parseFloat(invoice.totalFine) || 0;

  const title = isSale ? '📤 *OUTGOING KACHI SALE INVOICE*' : '📥 *INCOMING KACHI PURCHASE INVOICE*';

  let msg = `*BR JEWELLERS*\n`;
  msg += `--------------------------------\n`;
  msg += `${title}\n`;
  msg += `*Party:* ${partyName}\n`;
  msg += `*Invoice No:* ${invNo}\n`;
  msg += `*Date:* ${invDate}\n`;
  msg += `--------------------------------\n`;
  if (itemsLines) {
    msg += `📦 *PAGGA DETAILS:*\n${itemsLines}\n`;
    msg += `--------------------------------\n`;
  }
  msg += `📊 *SUMMARY:*\n`;
  msg += `🔹 *Total Paggas:* ${totalPaggas}\n`;
  msg += `🔹 *Total Gross Wt:* ${totalGrossWt.toFixed(2)} g\n`;
  msg += `🔹 *Total Fine:* ${totalFine.toFixed(2)} g\n`;
  if (saudaCutInfo) {
    msg += `🔹 *Sauda Cut:* ${saudaCutInfo}\n`;
  }
  if (bhavcutInfo) {
    msg += `🔹 *Bhav Cut:* ${bhavcutInfo}\n`;
  } else if (invoice.bhavcutSaudaId || invoice.bhavcut) {
    const bc = invoice.bhavcutSaudaId || invoice.bhavcut;
    const bcWt = parseFloat(bc.quantity || bc.weight) || 0;
    const bcRate = parseFloat(bc.rate) || 0;
    if (bcWt > 0) {
      const formattedBc = formatSettlementLine(bcWt, bcRate, bc.amount);
      if (formattedBc) {
        msg += `🔹 *Bhav Cut:* ${formattedBc}\n`;
      }
    }
  }
  msg += `--------------------------------\n`;
  msg += `Thank you for your business! 🙏`;

  return msg;
}

/**
 * Format a settlement line: Qty * Rate = ₹Amount
 */
function formatSettlementLine(weight, rate, amount) {
  const wt = parseFloat(weight) || 0;
  const rt = parseFloat(rate) || 0;
  if (wt <= 0) return null;
  if (rt <= 0) return `${wt}g`;
  const ratePerGram = rt > 1000 ? (rt / 1000) : rt;
  const amt = amount != null ? Math.round(Number(amount)) : Math.round(wt * ratePerGram);
  return `${wt} * ${rt} = ₹${amt.toLocaleString('en-IN')}`;
}

/**
 * Sends a WhatsApp notification when an Invoice is created.
 */
async function sendInvoiceCreatedMessage(party, invoice, items = [], invoiceType = 'purchase', pdfOptions = {}) {
  if (!party || !party.contactNo) return null;

  const isSale = invoiceType === 'sale';
  const invTypeStr = isSale ? 'Kachi Sales' : 'Kachi Purchase';
  const partyName = party.partyName || '-';
  const invNo = invoice.invoiceNo || invoice.salesInvoiceNo || '-';
  const invDate = invoice.invoiceDate ? new Date(invoice.invoiceDate).toLocaleDateString('en-GB') : new Date().toLocaleDateString('en-GB');

  let totalGrossWt = 0;
  let totalFine = 0;
  const validItems = (items || []).filter(item => item && (item.paggaNo || item.weight || item.touch || item.fine));
  const totalPaggas = validItems.length;

  validItems.forEach(item => {
    const weight = parseFloat(item.weight) || 0;
    const touch = parseFloat(item.touch) || 0;
    const fine = item.fine != null ? parseFloat(item.fine) : (weight * touch / 100);
    totalGrossWt += weight;
    totalFine += fine;
  });

  if (totalGrossWt === 0 && invoice.totalGrossWeight) totalGrossWt = parseFloat(invoice.totalGrossWeight) || 0;
  if (totalFine === 0 && invoice.totalFine) totalFine = parseFloat(invoice.totalFine) || 0;

  // Sauda Cut extraction (excluding bhav cut)
  let saudaCutText = 'None';
  if (invoice.saudaDistribution && Array.isArray(invoice.saudaDistribution) && invoice.saudaDistribution.length > 0) {
    const regularCuts = invoice.saudaDistribution.filter(sd => {
      const isBc = sd.isBhavCut || (sd.saudaId && sd.saudaId.isBhavCut);
      return !isBc;
    });

    if (regularCuts.length > 0) {
      const formattedCuts = regularCuts.map(sd => {
        const wt = sd.fine != null ? sd.fine : (sd.weight || 0);
        const rate = (sd.saudaId && sd.saudaId.rate) || sd.rate || 0;
        return formatSettlementLine(wt, rate);
      }).filter(Boolean);

      if (formattedCuts.length > 0) {
        saudaCutText = formattedCuts.join(', ');
      }
    }
  }

  // Bhav Cut extraction
  let bhavcutText = 'None';
  let bcItem = null;

  if (invoice.bhavcutSaudaId && typeof invoice.bhavcutSaudaId === 'object' && (invoice.bhavcutSaudaId.quantity || invoice.bhavcutSaudaId.weight || invoice.bhavcutSaudaId.rate)) {
    bcItem = {
      weight: invoice.bhavcutSaudaId.quantity || invoice.bhavcutSaudaId.weight,
      rate: invoice.bhavcutSaudaId.rate,
      amount: invoice.bhavcutSaudaId.amount
    };
  } else if (invoice.bhavcut && (invoice.bhavcut.weight || invoice.bhavcut.quantity || invoice.bhavcut.rate)) {
    bcItem = {
      weight: invoice.bhavcut.weight || invoice.bhavcut.quantity,
      rate: invoice.bhavcut.rate,
      amount: invoice.bhavcut.amount
    };
  } else if (invoice.saudaDistribution && Array.isArray(invoice.saudaDistribution)) {
    const bcRecord = invoice.saudaDistribution.find(sd => sd.isBhavCut || (sd.saudaId && sd.saudaId.isBhavCut));
    if (bcRecord) {
      bcItem = {
        weight: bcRecord.fine != null ? bcRecord.fine : (bcRecord.weight || 0),
        rate: (bcRecord.saudaId && bcRecord.saudaId.rate) || bcRecord.rate || 0,
        amount: bcRecord.amount
      };
    }
  }

  if (bcItem) {
    const formattedBc = formatSettlementLine(bcItem.weight, bcItem.rate, bcItem.amount);
    if (formattedBc) {
      bhavcutText = formattedBc;
    }
  }

  const invoiceTemplate = process.env.WHATSAPP_INVOICE_TEMPLATE_NAME;

  if (invoiceTemplate) {
    try {
      const components = [];

      // Generate real invoice PDF in memory & upload directly to Meta Media API
      let uploadedMediaId = pdfOptions.mediaId || null;
      try {
        const pdfBuffer = await generateInvoicePdfBuffer({
          party,
          invoice,
          items,
          invoiceType,
          saudaCutText: saudaCutText !== 'None' ? saudaCutText : '',
          bhavcutText: bhavcutText !== 'None' ? bhavcutText : ''
        });
        uploadedMediaId = await uploadMediaToWhatsApp(pdfBuffer, `${invNo}.pdf`);
      } catch (pdfErr) {
        console.warn('[WhatsApp Service] Real invoice PDF generation/upload error:', pdfErr.message);
      }

      // If PDF document is available, uploaded, or template name includes pdf, add header component
      const hasPdfHeader = uploadedMediaId || pdfOptions.link || pdfOptions.mediaId || (invoiceTemplate && invoiceTemplate.toLowerCase().includes('pdf'));
      if (hasPdfHeader) {
        const docLink = pdfOptions.link || process.env.WHATSAPP_DEFAULT_PDF_URL || 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf';
        components.push({
          type: 'header',
          parameters: [
            {
              type: 'document',
              document: {
                ...(uploadedMediaId ? { id: uploadedMediaId } : { link: docLink }),
                filename: `${invNo}.pdf`
              }
            }
          ]
        });
      }

      // Body parameters: {{1}} to {{8}} matching verified template:
      // {{1}}: invTypeStr (e.g. Kachi Sales / Kachi Purchase)
      // {{2}}: invNo
      // {{3}}: invDate
      // {{4}}: totalPaggas (number)
      // {{5}}: Gross Weight (e.g. 1000g)
      // {{6}}: Total Fine (e.g. 7800g)
      // {{7}}: Sauda Cut
      // {{8}}: Bhav Cut
      components.push({
        type: 'body',
        parameters: [
          { type: 'text', text: invTypeStr },
          { type: 'text', text: invNo },
          { type: 'text', text: invDate },
          { type: 'text', text: String(totalPaggas) },
          { type: 'text', text: `${totalGrossWt.toFixed(2)}g` },
          { type: 'text', text: `${totalFine.toFixed(2)}g` },
          { type: 'text', text: saudaCutText },
          { type: 'text', text: bhavcutText }
        ]
      });

      const payload = {
        type: 'template',
        template: {
          name: invoiceTemplate,
          language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en' },
          components
        }
      };

      return await sendWhatsAppRequest(party.contactNo, payload);
    } catch (templateError) {
      console.warn(`[WhatsApp Service] Template '${invoiceTemplate}' send failed (${templateError.message}). Falling back to text message...`);
    }
  }

  // Fallback to text message
  const textMessage = formatInvoiceWhatsAppMessage({
    party,
    invoice,
    items,
    invoiceType,
    saudaCutInfo: saudaCutText !== 'None' ? saudaCutText : '',
    bhavcutInfo: bhavcutText !== 'None' ? bhavcutText : ''
  });

  const payload = {
    type: 'text',
    text: {
      preview_url: false,
      body: textMessage
    }
  };

  return sendWhatsAppRequest(party.contactNo, payload);
}

/**
 * Formats WhatsApp text message for Payment (Incoming / Outgoing)
 */
function formatPaymentWhatsAppMessage({ party, payment, balanceInfo }) {
  const isIncoming = payment.paymentType === 'incoming';
  const partyName = party.partyName || '-';
  const paymentNo = payment.paymentNo || '-';
  const dateStr = payment.paymentDate ? new Date(payment.paymentDate).toLocaleDateString('en-GB') : new Date().toLocaleDateString('en-GB');
  const amountFormatted = Number(payment.amount || 0).toLocaleString('en-IN');
  
  let modeStr = 'Cash';
  if (payment.paymentMode === 'bank_transfer') modeStr = 'Bank Transfer';
  else if (payment.paymentMode === 'cheque') modeStr = 'Cheque';
  else if (payment.paymentMode === 'upi') modeStr = 'UPI';

  const typeHeader = isIncoming 
    ? '🟢 *PAYMENT RECEIPT (रसीद - जमा)*' 
    : '🔴 *PAYMENT VOUCHER (भुगतान - दिया)*';

  const actionText = isIncoming ? 'Amount Received (जमा)' : 'Amount Paid (भुगतान)';

  let msg = `*BR JEWELLERS*\n`;
  msg += `--------------------------------\n`;
  msg += `${typeHeader}\n`;
  msg += `*Party:* ${partyName}\n`;
  msg += `*${isIncoming ? 'Receipt No' : 'Voucher No'}:* ${paymentNo}\n`;
  msg += `*Date:* ${dateStr}\n`;
  msg += `--------------------------------\n`;
  msg += `💵 *${actionText}:* ₹${amountFormatted}\n`;
  msg += `💳 *Payment Mode:* ${modeStr}\n`;
  if (payment.remark) {
    msg += `📝 *Remark:* ${payment.remark}\n`;
  }
  if (balanceInfo) {
    msg += `--------------------------------\n`;
    msg += `⚖️ *पिछला बाकी (Balance):* ₹${Number(balanceInfo.amount || 0).toLocaleString('en-IN')} (${balanceInfo.typeText})\n`;
  }
  msg += `--------------------------------\n`;
  msg += isIncoming 
    ? `Thank you for your payment! 🙏\n*BR JEWELLERS*` 
    : `Payment processed successfully! 🙏\n*BR JEWELLERS*`;

  return msg;
}

/**
 * Sends a WhatsApp notification when a Payment is created.
 */
async function sendPaymentWhatsAppMessage(party, payment, balanceInfo = null) {
  if (!party || !party.contactNo) return null;

  // Exact previous format with balance details
  const textMessage = formatPaymentWhatsAppMessage({ party, payment, balanceInfo });
  const payload = {
    type: 'text',
    text: {
      preview_url: false,
      body: textMessage
    }
  };

  return await sendWhatsAppRequest(party.contactNo, payload);
}

/**
 * Sends a WhatsApp payment reminder using the Cloud API template 'payment_reminder'.
 * Template body variables:
 * {{1}} = Party Name
 * {{2}} = Amount (e.g. 25,000)
 * {{3}} = Transaction Type: Debit (Party Degi) / Credit (Party ko Dena)
 */
async function sendPaymentReminderMessage({ party, amount, transactionType, phone = null }) {
  const contactNo = phone || party?.contactNo;
  if (!contactNo) {
    throw new Error('Party does not have a valid contact number');
  }

  const partyName = party?.partyName || '-';
  const formattedAmount = Math.round(Math.abs(amount || 0)).toLocaleString('en-IN');
  const typeText = transactionType || 'पार्टी देगी';
  const templateName = process.env.WHATSAPP_PAYMENT_REMINDER_TEMPLATE_NAME || 'payment_reminder';
  const langCode = process.env.WHATSAPP_TEMPLATE_LANG || 'en';

  if (templateName) {
    try {
      const payload = {
        type: 'template',
        template: {
          name: templateName,
          language: { code: langCode },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: partyName },
                { type: 'text', text: formattedAmount },
                { type: 'text', text: typeText }
              ]
            }
          ]
        }
      };
      return await sendWhatsAppRequest(contactNo, payload);
    } catch (templateError) {
      console.warn(`[WhatsApp Service] Template '${templateName}' send failed (${templateError.message}). Falling back to text message...`);
      // Fallback to text message if session window is active
      const textMessage = `*TRANSACTION SUMMARY*\n• Party: *${partyName}*\n• Amount: *₹${formattedAmount}*\n• Transaction Type: *${typeText}*\n\nKindly check and clear. 🙏\nThank you!`;
      const fallbackPayload = {
        type: 'text',
        text: { preview_url: false, body: textMessage }
      };
      try {
        return await sendWhatsAppRequest(contactNo, fallbackPayload);
      } catch (fallbackError) {
        throw templateError;
      }
    }
  }

  // Fallback text message
  const textMessage = `*TRANSACTION SUMMARY*\n• Party: *${partyName}*\n• Amount: *₹${formattedAmount}*\n• Transaction Type: *${typeText}*\n\nKindly check and clear. 🙏\nThank you!`;
  const payload = {
    type: 'text',
    text: { preview_url: false, body: textMessage }
  };
  return sendWhatsAppRequest(contactNo, payload);
}

/**
 * Sends Party Ledger PDF via WhatsApp Cloud API using template 'party_leadger_pdf'.
 * Uploads generated PDF to Meta Media API and attaches it.
 * Template: party_leadger_pdf
 * Header: Document (PDF)
 * Body variables:
 * {{1}} = Party Name
 * {{2}} = Closing Amount (e.g. 50,000)
 * {{3}} = Transaction Type (To Receive (Debit) / To Pay (Credit))
 */
async function sendPartyLedgerPdfMessage({ party, pdfBuffer, amount, transactionType, startDate = null, endDate = null, phone = null }) {
  const contactNo = phone || party?.contactNo;
  if (!contactNo) {
    throw new Error('Party does not have a valid contact number');
  }

  const partyName = party?.partyName || '-';
  const formattedAmount = Math.round(Math.abs(amount || 0)).toLocaleString('en-IN');
  const typeText = transactionType || 'To Receive (Debit)';
  const templateName = process.env.WHATSAPP_LEDGER_PDF_TEMPLATE_NAME || 'party_leadger_pdf';
  const langCode = process.env.WHATSAPP_TEMPLATE_LANG || 'en';
  const filename = `Ledger_${partyName.replace(/\s+/g, '_')}.pdf`;

  // 1. Upload generated PDF to Meta Media API
  let uploadedMediaId = null;
  try {
    uploadedMediaId = await uploadMediaToWhatsApp(pdfBuffer, filename, 'application/pdf');
  } catch (uploadErr) {
    console.warn('[WhatsApp Service] Meta Media upload for Ledger PDF failed:', uploadErr.message);
  }

  const caption = `*TRANSACTION SUMMARY*\n• Party: *${partyName}*\n• Amount: *₹${formattedAmount}*\n• Transaction Type: *${typeText}*\n\n📄 Detailed ledger statement PDF is attached.\nKindly check and clear. 🙏\nThank you!\n*BR BULLION*`;

  // 2. Try sending using WhatsApp Cloud API Template
  if (templateName && uploadedMediaId) {
    try {
      const payload = {
        type: 'template',
        template: {
          name: templateName,
          language: { code: langCode },
          components: [
            {
              type: 'header',
              parameters: [
                {
                  type: 'document',
                  document: {
                    id: uploadedMediaId,
                    filename: filename
                  }
                }
              ]
            },
            {
              type: 'body',
              parameters: [
                { type: 'text', text: partyName },
                { type: 'text', text: formattedAmount },
                { type: 'text', text: typeText }
              ]
            }
          ]
        }
      };
      return await sendWhatsAppRequest(contactNo, payload);
    } catch (templateError) {
      console.warn(`[WhatsApp Service] Template '${templateName}' failed (${templateError.message}). Falling back to direct document message...`);
    }
  }

  // 3. Fallback: Direct Document message with caption
  if (uploadedMediaId) {
    const documentPayload = {
      type: 'document',
      document: {
        id: uploadedMediaId,
        caption: caption,
        filename: filename
      }
    };
    return await sendWhatsAppRequest(contactNo, documentPayload);
  }

  // 4. Fallback: Text message if media upload failed
  const textPayload = {
    type: 'text',
    text: { preview_url: false, body: caption }
  };
  return sendWhatsAppRequest(contactNo, textPayload);
}

/**
 * Send Chorsa / Bank 9999 Invoice via WhatsApp Cloud API (Template: chorsa_invoice_template)
 * Template:
 * • Party: *{{1}}*
 * • Invoice No: *{{2}}*
 * • Date: *{{3}}*
 * • Category: *{{4}}*
 * • Type: *{{5}}*
 * • Weight: *{{6}}g*
 * 
 * 📊 *SAUDA CUT DETAILS:*
 * {{7}}
 * 
 * • Total Amount: *₹{{8}}*
 * 
 * Thank you for your business! 🙏
 */
async function sendChorsaInvoiceMessage({
  party,
  invoiceNo,
  date,
  category,
  type,
  weight,
  saudaCuts = [],
  amount,
  phone,
  isGold = false
}) {
  const contactNo = phone || party.contactNo;
  if (!contactNo) {
    throw new Error('Party has no valid contact number for WhatsApp');
  }

  const partyName = party.partyName || '-';
  const invNo = invoiceNo || '-';
  const dateStr = date ? new Date(date).toLocaleDateString('en-GB') : new Date().toLocaleDateString('en-GB');

  const goldFlag = Boolean(isGold || (category && String(category).toLowerCase().includes('gold')));
  let catName = 'Chorsa 999';
  if (goldFlag) {
    if (category === 'fine' || category === 'gold-fine') {
      catName = 'Gold Fine 99.50';
    } else if (category === 'kacha' || category === 'gold-kacha') {
      catName = 'Gold Kacha';
    } else if (category === 'both') {
      catName = 'Gold (Fine + Kacha)';
    } else if (category) {
      catName = category;
    } else {
      catName = 'Gold Fine 99.50';
    }
  } else if (category === 'bank-9999') {
    catName = 'Bank 9999';
  } else if (category === 'chorsa-999') {
    catName = 'Chorsa 999';
  } else if (category) {
    catName = category;
  }

  const lowerType = String(type || '').toLowerCase();
  let typeText = 'Sale';
  if (lowerType === 'buy' || lowerType === 'purchase') {
    typeText = 'Purchase';
  } else if (lowerType === 'delivery') {
    typeText = 'Delivery';
  } else {
    typeText = 'Sale';
  }

  const weightStr = (Number(weight) || 0).toFixed(2);
  const defaultDivisor = goldFlag ? 10 : 1000;

  // Compute sauda cuts text for {{7}}
  let cutsText = '-';
  let computedAmount = 0;
  if (Array.isArray(saudaCuts) && saudaCuts.length > 0) {
    cutsText = saudaCuts.map((cut) => {
      const cutQty = (Number(cut.cutWeight || cut.cutFine || cut.fine || cut.weight) || 0).toFixed(2);
      const rate = Number(cut.rate || cut.saudaId?.rate) || 0;
      const cutDivisor = cut.ratePer || defaultDivisor;
      const amt = Math.trunc((cutQty * rate) / cutDivisor);
      computedAmount += amt;
      const saudaName = cut.saudaNo || cut.saudaId?.saudaNo || (cut.isBhavCut || cut.saudaId?.isBhavCut ? 'Bhav Cut' : '-');
      const rateSuffix = goldFlag ? ' / 10g' : '';
      return `• #${saudaName}: ${cutQty}g @ ₹${rate ? rate.toLocaleString('en-IN') : '-'}${rateSuffix} = ₹${amt ? amt.toLocaleString('en-IN') : '-'}`;
    }).join('\n');
  }

  const finalAmount = (amount != null && Number(amount) > 0)
    ? Math.max(Number(amount), computedAmount)
    : computedAmount;
  const amountStr = Math.trunc(finalAmount).toLocaleString('en-IN');

  const templateName = process.env.WHATSAPP_CHORSA_INVOICE_TEMPLATE_NAME || 'chorsa_invoice_template';
  const templateLang = process.env.WHATSAPP_TEMPLATE_LANG || 'en';

  if (templateName) {
    try {
      const payload = {
        type: 'template',
        template: {
          name: templateName,
          language: { code: templateLang },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: partyName },
                { type: 'text', text: invNo },
                { type: 'text', text: dateStr },
                { type: 'text', text: catName },
                { type: 'text', text: typeText },
                { type: 'text', text: weightStr },
                { type: 'text', text: cutsText },
                { type: 'text', text: amountStr }
              ]
            }
          ]
        }
      };

      return await sendWhatsAppRequest(contactNo, payload);
    } catch (err) {
      console.warn(`[WhatsApp Service] Template '${templateName}' failed: ${err.message}. Trying direct text message fallback...`);
    }
  }

  // Fallback: Direct text message matching exact template format
  let fallbackText = `• Party: *${partyName}*\n`;
  fallbackText += `• Invoice No: *${invNo}*\n`;
  fallbackText += `• Date: *${dateStr}*\n`;
  fallbackText += `• Category: *${catName}*\n`;
  fallbackText += `• Type: *${typeText}*\n`;
  fallbackText += `• Weight: *${weightStr}g*\n\n`;
  fallbackText += `📊 *SAUDA CUT DETAILS:*\n${cutsText}\n\n`;
  fallbackText += `• Total Amount: *₹${amountStr}*\n\n`;
  fallbackText += `Thank you for your business! 🙏\n*BR BULLION*`;

  const textPayload = {
    type: 'text',
    text: { preview_url: false, body: fallbackText }
  };
  return sendWhatsAppRequest(contactNo, textPayload);
}

/**
 * Sends a WhatsApp notification for Gold Delivery (Sale or Purchase) using the Chorsa Invoice template
 */
async function sendGoldInvoiceMessage({
  party,
  invoice,
  saudaCuts = [],
  phone
}) {
  const partyObj = party || invoice.partyId || {};
  const partyName = partyObj.partyName || '-';
  const invNo = invoice.invoiceNo || '-';
  const invDate = invoice.invoiceDate || invoice.date;
  const isSale = invoice.invoiceType === 'sales' || invoice.type === 'sales' || invoice.type === 'sale';
  const typeText = isSale ? 'Sale' : 'Purchase';
  
  let catName = 'Gold Fine 99.50';
  if (invoice.goldType === 'kacha') catName = 'Gold Kacha';
  else if (invoice.goldType === 'both') catName = 'Gold Fine & Kacha';
  else if (invoice.goldType === 'fine') catName = 'Gold Fine 99.50';

  const weight = invoice.totalFineWeight || invoice.fineWeight || invoice.totalGrossWeight || 0;

  // Format sauda cuts and sum cut amounts
  let cutsTotalAmount = 0;
  const formattedCuts = (saudaCuts || []).map(cut => {
    const cutFine = Number(cut.fine || cut.cutFine || cut.weight || cut.cutWeight) || 0;
    const cutRate = Number(cut.rate || cut.saudaId?.rate) || 0;
    if (cutFine > 0 && cutRate > 0) {
      cutsTotalAmount += (cutFine * cutRate) / 10;
    }
    return {
      saudaNo: cut.saudaId?.saudaNo || cut.saudaNo,
      cutWeight: cutFine,
      cutFine: cutFine,
      rate: cutRate,
      ratePer: 10,
      isBhavCut: cut.isBhavCut || cut.saudaId?.isBhavCut
    };
  });

  const finalInvoiceAmount = Math.max(Number(invoice.totalAmount) || 0, Math.trunc(cutsTotalAmount));

  return await sendChorsaInvoiceMessage({
    party: partyObj,
    invoiceNo: invNo,
    date: invDate,
    category: catName,
    type: typeText,
    weight,
    saudaCuts: formattedCuts,
    amount: finalInvoiceAmount,
    phone: phone || partyObj.contactNo,
    isGold: true
  });
}

/**
 * Helper to parse and calculate pending delivery totals for both Silver and Gold
 */
function parsePendingDeliverySaudas(allSaudas, pendingDelivery = {}) {
  const silverBuySaudas = [];
  const silverSellSaudas = [];
  const goldBuySaudas = [];
  const goldSellSaudas = [];

  allSaudas.forEach(s => {
    const isBuy = s.saudaType === 'purchase' || s.type === 'purchase' || s.saudaType === 'buy' || s.direction === 'buy' || s.direction === 'jama';
    const isSell = s.saudaType === 'sales' || s.type === 'sales' || s.saudaType === 'sell' || s.direction === 'sell' || s.direction === 'leni';

    const rawQty = parseFloat(s.pendingQty ?? s.pending ?? (parseFloat(s.quantity || 0) - parseFloat(s.delivered || 0))) || 0;
    if (rawQty <= 0.001) return;

    const rate = parseFloat(s.rate) || 0;
    const rawDate = s.saudaDate || s.date || s.createdAt;
    let dateStr = '-';
    if (rawDate) {
      const d = new Date(rawDate);
      if (!isNaN(d.getTime())) {
        dateStr = d.toLocaleDateString('en-GB');
      }
    }

    const isGold = s.isGold === true || s.ratePer === 10 || !!s.goldCategory || (s.metal === 'gold');
    const rawCat = (s.goldCategory || s.saudaCategory || s.category || '').toLowerCase();

    let catStr = 'Kachi Fine';
    if (isGold || rawCat === 'fine' || rawCat.includes('gold')) {
      catStr = rawCat === 'kacha' ? 'Gold Kacha' : 'Gold Fine 99.50';
    } else if (rawCat.includes('chorsa') || rawCat.includes('pakki') || (rawCat.includes('999') && !rawCat.includes('9999'))) {
      catStr = 'Chorsa 999';
    } else if (rawCat.includes('bank') || rawCat.includes('9999')) {
      catStr = 'Bank 9999';
    } else {
      catStr = 'Kachi Fine';
    }

    const item = {
      saudaNo: s.saudaNo,
      date: dateStr,
      qty: rawQty,
      rate,
      ratePer: isGold ? (s.ratePer || 10) : (s.ratePer || 1000),
      category: catStr,
      isGold,
      totalVal: rawQty * rate,
    };

    if (isGold) {
      if (isBuy) goldBuySaudas.push(item);
      else if (isSell) goldSellSaudas.push(item);
    } else {
      if (isBuy) silverBuySaudas.push(item);
      else if (isSell) silverSellSaudas.push(item);
    }
  });

  // Silver Totals
  const calcSilverBuyQty = silverBuySaudas.reduce((acc, s) => acc + s.qty, 0);
  const calcSilverBuyVal = silverBuySaudas.reduce((acc, s) => acc + s.totalVal, 0);
  const silverBuyQty = calcSilverBuyQty > 0 ? calcSilverBuyQty : Number(pendingDelivery.silverSummary?.pQty ?? pendingDelivery.purchaseQty ?? pendingDelivery.pQty ?? 0);
  const silverBuyAvg = calcSilverBuyQty > 0 ? Math.round(calcSilverBuyVal / calcSilverBuyQty) : Number(pendingDelivery.silverSummary?.pAvg ?? pendingDelivery.purchaseAvgRate ?? pendingDelivery.pAvg ?? 0);
  const silverBuyAmt = Math.round((silverBuyQty * silverBuyAvg) / 1000);

  const calcSilverSellQty = silverSellSaudas.reduce((acc, s) => acc + s.qty, 0);
  const calcSilverSellVal = silverSellSaudas.reduce((acc, s) => acc + s.totalVal, 0);
  const silverSellQty = calcSilverSellQty > 0 ? calcSilverSellQty : Number(pendingDelivery.silverSummary?.sQty ?? pendingDelivery.salesQty ?? pendingDelivery.sQty ?? 0);
  const silverSellAvg = calcSilverSellQty > 0 ? Math.round(calcSilverSellVal / calcSilverSellQty) : Number(pendingDelivery.silverSummary?.sAvg ?? pendingDelivery.salesAvgRate ?? pendingDelivery.sAvg ?? 0);
  const silverSellAmt = Math.round((silverSellQty * silverSellAvg) / 1000);

  const silverNetQty = silverBuyQty - silverSellQty;
  const silverAbsNet = Math.abs(silverNetQty);
  const silverNetAvg = silverNetQty > 0 ? silverBuyAvg : (silverNetQty < 0 ? silverSellAvg : 0);
  const silverNetStatus = silverNetQty > 0 ? 'लेनी (Buy)' : (silverNetQty < 0 ? 'देनी (Sell)' : 'बराबर');

  // Gold Totals
  const calcGoldBuyQty = goldBuySaudas.reduce((acc, s) => acc + s.qty, 0);
  const calcGoldBuyVal = goldBuySaudas.reduce((acc, s) => acc + s.totalVal, 0);
  const goldBuyQty = calcGoldBuyQty > 0 ? calcGoldBuyQty : Number(pendingDelivery.goldSummary?.pQty ?? pendingDelivery.goldPurchaseQty ?? 0);
  const goldBuyAvg = calcGoldBuyQty > 0 ? Math.round(calcGoldBuyVal / calcGoldBuyQty) : Number(pendingDelivery.goldSummary?.pAvg ?? pendingDelivery.goldPurchaseAvgRate ?? 0);
  const goldBuyAmt = Math.round((goldBuyQty * goldBuyAvg) / 10);

  const calcGoldSellQty = goldSellSaudas.reduce((acc, s) => acc + s.qty, 0);
  const calcGoldSellVal = goldSellSaudas.reduce((acc, s) => acc + s.totalVal, 0);
  const goldSellQty = calcGoldSellQty > 0 ? calcGoldSellQty : Number(pendingDelivery.goldSummary?.sQty ?? pendingDelivery.goldSalesQty ?? 0);
  const goldSellAvg = calcGoldSellQty > 0 ? Math.round(calcGoldSellVal / calcGoldSellQty) : Number(pendingDelivery.goldSummary?.sAvg ?? pendingDelivery.goldSalesAvgRate ?? 0);
  const goldSellAmt = Math.round((goldSellQty * goldSellAvg) / 10);

  const goldNetQty = goldBuyQty - goldSellQty;
  const goldAbsNet = Math.abs(goldNetQty);
  const goldNetAvg = goldNetQty > 0 ? goldBuyAvg : (goldNetQty < 0 ? goldSellAvg : 0);
  const goldNetStatus = goldNetQty > 0 ? 'लेना है (Buy)' : (goldNetQty < 0 ? 'देना है (Sell)' : 'बराबर');

  const hasSilver = silverBuySaudas.length > 0 || silverSellSaudas.length > 0 || silverBuyQty > 0 || silverSellQty > 0;
  const hasGold = goldBuySaudas.length > 0 || goldSellSaudas.length > 0 || goldBuyQty > 0 || goldSellQty > 0;

  return {
    silverBuySaudas,
    silverSellSaudas,
    silverBuyQty,
    silverBuyAvg,
    silverBuyAmt,
    silverSellQty,
    silverSellAvg,
    silverSellAmt,
    silverNetQty,
    silverAbsNet,
    silverNetAvg,
    silverNetStatus,
    goldBuySaudas,
    goldSellSaudas,
    goldBuyQty,
    goldBuyAvg,
    goldBuyAmt,
    goldSellQty,
    goldSellAvg,
    goldSellAmt,
    goldNetQty,
    goldAbsNet,
    goldNetAvg,
    goldNetStatus,
    hasSilver,
    hasGold
  };
}

/**
 * Format Pending Delivery message
 */
function formatPendingDeliveryWhatsAppMessage({ partyName, pendingDelivery = {} }) {
  const currentDate = new Date().toLocaleDateString('en-GB');

  // Collect all individual saudas (from pendingDelivery.saudas or nested in categories)
  let allSaudas = Array.isArray(pendingDelivery.saudas) ? [...pendingDelivery.saudas] : [];
  if (allSaudas.length === 0 && Array.isArray(pendingDelivery.categories)) {
    pendingDelivery.categories.forEach(cat => {
      if (Array.isArray(cat.saudas) && cat.saudas.length > 0) {
        allSaudas.push(...cat.saudas);
      }
    });
  }

  const {
    silverBuySaudas,
    silverSellSaudas,
    silverBuyQty,
    silverBuyAvg,
    silverBuyAmt,
    silverSellQty,
    silverSellAvg,
    silverSellAmt,
    silverAbsNet,
    silverNetAvg,
    silverNetStatus,
    goldBuySaudas,
    goldSellSaudas,
    goldBuyQty,
    goldBuyAvg,
    goldBuyAmt,
    goldSellQty,
    goldSellAvg,
    goldSellAmt,
    goldAbsNet,
    goldNetAvg,
    goldNetStatus,
    hasSilver,
    hasGold
  } = parsePendingDeliverySaudas(allSaudas, pendingDelivery);

  let message = `📦 *PENDING SAUDA STATEMENT (बाकी सौदे)*\n`;
  message += `• Party: *${partyName || '-'}*\n`;
  message += `• Date: *${currentDate}*\n\n`;

  if (hasSilver) {
    if (hasGold) {
      message += `🥈 *SILVER SAUDAS (चांदी के बाकी सौदे)*\n`;
      message += `━━━━━━━━━━━━━━━━━━━━━\n`;
    }
    // Silver Buy Saudas
    message += `🟢 *BUY SAUDE (खरीद - चांदी लेनी)*\n`;
    message += `─────────────────────\n`;
    if (silverBuySaudas.length > 0) {
      silverBuySaudas.forEach((s, idx) => {
        const noTag = s.saudaNo ? ` (#${s.saudaNo})` : '';
        message += `${idx + 1}. ${s.date}${noTag} | *${s.qty.toFixed(1)}g @ ₹${s.rate.toLocaleString('en-IN')}* | *${s.category}*\n`;
      });
    } else if (silverBuyQty > 0) {
      message += `• कुल खरीद: ${silverBuyQty.toFixed(1)}g @ Avg ₹${silverBuyAvg.toLocaleString('en-IN')}\n`;
    } else {
      message += `_कोई चांदी खरीद सौदा बाकी नहीं_\n`;
    }
    message += `\n`;

    // Silver Sell Saudas
    message += `🔴 *SELL SAUDE (बिक्री - चांदी देनी)*\n`;
    message += `─────────────────────\n`;
    if (silverSellSaudas.length > 0) {
      silverSellSaudas.forEach((s, idx) => {
        const noTag = s.saudaNo ? ` (#${s.saudaNo})` : '';
        message += `${idx + 1}. ${s.date}${noTag} | *${s.qty.toFixed(1)}g @ ₹${s.rate.toLocaleString('en-IN')}* | *${s.category}*\n`;
      });
    } else if (silverSellQty > 0) {
      message += `• कुल बिक्री: ${silverSellQty.toFixed(1)}g @ Avg ₹${silverSellAvg.toLocaleString('en-IN')}\n`;
    } else {
      message += `_कोई चांदी बिक्री सौदा बाकी नहीं_\n`;
    }
    message += `\n`;

    // Silver Summary
    message += `📊 *चांदी कुल हिसाब (Silver Summary):*\n`;
    if (silverBuyQty > 0) {
      message += `🔹 कुल खरीद: ${silverBuyQty.toFixed(1)} g @ Avg भाव: *₹${silverBuyAvg.toLocaleString('en-IN')}* (मूल्य: ₹${silverBuyAmt.toLocaleString('en-IN')})\n`;
    }
    if (silverSellQty > 0) {
      message += `🔸 कुल बिक्री: ${silverSellQty.toFixed(1)} g @ Avg भाव: *₹${silverSellAvg.toLocaleString('en-IN')}* (मूल्य: ₹${silverSellAmt.toLocaleString('en-IN')})\n`;
    }
    message += `⚖️ *नेट चांदी बाकी:* *${silverAbsNet.toFixed(1)} g ${silverNetStatus}*`;
    if (silverNetAvg > 0) {
      message += ` @ Avg भाव: *₹${silverNetAvg.toLocaleString('en-IN')}*`;
    }
    message += `\n\n`;
  }

  if (hasGold) {
    message += `━━━━━━━━━━━━━━━━━━━━━\n`;
    message += `🥇 *GOLD SAUDAS (सोने के बाकी सौदे)*\n`;
    message += `━━━━━━━━━━━━━━━━━━━━━\n`;

    // Gold Buy Saudas
    message += `🟢 *BUY SAUDE (खरीद - सोना लेना)*\n`;
    message += `─────────────────────\n`;
    if (goldBuySaudas.length > 0) {
      goldBuySaudas.forEach((s, idx) => {
        const noTag = s.saudaNo ? ` (#${s.saudaNo})` : '';
        message += `${idx + 1}. ${s.date}${noTag} | *${s.qty.toFixed(2)}g @ ₹${s.rate.toLocaleString('en-IN')}/10g* | *${s.category}*\n`;
      });
    } else if (goldBuyQty > 0) {
      message += `• कुल खरीद: ${goldBuyQty.toFixed(2)}g @ Avg ₹${goldBuyAvg.toLocaleString('en-IN')}/10g\n`;
    } else {
      message += `_कोई सोना खरीद सौदा बाकी नहीं_\n`;
    }
    message += `\n`;

    // Gold Sell Saudas
    message += `🔴 *SELL SAUDE (बिक्री - सोना देना)*\n`;
    message += `─────────────────────\n`;
    if (goldSellSaudas.length > 0) {
      goldSellSaudas.forEach((s, idx) => {
        const noTag = s.saudaNo ? ` (#${s.saudaNo})` : '';
        message += `${idx + 1}. ${s.date}${noTag} | *${s.qty.toFixed(2)}g @ ₹${s.rate.toLocaleString('en-IN')}/10g* | *${s.category}*\n`;
      });
    } else if (goldSellQty > 0) {
      message += `• कुल बिक्री: ${goldSellQty.toFixed(2)}g @ Avg ₹${goldSellAvg.toLocaleString('en-IN')}/10g\n`;
    } else {
      message += `_कोई सोना बिक्री सौदा बाकी नहीं_\n`;
    }
    message += `\n`;

    // Gold Summary
    message += `📊 *सोना कुल हिसाब (Gold Summary):*\n`;
    if (goldBuyQty > 0) {
      message += `🔹 कुल खरीद: ${goldBuyQty.toFixed(2)} g @ Avg भाव: *₹${goldBuyAvg.toLocaleString('en-IN')}/10g* (मूल्य: ₹${goldBuyAmt.toLocaleString('en-IN')})\n`;
    }
    if (goldSellQty > 0) {
      message += `🔸 कुल बिक्री: ${goldSellQty.toFixed(2)} g @ Avg भाव: *₹${goldSellAvg.toLocaleString('en-IN')}/10g* (मूल्य: ₹${goldSellAmt.toLocaleString('en-IN')})\n`;
    }
    message += `⚖️ *नेट सोना बाकी:* *${goldAbsNet.toFixed(2)} g ${goldNetStatus}*`;
    if (goldNetAvg > 0) {
      message += ` @ Avg भाव: *₹${goldNetAvg.toLocaleString('en-IN')}/10g*`;
    }
    message += `\n\n`;
  }

  if (!hasSilver && !hasGold) {
    message += `_कोई बाकी सौदा उपलब्ध नहीं है_\n\n`;
  }

  message += `━━━━━━━━━━━━━━━━━━━━━\n`;
  message += `Kindly review and confirm. 🙏\n*BR BULLION*`;
  return message;
}

/**
 * Helper to generate template parameters for pending delivery
 */
function getPendingDeliveryTemplateParams({ partyName, pendingDelivery = {} }) {
  const currentDate = new Date().toLocaleDateString('en-GB');

  let allSaudas = Array.isArray(pendingDelivery.saudas) ? [...pendingDelivery.saudas] : [];
  if (allSaudas.length === 0 && Array.isArray(pendingDelivery.categories)) {
    pendingDelivery.categories.forEach(cat => {
      if (Array.isArray(cat.saudas) && cat.saudas.length > 0) {
        allSaudas.push(...cat.saudas);
      }
    });
  }

  const {
    silverBuySaudas,
    silverSellSaudas,
    silverBuyQty,
    silverBuyAvg,
    silverSellQty,
    silverSellAvg,
    silverAbsNet,
    silverNetAvg,
    silverNetStatus,
    goldBuySaudas,
    goldSellSaudas,
    goldBuyQty,
    goldBuyAvg,
    goldSellQty,
    goldSellAvg,
    goldAbsNet,
    goldNetAvg,
    goldNetStatus,
    hasSilver,
    hasGold
  } = parsePendingDeliverySaudas(allSaudas, pendingDelivery);

  const buyLinesArr = [];
  if (silverBuySaudas.length > 0) {
    if (hasGold) buyLinesArr.push('🥈 चांदी खरीद (Silver Buy):');
    silverBuySaudas.forEach((s, idx) => {
      buyLinesArr.push(`${idx + 1}. ${s.date}${s.saudaNo ? ` (#${s.saudaNo})` : ''} | ${s.qty.toFixed(1)}g @ ₹${s.rate.toLocaleString('en-IN')} | ${s.category}`);
    });
  }
  if (goldBuySaudas.length > 0) {
    if (silverBuySaudas.length > 0) buyLinesArr.push('');
    if (hasSilver) buyLinesArr.push('🥇 सोना खरीद (Gold Buy):');
    goldBuySaudas.forEach((s, idx) => {
      buyLinesArr.push(`${idx + 1}. ${s.date}${s.saudaNo ? ` (#${s.saudaNo})` : ''} | ${s.qty.toFixed(2)}g @ ₹${s.rate.toLocaleString('en-IN')}/10g | ${s.category}`);
    });
  }
  const buyLines = buyLinesArr.length > 0
    ? buyLinesArr.join('\n')
    : (silverBuyQty > 0 || goldBuyQty > 0
        ? `• कुल खरीद: ${silverBuyQty > 0 ? `चांदी ${silverBuyQty.toFixed(1)}g` : ''}${goldBuyQty > 0 ? ` | सोना ${goldBuyQty.toFixed(2)}g` : ''}`
        : 'कोई खरीद सौदा बाकी नहीं');

  const sellLinesArr = [];
  if (silverSellSaudas.length > 0) {
    if (hasGold) sellLinesArr.push('🥈 चांदी बिक्री (Silver Sell):');
    silverSellSaudas.forEach((s, idx) => {
      sellLinesArr.push(`${idx + 1}. ${s.date}${s.saudaNo ? ` (#${s.saudaNo})` : ''} | ${s.qty.toFixed(1)}g @ ₹${s.rate.toLocaleString('en-IN')} | ${s.category}`);
    });
  }
  if (goldSellSaudas.length > 0) {
    if (silverSellSaudas.length > 0) sellLinesArr.push('');
    if (hasSilver) sellLinesArr.push('🥇 सोना बिक्री (Gold Sell):');
    goldSellSaudas.forEach((s, idx) => {
      sellLinesArr.push(`${idx + 1}. ${s.date}${s.saudaNo ? ` (#${s.saudaNo})` : ''} | ${s.qty.toFixed(2)}g @ ₹${s.rate.toLocaleString('en-IN')}/10g | ${s.category}`);
    });
  }
  const sellLines = sellLinesArr.length > 0
    ? sellLinesArr.join('\n')
    : (silverSellQty > 0 || goldSellQty > 0
        ? `• कुल बिक्री: ${silverSellQty > 0 ? `चांदी ${silverSellQty.toFixed(1)}g` : ''}${goldSellQty > 0 ? ` | सोना ${goldSellQty.toFixed(2)}g` : ''}`
        : 'कोई बिक्री सौदा बाकी नहीं');

  const buySumArr = [];
  if (silverBuyQty > 0) buySumArr.push(`चांदी: ${silverBuyQty.toFixed(1)} g @ Avg ₹${silverBuyAvg.toLocaleString('en-IN')}`);
  if (goldBuyQty > 0) buySumArr.push(`सोना: ${goldBuyQty.toFixed(2)} g @ Avg ₹${goldBuyAvg.toLocaleString('en-IN')}/10g`);
  const buySummaryStr = buySumArr.length > 0 ? buySumArr.join(' | ') : 'NIL';

  const sellSumArr = [];
  if (silverSellQty > 0) sellSumArr.push(`चांदी: ${silverSellQty.toFixed(1)} g @ Avg ₹${silverSellAvg.toLocaleString('en-IN')}`);
  if (goldSellQty > 0) sellSumArr.push(`सोना: ${goldSellQty.toFixed(2)} g @ Avg ₹${goldSellAvg.toLocaleString('en-IN')}/10g`);
  const sellSummaryStr = sellSumArr.length > 0 ? sellSumArr.join(' | ') : 'NIL';

  const netSumArr = [];
  if (hasSilver) {
    netSumArr.push(`चांदी: ${silverAbsNet.toFixed(1)} g ${silverNetStatus}${silverNetAvg > 0 ? ` @ Avg ₹${silverNetAvg.toLocaleString('en-IN')}` : ''}`);
  }
  if (hasGold) {
    netSumArr.push(`सोना: ${goldAbsNet.toFixed(2)} g ${goldNetStatus}${goldNetAvg > 0 ? ` @ Avg ₹${goldNetAvg.toLocaleString('en-IN')}/10g` : ''}`);
  }
  const netSummaryStr = netSumArr.length > 0 ? netSumArr.join(' | ') : '0.00 g (बराबर)';

  return {
    partyName: partyName || '-',
    date: currentDate,
    buyLines,
    sellLines,
    buySummaryStr,
    sellSummaryStr,
    netSummaryStr
  };
}

/**
 * Send Pending Delivery statement message to Party via WhatsApp
 */
async function sendPendingDeliveryMessage({ party, pendingDelivery, phone }) {
  const partyName = party.partyName || '-';
  const targetPhone = phone || party.contactNo;
  if (!targetPhone) {
    throw new Error('Party phone number is required');
  }

  const templateName = process.env.WHATSAPP_PENDING_SAUDA_TEMPLATE_NAME || process.env.WHATSAPP_PENDING_DELIVERY_TEMPLATE_NAME || 'pending_sauda_statement';
  const langCode = process.env.WHATSAPP_PENDING_SAUDA_TEMPLATE_LANG || 'hi';

  if (templateName) {
    const params = getPendingDeliveryTemplateParams({ partyName, pendingDelivery });
    try {
      const templatePayload = {
        type: 'template',
        template: {
          name: templateName,
          language: { code: langCode },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: params.partyName },
                { type: 'text', text: params.date },
                { type: 'text', text: params.buyLines },
                { type: 'text', text: params.sellLines },
                { type: 'text', text: params.buySummaryStr },
                { type: 'text', text: params.sellSummaryStr },
                { type: 'text', text: params.netSummaryStr }
              ]
            }
          ]
        }
      };
      return await sendWhatsAppRequest(targetPhone, templatePayload);
    } catch (templateError) {
      console.warn(`[WhatsApp Service] Template '${templateName}' send failed with '${langCode}' (${templateError.message}).`);
      const alternateLang = langCode === 'hi' ? 'en' : 'hi';
      try {
        console.log(`[WhatsApp Service] Retrying template '${templateName}' with alternate language '${alternateLang}'...`);
        const retryPayload = {
          type: 'template',
          template: {
            name: templateName,
            language: { code: alternateLang },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: params.partyName },
                  { type: 'text', text: params.date },
                  { type: 'text', text: params.buyLines },
                  { type: 'text', text: params.sellLines },
                  { type: 'text', text: params.buySummaryStr },
                  { type: 'text', text: params.sellSummaryStr },
                  { type: 'text', text: params.netSummaryStr }
                ]
              }
            ]
          }
        };
        return await sendWhatsAppRequest(targetPhone, retryPayload);
      } catch (altErr) {
        console.warn(`[WhatsApp Service] Retry with '${alternateLang}' also failed (${altErr.message}). Falling back to text message...`);
      }
    }
  }

  const message = formatPendingDeliveryWhatsAppMessage({ partyName, pendingDelivery });
  const textPayload = {
    type: 'text',
    text: { preview_url: false, body: message }
  };
  return sendWhatsAppRequest(targetPhone, textPayload);
}

module.exports = {
  sendWhatsAppRequest,
  sendSaudaCreatedMessage,
  formatInvoiceWhatsAppMessage,
  sendInvoiceCreatedMessage,
  formatPaymentWhatsAppMessage,
  sendPaymentWhatsAppMessage,
  sendPaymentReminderMessage,
  sendPartyLedgerPdfMessage,
  sendChorsaInvoiceMessage,
  sendGoldInvoiceMessage,
  formatPendingDeliveryWhatsAppMessage,
  sendPendingDeliveryMessage
};
