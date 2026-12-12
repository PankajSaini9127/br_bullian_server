require('dotenv').config();
const {
  sendWhatsAppRequest,
  sendSaudaCreatedMessage,
  sendInvoiceCreatedMessage,
  formatInvoiceWhatsAppMessage
} = require('./src/utils/whatsapp.service');

async function checkTokenValidity() {
  const apiUrl = process.env.WHATSAPP_API_URL || 'https://graph.facebook.com/v20.0';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const token = process.env.WHATSAPP_ACCESS_TOKEN;

  console.log('\n========================================');
  console.log('🔍 Checking WhatsApp Developer API Status');
  console.log('========================================');
  console.log('Phone Number ID:', phoneNumberId || '❌ NOT SET');
  console.log('Access Token:   ', token ? `${token.slice(0, 15)}...${token.slice(-10)}` : '❌ NOT SET');
  console.log('Sauda Template:    ', process.env.WHATSAPP_TEMPLATE_NAME || 'None');
  console.log('Invoice Template:  ', process.env.WHATSAPP_INVOICE_TEMPLATE_NAME || 'None');
  console.log('Payment Template:  ', process.env.WHATSAPP_PAYMENT_TEMPLATE_NAME || 'None');
  console.log('Template Lang:     ', process.env.WHATSAPP_TEMPLATE_LANG || 'en');

  if (!phoneNumberId || !token) {
    console.error('\n❌ Error: WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN is missing in .env');
    return false;
  }

  try {
    const res = await fetch(`${apiUrl}/${phoneNumberId}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const data = await res.json();

    if (data.error) {
      console.error('\n❌ Meta API Token Error:');
      console.error('Message: ', data.error.message);
      console.error('Code:    ', data.error.code);
      console.error('Subcode: ', data.error.error_subcode);
      if (data.error.code === 190) {
        console.error('\n⚠️  YOUR ACCESS TOKEN HAS EXPIRED!');
        console.error('👉 Please go to https://developers.facebook.com -> Your App -> WhatsApp -> API Setup');
        console.error('👉 Copy the new "Temporary access token" or create a "Permanent System User Token"');
        console.error('👉 Update WHATSAPP_ACCESS_TOKEN in .env\n');
      }
      return false;
    }

    console.log('\n✅ Meta API Token is VALID!');
    console.log('Display Phone: ', data.display_phone_number || 'N/A');
    console.log('Verified Name: ', data.verified_name || 'N/A');
    console.log('Quality:       ', data.quality_rating || 'N/A');
    return true;
  } catch (err) {
    console.error('\n❌ Network or Connection Error:', err.message);
    return false;
  }
}

async function run() {
  const contactNo = process.argv[2];
  const type = process.argv[3] || 'hello_world'; // hello_world | text | invoice | sauda

  const isValid = await checkTokenValidity();

  if (!contactNo) {
    console.log('\nUsage:');
    console.log('  node test_whatsapp.js <PHONE_NUMBER> [hello_world|text|invoice|sauda|payment_in|payment_out]');
    console.log('\nExamples:');
    console.log('  node test_whatsapp.js 919876543210 invoice       (tests kachi_invoice_with_pdf template)');
    console.log('  node test_whatsapp.js 919876543210 payment_in    (tests payment_receipt template)');
    console.log('  node test_whatsapp.js 919876543210 sauda         (tests sauda_confirmation template)');
    return;
  }

  if (!isValid) {
    console.log('\n⚠️ Cannot send message because token is invalid/expired.');
    return;
  }

  console.log(`\n📤 Sending '${type}' message to ${contactNo}...`);

  try {
    let result = null;

    if (type === 'hello_world') {
      // Default Meta pre-approved test template
      const payload = {
        type: 'template',
        template: {
          name: 'hello_world',
          language: { code: 'en_US' }
        }
      };
      result = await sendWhatsAppRequest(contactNo, payload);
    } else if (type === 'text') {
      const payload = {
        type: 'text',
        text: {
          preview_url: false,
          body: 'Hello! This is a test message from BR Bullian WhatsApp Developer API.'
        }
      };
      result = await sendWhatsAppRequest(contactNo, payload);
    } else if (type === 'invoice') {
      const dummyParty = { partyName: 'Demo Customer', contactNo };
      const dummyInvoice = {
        invoiceNo: 'INV-TEST-001',
        invoiceDate: new Date(),
        totalGrossWeight: 150.5,
        totalFine: 149.85,
        items: [
          { paggaNo: '101', weight: 100.5, touch: 99.5, fine: 100.0 },
          { paggaNo: '102', weight: 50.0, touch: 99.7, fine: 49.85 }
        ]
      };
      result = await sendInvoiceCreatedMessage(dummyParty, dummyInvoice, dummyInvoice.items, 'purchase');
    } else if (type === 'sauda') {
      const dummyParty = { partyName: 'Demo Customer', contactNo };
      const dummySauda = {
        saudaNo: 'SAUDA-TEST-001',
        quantity: 100,
        rate: 72000,
        saudaType: 'sales',
        saudaCategory: 'kachi',
        saudaDate: new Date()
      };
      result = await sendSaudaCreatedMessage(dummyParty, dummySauda);
    } else if (type === 'payment_in' || type === 'payment_out') {
      const { sendPaymentWhatsAppMessage } = require('./src/utils/whatsapp.service');
      const dummyParty = { partyName: 'Demo Customer', contactNo };
      const dummyPayment = {
        paymentNo: type === 'payment_in' ? 'REC-TEST-001' : 'VOU-TEST-001',
        paymentType: type === 'payment_in' ? 'incoming' : 'outgoing',
        paymentMode: 'bank_transfer',
        amount: 150000,
        paymentDate: new Date(),
        remark: 'Test payment received against invoice'
      };
      result = await sendPaymentWhatsAppMessage(dummyParty, dummyPayment);
    }

    console.log('\n🎉 SUCCESS! Result:', JSON.stringify(result, null, 2));
  } catch (error) {
    console.error('\n❌ Send Failed:', error.message);
  }
}

run();
