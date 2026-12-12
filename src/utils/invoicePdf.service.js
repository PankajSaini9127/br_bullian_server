const PDFDocument = require('pdfkit');

const MM_TO_PT = 72 / 25.4; // 1 mm in PDF points (approx 2.83465 pt)

function mm(val) {
  return val * MM_TO_PT;
}

/**
 * Generates an 80mm thermal slip invoice PDF matching the frontend print layout exactly.
 * @param {object} params
 * @param {object} params.party - Party details
 * @param {object} params.invoice - Invoice details
 * @param {Array} params.items - List of paggas / items
 * @param {string} params.invoiceType - 'purchase' | 'sale' | 'purchase-return' | 'sale-return'
 * @param {string} params.saudaCutText - Sauda cut info
 * @param {string} params.bhavcutText - Bhav cut info
 * @returns {Promise<Buffer>}
 */
function generateInvoicePdfBuffer({ party = {}, invoice = {}, items = [], invoiceType = 'purchase', saudaCutText = '', bhavcutText = '' }) {
  return new Promise((resolve, reject) => {
    try {
      const validItems = (items || []).filter(item => item && (item.paggaNo || item.weight || item.touch || item.fine));
      const itemCount = validItems.length;
      
      const itemHeight = itemCount * 6;
      const headerHeight = 44;
      const settlementHeight = (saudaCutText && saudaCutText !== 'None' ? 6 : 0) + (bhavcutText && bhavcutText !== 'None' ? 6 : 0);
      const footerHeight = 35 + settlementHeight;
      const requiredHeightMm = Math.max(headerHeight + itemHeight + footerHeight + 15, 60);

      const doc = new PDFDocument({
        size: [mm(80), mm(requiredHeightMm)],
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
        info: {
          Title: `Invoice ${invoice.invoiceNo || invoice.salesInvoiceNo || ''}`,
          Author: 'BR JEWELLERS'
        }
      });

      const buffers = [];
      doc.on('data', chunk => buffers.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(buffers)));
      doc.on('error', err => reject(err));

      const isSale = invoiceType === 'sale' || invoiceType === 'sale-return';
      const partyName = party.partyName || invoice.partyName || '-';
      const invNo = invoice.invoiceNo || invoice.salesInvoiceNo || (isSale ? 'SINV-' + String(invoice._id || '').slice(-4) : 'INV-' + String(invoice._id || '').slice(-4));
      const invDate = invoice.invoiceDate 
        ? new Date(invoice.invoiceDate).toLocaleDateString('en-GB') 
        : new Date().toLocaleDateString('en-GB');

      // ── Header (Matches Frontend exactly) ──
      doc.fontSize(12).font('Helvetica-Bold').fillColor('#000000');
      doc.text('BR JEWELLERS', 0, mm(8), { width: mm(80), align: 'center' });

      doc.fontSize(8).font(isSale ? 'Helvetica-Bold' : 'Helvetica');
      doc.text(isSale ? 'Outgoing Sales Invoice' : 'Incoming Invoice', 0, mm(14), { width: mm(80), align: 'center' });

      // Line 1
      doc.lineWidth(0.5).strokeColor('#000000')
        .moveTo(mm(5), mm(18)).lineTo(mm(75), mm(18)).stroke();

      // ── Party & Invoice Details ──
      doc.fontSize(8).font('Helvetica-Bold');
      doc.text(`Party: ${partyName}`, mm(5), mm(21), { width: mm(70) });
      doc.text(`Date: ${invDate}`, mm(5), mm(27));
      doc.text(`Invoice No: ${invNo}`, mm(5), mm(33));

      // Line 2
      doc.lineWidth(0.5).strokeColor('#000000')
        .moveTo(mm(5), mm(39)).lineTo(mm(75), mm(39)).stroke();

      // ── Table Header (Sr, Pagga, Wt(g), Touch, Fine(g)) ──
      doc.fontSize(7).font('Helvetica-Bold');
      doc.text('Sr', mm(5), mm(42));
      doc.text('Pagga', mm(14), mm(42));
      doc.text('Wt(g)', mm(37), mm(42));
      doc.text('Touch', mm(50), mm(42));
      doc.text('Fine(g)', mm(63), mm(42));

      // Line 3
      doc.lineWidth(0.5).strokeColor('#000000')
        .moveTo(mm(5), mm(46)).lineTo(mm(75), mm(46)).stroke();

      // ── Table Rows ──
      doc.fontSize(7).font('Helvetica');
      let yPosition = 49;
      let totalGrossWeightNum = 0;
      let totalFineNum = 0;

      validItems.forEach((item, index) => {
        const weight = parseFloat(item.weight) || 0;
        const touch = parseFloat(item.touch) || 0;
        const fine = item.fine != null ? parseFloat(item.fine) : (weight * touch / 100);
        totalGrossWeightNum += weight;
        totalFineNum += fine;

        doc.text(String(index + 1), mm(5), mm(yPosition));
        doc.text(String(item.paggaNo || '-'), mm(14), mm(yPosition));
        doc.text(weight.toFixed(2), mm(37), mm(yPosition));
        doc.text(touch.toFixed(2), mm(50), mm(yPosition));
        doc.text(fine.toFixed(2), mm(63), mm(yPosition));

        yPosition += 6;
      });

      if (totalGrossWeightNum === 0 && invoice.totalGrossWeight) totalGrossWeightNum = parseFloat(invoice.totalGrossWeight) || 0;
      if (totalFineNum === 0 && invoice.totalFine) totalFineNum = parseFloat(invoice.totalFine) || 0;

      // Line after items
      doc.lineWidth(0.5).strokeColor('#000000')
        .moveTo(mm(5), mm(yPosition)).lineTo(mm(75), mm(yPosition)).stroke();
      yPosition += 4;

      // ── Totals Section ──
      doc.fontSize(8).font('Helvetica-Bold');
      doc.text(`Total Items: ${itemCount}`, mm(5), mm(yPosition));
      yPosition += 5;
      doc.text(`Gross Wt: ${totalGrossWeightNum.toFixed(2)}g`, mm(5), mm(yPosition));
      yPosition += 5;
      doc.text(`Total Fine: ${totalFineNum.toFixed(2)}g`, mm(5), mm(yPosition));
      yPosition += 6;

      if (saudaCutText && saudaCutText !== 'None') {
        doc.fontSize(7).font('Helvetica-Bold').text(`Sauda Cut: ${saudaCutText}`, mm(5), mm(yPosition), { width: mm(70) });
        yPosition += 6;
      }
      if (bhavcutText && bhavcutText !== 'None') {
        doc.fontSize(7).font('Helvetica-Bold').text(`Bhav Cut: ${bhavcutText}`, mm(5), mm(yPosition), { width: mm(70) });
        yPosition += 6;
      }

      // Line before footer
      doc.lineWidth(0.5).strokeColor('#000000')
        .moveTo(mm(5), mm(yPosition + 1)).lineTo(mm(75), mm(yPosition + 1)).stroke();

      // ── Footer ──
      doc.fontSize(6).font('Helvetica');
      doc.text('Thank you for your business!', 0, mm(yPosition + 4), { width: mm(80), align: 'center' });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = {
  generateInvoicePdfBuffer
};
