const GoldSauda = require('../models/GoldSauda.model');
const GoldInvoice = require('../models/GoldInvoice.model');
const GoldPalta = require('../models/GoldPalta.model');

const roundTo2Decimals = (num) => {
  return Math.round((Number(num) || 0) * 100) / 100;
};

const generateGoldSaudaNo = async () => {
  try {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    
    const last = await GoldSauda.findOne({
      saudaNo: new RegExp(`^GSAUDA-${year}-${month}-${day}`)
    }).sort({ saudaNo: -1 });

    let sequence = 1;
    if (last && last.saudaNo) {
      const parts = last.saudaNo.split('-');
      const lastSeq = parseInt(parts[parts.length - 1]);
      if (!isNaN(lastSeq)) sequence = lastSeq + 1;
    }

    return `GSAUDA-${year}-${month}-${day}-${String(sequence).padStart(4, '0')}`;
  } catch (error) {
    console.error('Error generating gold sauda number:', error);
    return `GSAUDA-${Date.now()}`;
  }
};

const generateGoldInvoiceNo = async (type = 'purchase') => {
  try {
    const prefix = type === 'purchase' ? 'GPUR' : 'GSALE';
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    
    const last = await GoldInvoice.findOne({
      invoiceNo: new RegExp(`^${prefix}-${year}-${month}-${day}`)
    }).sort({ invoiceNo: -1 });

    let sequence = 1;
    if (last && last.invoiceNo) {
      const parts = last.invoiceNo.split('-');
      const lastSeq = parseInt(parts[parts.length - 1]);
      if (!isNaN(lastSeq)) sequence = lastSeq + 1;
    }

    return `${prefix}-${year}-${month}-${day}-${String(sequence).padStart(4, '0')}`;
  } catch (error) {
    console.error('Error generating gold invoice number:', error);
    return `${type === 'purchase' ? 'GPUR' : 'GSALE'}-${Date.now()}`;
  }
};

const generateGoldPaltaNo = async () => {
  try {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    
    const last = await GoldPalta.findOne({
      paltaNo: new RegExp(`^GPALTA-${year}-${month}-${day}`)
    }).sort({ paltaNo: -1 });

    let sequence = 1;
    if (last && last.paltaNo) {
      const parts = last.paltaNo.split('-');
      const lastSeq = parseInt(parts[parts.length - 1]);
      if (!isNaN(lastSeq)) sequence = lastSeq + 1;
    }

    return `GPALTA-${year}-${month}-${day}-${String(sequence).padStart(4, '0')}`;
  } catch (error) {
    console.error('Error generating gold palta number:', error);
    return `GPALTA-${Date.now()}`;
  }
};

module.exports = {
  roundTo2Decimals,
  generateGoldSaudaNo,
  generateGoldInvoiceNo,
  generateGoldPaltaNo
};
