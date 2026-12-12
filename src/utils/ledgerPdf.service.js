const PDFDocument = require('pdfkit');

/**
 * Generates an A4 PDF buffer for Party Ledger Statement
 * Exactly matching the layout, columns, and design of printPartyLedger()
 * 
 * Columns: Date | Type | Particulars | Fine (g) | Debit (Rs) | Credit (Rs) | Balance (Rs)
 * 
 * Includes:
 * - Clean header: Party Name centered, Date Range sub-header, bottom line
 * - Opening balance row
 * - Group separator lines between different entry types / invoices
 * - Sub-rows for crosscut details and sauda cuts
 * - Closing balance row with (dena hai) / (lena hai)
 * - Pending Saudas table (if any)
 * - Printed timestamp
 * - Running page numbering
 */
function generateLedgerPdfBuffer({ party = {}, entries = [], summary = {}, fineSummary = {}, pendingSaudas = [], startDate = null, endDate = null }) {
  return new Promise((resolve, reject) => {
    try {
      // Standard A4: 595.28 x 841.89 points
      // Margins matching print layout: 15pt (~5mm) left/right, 30pt top/bottom
      const marginLeft = 20;
      const marginRight = 20;
      const pageWidth = 595.28;
      const pageHeight = 841.89;
      const contentWidth = pageWidth - marginLeft - marginRight; // 555.28 pt

      const doc = new PDFDocument({
        size: 'A4',
        margins: { top: 25, bottom: 25, left: marginLeft, right: marginRight },
        bufferPages: true,
        info: {
          Title: `Party Ledger - ${party.partyName || '-'}`,
          Author: 'BR BULLION'
        }
      });

      const buffers = [];
      doc.on('data', chunk => buffers.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(buffers)));
      doc.on('error', err => reject(err));

      const formatDate = (d) => {
        if (!d) return '-';
        const dateObj = new Date(d);
        if (isNaN(dateObj.getTime())) return '-';
        return dateObj.toLocaleDateString('en-GB');
      };

      const getDebitAmount = (entry) => {
        if (entry.type === 'payment') {
          return entry.paymentType === 'incoming' ? Math.trunc(entry.amount || 0) : 0;
        }
        if (entry.type === 'Purchase') {
          if (entry.amount) return Math.trunc(entry.amount);
          return entry.saudaCuts?.reduce((s, c) => s + Math.trunc(c.cutFine * c.rate / 1000), 0) || 0;
        }
        if (entry.type === 'crosscut') {
          return entry.creditDebitType === 'debit' ? Math.abs(Math.trunc(entry.totalProfitLoss || entry.totalAmount || 0)) : 0;
        }
        if (entry.type === 'sales-return') {
          return entry.saudaCuts?.reduce((s, c) => s + Math.trunc(c.cutFine * c.rate / 1000), 0) || 0;
        }
        if (entry.type === 'Gold Purchase') {
          return Math.trunc(entry.totalAmount || entry.amount || (entry.saudaCuts?.reduce((s, c) => s + Math.trunc((c.cutFine * c.rate) / (c.ratePer || 10)), 0) || 0));
        }
        if (entry.type === 'Gold Sales Return') {
          return Math.trunc(entry.totalAmount || entry.amount || (entry.saudaCuts?.reduce((s, c) => s + Math.trunc((c.cutFine * c.rate) / (c.ratePer || 10)), 0) || 0));
        }
        if (entry.type === 'debit-note') {
          return Math.trunc(entry.amount || 0);
        }
        return 0;
      };

      const getCreditAmount = (entry) => {
        if (entry.type === 'payment') {
          return entry.paymentType === 'outgoing' ? Math.trunc(entry.amount || 0) : 0;
        }
        if (entry.type === 'sales') {
          return entry.saudaCuts?.reduce((s, c) => s + Math.trunc(c.cutFine * c.rate / 1000), 0) || 0;
        }
        if (entry.type === 'Gold Sales') {
          return Math.trunc(entry.totalAmount || entry.amount || (entry.saudaCuts?.reduce((s, c) => s + Math.trunc((c.cutFine * c.rate) / (c.ratePer || 10)), 0) || 0));
        }
        if (entry.type === 'crosscut') {
          return entry.creditDebitType === 'credit' ? Math.abs(Math.trunc(entry.totalProfitLoss || entry.totalAmount || 0)) : 0;
        }
        if (entry.type === 'sales-return' || entry.type === 'Gold Sales Return') {
          return 0;
        }
        if (entry.type === 'Purchase Return') {
          if (entry.amount) return Math.trunc(entry.amount);
          return entry.saudaCuts?.reduce((s, c) => s + Math.trunc(c.cutFine * c.rate / 1000), 0) || 0;
        }
        if (entry.type === 'Gold Purchase Return') {
          return Math.trunc(entry.totalAmount || entry.amount || (entry.saudaCuts?.reduce((s, c) => s + Math.trunc((c.cutFine * c.rate) / (c.ratePer || 10)), 0) || 0));
        }
        if (entry.type === 'credit-note') {
          return Math.trunc(entry.amount || 0);
        }
        return 0;
      };

      const getTypeLabel = (entry) => {
        if (entry.type === 'payment') {
          return entry.paymentType === 'incoming' ? 'Payment' : 'Payment Outgoing';
        } else if (entry.type === 'Purchase') {
          return 'Purchase';
        } else if (entry.type === 'Purchase Return') {
          return 'Purchase Return';
        } else if (entry.type === 'Gold Purchase') {
          return 'Gold Purchase';
        } else if (entry.type === 'Gold Purchase Return') {
          return 'Gold Pur Return';
        } else if (entry.type === 'sales') {
          return 'Sales Invoice';
        } else if (entry.type === 'sales-return') {
          return 'Sales Return';
        } else if (entry.type === 'Gold Sales') {
          return 'Gold Sales';
        } else if (entry.type === 'Gold Sales Return') {
          return 'Gold Sale Ret';
        } else if (entry.type === 'crosscut') {
          return 'Cross Cut';
        } else if (entry.type === 'credit-note') {
          return 'Credit Note';
        } else if (entry.type === 'debit-note') {
          return 'Debit Note';
        }
        return '-';
      };

      // 7 Columns matching print layout:
      // Date (48), Type (72), Particulars (175), Fine(g) (55), Debit (68), Credit (68), Balance (69) = 555 pt
      const cols = {
        date: { x: marginLeft, w: 48, align: 'center' },
        type: { x: marginLeft + 48, w: 72, align: 'left' },
        particulars: { x: marginLeft + 48 + 72, w: 175, align: 'left' },
        fine: { x: marginLeft + 48 + 72 + 175, w: 55, align: 'right' },
        debit: { x: marginLeft + 48 + 72 + 175 + 55, w: 68, align: 'right' },
        credit: { x: marginLeft + 48 + 72 + 175 + 55 + 68, w: 68, align: 'right' },
        balance: { x: marginLeft + 48 + 72 + 175 + 55 + 68 + 68, w: 69, align: 'right' },
      };

      // Function to render table header on a page
      const renderTableHeader = (yPos) => {
        doc.rect(marginLeft, yPos, contentWidth, 14).strokeColor('#ccc').lineWidth(0.5).stroke();
        doc.fontSize(8).font('Helvetica').fillColor('#000');
        doc.text('Date', cols.date.x + 2, yPos + 3, { width: cols.date.w - 4, align: 'center' });
        doc.text('Type', cols.type.x + 2, yPos + 3, { width: cols.type.w - 4 });
        doc.text('Particulars', cols.particulars.x + 2, yPos + 3, { width: cols.particulars.w - 4 });
        doc.text('Fine (g)', cols.fine.x, yPos + 3, { width: cols.fine.w - 3, align: 'right' });
        doc.text('Debit (Rs)', cols.debit.x, yPos + 3, { width: cols.debit.w - 3, align: 'right' });
        doc.text('Credit (Rs)', cols.credit.x, yPos + 3, { width: cols.credit.w - 3, align: 'right' });
        doc.text('Balance (Rs)', cols.balance.x, yPos + 3, { width: cols.balance.w - 3, align: 'right' });

        // Draw dotted cell separators in header
        let curBorderX = marginLeft;
        [cols.date.w, cols.type.w, cols.particulars.w, cols.fine.w, cols.debit.w, cols.credit.w].forEach(w => {
          curBorderX += w;
          doc.moveTo(curBorderX, yPos).lineTo(curBorderX, yPos + 14).strokeColor('#ccc').lineWidth(0.5).stroke();
        });

        return yPos + 14;
      };

      // Header Section (matches print .ledger-header)
      let curY = 22;
      doc.fontSize(12).font('Helvetica-Bold').fillColor('#000')
        .text(party.partyName || '-', marginLeft, curY, { align: 'center', width: contentWidth });
      curY += 15;

      const subText = (startDate && endDate)
        ? `${formatDate(startDate)} to ${formatDate(endDate)}`
        : 'Ledger Statement';
      doc.fontSize(8.5).font('Helvetica').fillColor('#333')
        .text(subText, marginLeft, curY, { align: 'center', width: contentWidth });
      curY += 13;

      // Bottom border line for header
      doc.moveTo(marginLeft, curY).lineTo(marginLeft + contentWidth, curY).strokeColor('#000').lineWidth(1).stroke();
      curY += 6;

      // Render table header
      curY = renderTableHeader(curY);

      // Opening Balance calculations
      const rawOpening = Math.abs(Math.trunc(party?.openingBalance || 0));
      const isDena = party?.openingBalanceType === 'dena';
      const openingDebit = (rawOpening > 0 && isDena) ? rawOpening : 0;
      const openingCredit = (rawOpening > 0 && !isDena) ? rawOpening : 0;
      let runningBal = openingDebit - openingCredit;
      let totalDebit = 0;
      let totalCredit = 0;

      // Draw Opening Balance Row (background #f5f5f5, top border solid)
      doc.rect(marginLeft, curY, contentWidth, 14).fill('#f5f5f5');
      doc.rect(marginLeft, curY, contentWidth, 14).strokeColor('#ccc').lineWidth(0.5).stroke();
      doc.moveTo(marginLeft, curY).lineTo(marginLeft + contentWidth, curY).strokeColor('#333').lineWidth(1.5).stroke();

      doc.fontSize(8).font('Helvetica-Bold').fillColor('#000');
      doc.text('-', cols.date.x, curY + 3, { width: cols.date.w, align: 'center' });
      doc.text('-', cols.type.x + 2, curY + 3, { width: cols.type.w - 4 });
      doc.text(`Opening Balance ${rawOpening > 0 ? (isDena ? '(Dena)' : '(Lena)') : ''}`, cols.particulars.x + 2, curY + 3, { width: cols.particulars.w - 4 });
      doc.text('-', cols.fine.x, curY + 3, { width: cols.fine.w - 3, align: 'right' });
      doc.text(openingDebit ? String(openingDebit) : '', cols.debit.x, curY + 3, { width: cols.debit.w - 3, align: 'right' });
      doc.text(openingCredit ? String(openingCredit) : '', cols.credit.x, curY + 3, { width: cols.credit.w - 3, align: 'right' });
      doc.text(String(runningBal), cols.balance.x, curY + 3, { width: cols.balance.w - 3, align: 'right' });

      // Column vertical lines for opening row
      let curBorderX = marginLeft;
      [cols.date.w, cols.type.w, cols.particulars.w, cols.fine.w, cols.debit.w, cols.credit.w].forEach(w => {
        curBorderX += w;
        doc.moveTo(curBorderX, curY).lineTo(curBorderX, curY + 14).strokeColor('#ccc').lineWidth(0.5).stroke();
      });

      curY += 14;

      const checkPageBreak = (neededHeight = 20) => {
        if (curY + neededHeight > pageHeight - 35) {
          doc.addPage();
          curY = 25;
          // Sub header on top of subsequent pages
          doc.fontSize(8).font('Helvetica').fillColor('#666')
            .text(`${party.partyName || '-'} (Continued)`, marginLeft, curY, { align: 'center', width: contentWidth });
          curY += 12;
          curY = renderTableHeader(curY);
        }
      };

      // Process and render entries
      let previousType = null;
      let previousInvoiceNo = null;

      (entries || []).forEach((entry, rowIdx) => {
        const date = formatDate(entry.date);
        const debit = getDebitAmount(entry);
        const credit = getCreditAmount(entry);
        totalDebit += debit;
        totalCredit += credit;
        runningBal = Math.trunc((openingDebit + totalDebit) - (openingCredit + totalCredit));

        // Group separator lines when type changes or between different invoices
        const currentType = entry.type;
        let needSeparator = false;
        if (previousType !== null && previousType !== currentType) {
          needSeparator = true;
        } else if (previousType === 'Purchase' && currentType === 'Purchase' && previousInvoiceNo !== null && previousInvoiceNo !== entry.invoiceNo) {
          needSeparator = true;
        }

        if (needSeparator) {
          checkPageBreak(12);
          doc.moveTo(marginLeft, curY + 2).lineTo(marginLeft + contentWidth, curY + 2).strokeColor('#000').lineWidth(1.2).stroke();
          curY += 5;
        }

        previousType = currentType;
        previousInvoiceNo = entry.invoiceNo;

        let particulars = '';
        let fineStr = '-';

        if (entry.type === 'payment') {
          particulars = (entry.paymentType === 'incoming' ? 'Payment In' : 'Payment Out') +
            (entry.paymentNo ? ' - ' + entry.paymentNo : '') + (entry.remark ? ' (' + entry.remark + ')' : '');
          fineStr = '-';
        } else if (entry.type === 'Purchase') {
          particulars = 'Purchase' + (entry.invoiceNo ? ' - ' + entry.invoiceNo : '');
          fineStr = entry.totalFine ? Math.trunc(entry.totalFine) + ' g' : '-';
        } else if (entry.type === 'Purchase Return') {
          particulars = 'Purchase Return' + (entry.invoiceNo ? ' - ' + entry.invoiceNo : '');
          fineStr = entry.totalFine ? Math.trunc(entry.totalFine) + ' g' : '-';
        } else if (entry.type === 'Gold Purchase') {
          particulars = 'Gold Purchase' + (entry.invoiceNo ? ' - ' + entry.invoiceNo : '') + (entry.goldType ? ` [${entry.goldType}]` : '');
          fineStr = entry.totalFine ? Number(entry.totalFine).toFixed(2) + ' g' : '-';
        } else if (entry.type === 'Gold Purchase Return') {
          particulars = 'Gold Pur Return' + (entry.invoiceNo ? ' - ' + entry.invoiceNo : '');
          fineStr = entry.totalFine ? Number(entry.totalFine).toFixed(2) + ' g' : '-';
        } else if (entry.type === 'sales') {
          particulars = 'Sales' + (entry.invoiceNo ? ' - ' + entry.invoiceNo : '');
          fineStr = entry.totalFine ? Math.trunc(entry.totalFine) + ' g' : '-';
        } else if (entry.type === 'sales-return') {
          particulars = 'Sales Return' + (entry.invoiceNo ? ' - ' + entry.invoiceNo : '');
          fineStr = entry.totalFine ? Math.trunc(entry.totalFine) + ' g' : '-';
        } else if (entry.type === 'Gold Sales') {
          particulars = 'Gold Sales' + (entry.invoiceNo ? ' - ' + entry.invoiceNo : '') + (entry.goldType ? ` [${entry.goldType}]` : '');
          fineStr = entry.totalFine ? Number(entry.totalFine).toFixed(2) + ' g' : '-';
        } else if (entry.type === 'Gold Sales Return') {
          particulars = 'Gold Sale Ret' + (entry.invoiceNo ? ' - ' + entry.invoiceNo : '');
          fineStr = entry.totalFine ? Number(entry.totalFine).toFixed(2) + ' g' : '-';
        } else if (entry.type === 'crosscut') {
          particulars = 'Cross Cut: ' + (entry.targetSaudaNo || '-') + ' (' + (entry.targetSaudaType || '-') + ')';
          fineStr = entry.details?.reduce((sum, d) => sum + (d.crosscutQuantity || 0), 0) + ' g';
        } else if (entry.type === 'credit-note') {
          particulars = 'Credit Note' + (entry.noteNo ? ' - ' + entry.noteNo : '') + (entry.reason ? ' (' + entry.reason + ')' : '');
          fineStr = entry.fine ? entry.fine + ' g' : '-';
        } else if (entry.type === 'debit-note') {
          particulars = 'Debit Note' + (entry.noteNo ? ' - ' + entry.noteNo : '') + (entry.reason ? ' (' + entry.reason + ')' : '');
          fineStr = entry.fine ? entry.fine + ' g' : '-';
        }

        checkPageBreak(16);

        // Zebra striping for even rows
        if (rowIdx % 2 === 1) {
          doc.rect(marginLeft, curY, contentWidth, 13.5).fill('#f9f9f9');
        }

        // Draw dotted cell lines
        doc.rect(marginLeft, curY, contentWidth, 13.5).strokeColor('#e2e8f0').lineWidth(0.5).stroke();

        doc.fontSize(7.5).font('Helvetica').fillColor('#000');
        doc.text(date, cols.date.x, curY + 2.5, { width: cols.date.w, align: 'center' });
        doc.text(getTypeLabel(entry), cols.type.x + 2, curY + 2.5, { width: cols.type.w - 4, ellipsis: true });
        doc.text(particulars, cols.particulars.x + 2, curY + 2.5, { width: cols.particulars.w - 4, ellipsis: true });
        doc.text(fineStr, cols.fine.x, curY + 2.5, { width: cols.fine.w - 3, align: 'right' });
        doc.text(debit ? String(debit) : '', cols.debit.x, curY + 2.5, { width: cols.debit.w - 3, align: 'right' });
        doc.text(credit ? String(credit) : '', cols.credit.x, curY + 2.5, { width: cols.credit.w - 3, align: 'right' });
        doc.font('Helvetica-Bold').text(String(runningBal), cols.balance.x, curY + 2.5, { width: cols.balance.w - 3, align: 'right' });

        // Column vertical lines
        curBorderX = marginLeft;
        [cols.date.w, cols.type.w, cols.particulars.w, cols.fine.w, cols.debit.w, cols.credit.w].forEach(w => {
          curBorderX += w;
          doc.moveTo(curBorderX, curY).lineTo(curBorderX, curY + 13.5).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
        });

        curY += 13.5;

        // Sub-row: Crosscut Details
        if (entry.type === 'crosscut' && entry.details?.length > 0) {
          entry.details.forEach(detail => {
            checkPageBreak(13);
            doc.rect(marginLeft, curY, contentWidth, 12).fill('#f9f9f9');
            doc.rect(marginLeft, curY, contentWidth, 12).strokeColor('#e2e8f0').lineWidth(0.5).stroke();

            const isSourceBuy = detail.sourceSaudaType === 'purchase';
            const buyPrice = isSourceBuy ? detail.sourceRate : detail.targetRate;
            const sellPrice = isSourceBuy ? detail.targetRate : detail.sourceRate;

            const detailLine = `Source: ${detail.sourceSaudaNo || '-'} (${detail.sourceSaudaType || '-'}) | Qty: ${detail.crosscutQuantity || '-'}g | Buy Price: Rs.${buyPrice ? buyPrice.toLocaleString('en-IN') : '-'} | Sell Price: Rs.${sellPrice ? sellPrice.toLocaleString('en-IN') : '-'} | P/L: Rs.${detail.profitLoss?.toLocaleString('en-IN') || '-'}`;
            doc.fontSize(6.8).font('Helvetica').fillColor('#444')
              .text(detailLine, marginLeft + 8, curY + 2, { width: contentWidth - 16, ellipsis: true });
            curY += 12;
          });
        }

        // Sub-row: Sauda cuts details under invoice entry
        const isGoldEntry = entry.metal === 'gold' || entry.type?.startsWith('Gold');
        if ((entry.type === 'Purchase' || entry.type === 'Purchase Return' || entry.type === 'sales' || entry.type === 'sales-return' || isGoldEntry) && entry.saudaCuts?.length > 0) {
          const hasCrossCut = entry.saudaCuts.some(c => c.isCrossCut);
          entry.saudaCuts.forEach(cut => {
            checkPageBreak(13);
            doc.rect(marginLeft, curY, contentWidth, 12).fill('#fafafa');
            doc.rect(marginLeft, curY, contentWidth, 12).strokeColor('#e2e8f0').lineWidth(0.5).stroke();

            const divisor = cut.ratePer || (isGoldEntry ? 10 : 1000);
            const amount = cut.cutFine && cut.rate ? (cut.cutFine * cut.rate / divisor).toFixed(0) : '-';
            const crossCutAmount = cut.isCrossCut && cut.crosscutQuantity && cut.rate 
              ? (cut.crosscutQuantity * cut.rate / divisor).toFixed(0) 
              : '-';
            const saudaDate = cut.saudaDate ? formatDate(cut.saudaDate) : '-';
            const rateStr = isGoldEntry ? `Rs.${cut.rate?.toFixed(2) || '-'}/10g` : `Rs.${cut.rate?.toFixed(2) || '-'}`;

            let cutLine = `Sauda No: ${cut.saudaNo || '-'} | Date: ${saudaDate} | Booking: ${cut.quantity?.toFixed(2) || '-'}g | Rate: ${rateStr} | Cut Fine: ${cut.cutFine?.toFixed(2) || '-'}g | Amount: Rs.${amount}`;
            if (hasCrossCut) {
              const isPurchase = entry.type === 'Purchase' || entry.type === 'Purchase Return' || entry.type === 'Gold Purchase';
              const buyPrice = isPurchase ? cut.rate : cut.sourceRate;
              const sellPrice = isPurchase ? cut.sourceRate : cut.rate;
              cutLine += ` | Cross Qty: ${cut.isCrossCut ? (cut.crosscutQuantity || '-') : '-'}g | Buy Price: Rs.${cut.isCrossCut && buyPrice ? buyPrice.toLocaleString('en-IN') : '-'} | Sell Price: Rs.${cut.isCrossCut && sellPrice ? sellPrice.toLocaleString('en-IN') : '-'} | Cross Amount: Rs.${crossCutAmount}`;
            }

            doc.fontSize(6.8).font('Helvetica').fillColor('#555')
              .text(cutLine, marginLeft + 8, curY + 2, { width: contentWidth - 16, ellipsis: true });
            curY += 12;
          });
        }
      });

      // Closing Balance Row (matching .totals-row in print: border-top: 2px solid #333; font-weight: bold)
      checkPageBreak(25);
      const closingBal = Math.trunc((openingDebit + totalDebit) - (openingCredit + totalCredit));
      const closingText = closingBal !== 0 
        ? (closingBal > 0 ? `Adv jma ${closingBal}` : `Bal lena ${Math.abs(closingBal)}`) 
        : `${closingBal}`;

      doc.rect(marginLeft, curY, contentWidth, 15).fill('#f1f5f9');
      doc.rect(marginLeft, curY, contentWidth, 15).strokeColor('#333').lineWidth(1.2).stroke();
      doc.moveTo(marginLeft, curY).lineTo(marginLeft + contentWidth, curY).strokeColor('#333').lineWidth(1.8).stroke();

      doc.fontSize(8).font('Helvetica-Bold').fillColor('#000');
      // "Closing Balance" centered across first 4 columns
      const first4Width = cols.date.w + cols.type.w + cols.particulars.w + cols.fine.w;
      doc.text('Closing Balance', marginLeft, curY + 3.5, { width: first4Width, align: 'center' });
      doc.text(String(openingDebit + totalDebit), cols.debit.x, curY + 3.5, { width: cols.debit.w - 3, align: 'right' });
      doc.text(String(openingCredit + totalCredit), cols.credit.x, curY + 3.5, { width: cols.credit.w - 3, align: 'right' });
      doc.text(closingText, cols.balance.x, curY + 3.5, { width: cols.balance.w - 3, align: 'right' });

      // Column vertical lines for closing row
      curBorderX = marginLeft;
      [cols.date.w, cols.type.w, cols.particulars.w, cols.fine.w, cols.debit.w, cols.credit.w].forEach(w => {
        curBorderX += w;
        doc.moveTo(curBorderX, curY).lineTo(curBorderX, curY + 15).strokeColor('#ccc').lineWidth(0.5).stroke();
      });

      curY += 22;

      // Pending Saudas Table (Category Wise: Kachi, Chorsa 999, Bank 9999 with Chandi Leni / Deni & Avg Bhav)
      if (pendingSaudas && pendingSaudas.length > 0) {
        checkPageBreak(50);
        doc.fontSize(8.5).font('Helvetica-Bold').fillColor('#000')
          .text('Pending Saudas (Baki Saude - Category Wise)', marginLeft, curY);
        curY += 12;

        const saudaCols = {
          saudaNo: { x: marginLeft, w: 65, align: 'left' },
          date: { x: marginLeft + 65, w: 50, align: 'center' },
          category: { x: marginLeft + 115, w: 65, align: 'left' },
          type: { x: marginLeft + 180, w: 75, align: 'left' },
          qty: { x: marginLeft + 255, w: 45, align: 'right' },
          delivered: { x: marginLeft + 300, w: 45, align: 'right' },
          pending: { x: marginLeft + 345, w: 65, align: 'right' },
          rate: { x: marginLeft + 410, w: 65, align: 'right' },
          amount: { x: marginLeft + 475, w: 80, align: 'right' },
        };
        const saudaTableWidth = 555;

        // Group by category
        const catMap = {
          'kachi': { label: 'Kachi Fine (Kachi Chandi)', saudas: [], isGold: false },
          'chorsa-999': { label: 'Chorsa 999 (Chorsa Chandi)', saudas: [], isGold: false },
          'bank-9999': { label: 'Bank 9999 (Bank Chandi)', saudas: [], isGold: false },
          'fine': { label: 'Gold Fine 99.50 (Sona Fine)', saudas: [], isGold: true },
          'kacha': { label: 'Gold Kacha (Sona Kacha)', saudas: [], isGold: true }
        };

        pendingSaudas.forEach(s => {
          const cKey = s.goldCategory || s.saudaCategory || (s.ratePer === 10 ? 'fine' : 'kachi');
          if (!catMap[cKey]) {
            const isG = s.ratePer === 10 || !!s.goldCategory;
            catMap[cKey] = { label: cKey, saudas: [], isGold: isG };
          }
          catMap[cKey].saudas.push(s);
        });

        const activeCategories = Object.keys(catMap).filter(k => catMap[k].saudas.length > 0);

        activeCategories.forEach((catKey) => {
          const cat = catMap[catKey];
          let pQty = 0, pVal = 0, sQty = 0, sVal = 0;
          cat.saudas.forEach((s) => {
            const qty = parseFloat(s.quantity) || 0;
            const delivered = parseFloat(s.delivered) || 0;
            const crossQty = parseFloat(s.crossQuantity) || 0;
            const pending = Math.max(0, qty - delivered - crossQty);
            const rate = parseFloat(s.rate) || 0;
            if (s.saudaType === 'purchase') {
              pQty += pending;
              pVal += (pending * rate);
            } else if (s.saudaType === 'sales') {
              sQty += pending;
              sVal += (pending * rate);
            }
          });

          const pAvg = pQty > 0 ? Math.round(pVal / pQty) : 0;
          const sAvg = sQty > 0 ? Math.round(sVal / sQty) : 0;
          const nQty = pQty - sQty;

          checkPageBreak(35);
          // Category Section Header
          doc.rect(marginLeft, curY, saudaTableWidth, 14).fill('#e2e8f0');
          doc.fontSize(8).font('Helvetica-Bold').fillColor('#0f172a')
            .text(`Category: ${cat.label} (${cat.saudas.length} Saude)`, marginLeft + 5, curY + 3);
          curY += 14;

          // Table Header
          doc.rect(marginLeft, curY, saudaTableWidth, 12).fill('#f1f5f9');
          doc.rect(marginLeft, curY, saudaTableWidth, 12).strokeColor('#cbd5e1').lineWidth(0.5).stroke();
          doc.fontSize(7).font('Helvetica-Bold').fillColor('#1e293b');
          doc.text('Sauda No', saudaCols.saudaNo.x + 3, curY + 2);
          doc.text('Date', saudaCols.date.x, curY + 2, { width: saudaCols.date.w, align: 'center' });
          doc.text('Category', saudaCols.category.x + 3, curY + 2);
          doc.text('Type', saudaCols.type.x + 3, curY + 2);
          doc.text('Qty', saudaCols.qty.x, curY + 2, { width: saudaCols.qty.w - 3, align: 'right' });
          doc.text('Delivered', saudaCols.delivered.x, curY + 2, { width: saudaCols.delivered.w - 3, align: 'right' });
          doc.text('Pending (g)', saudaCols.pending.x, curY + 2, { width: saudaCols.pending.w - 3, align: 'right' });
          doc.text(cat.isGold ? 'Bhav (/10g)' : 'Bhav (Rs)', saudaCols.rate.x, curY + 2, { width: saudaCols.rate.w - 3, align: 'right' });
          doc.text('Amount (Rs)', saudaCols.amount.x, curY + 2, { width: saudaCols.amount.w - 3, align: 'right' });
          curY += 12;

          cat.saudas.forEach((s, sIdx) => {
            checkPageBreak(13);
            const crossQty = parseFloat(s.crossQuantity) || 0;
            const pendingQty = Math.max(0, (parseFloat(s.quantity) || 0) - (parseFloat(s.delivered) || 0) - crossQty);
            const rate = parseFloat(s.rate) || 0;
            const divisor = (cat.isGold || s.ratePer === 10) ? 10 : 1000;
            const amt = Math.trunc((pendingQty * rate) / divisor);
            const isPurchase = s.saudaType === 'purchase';
            const typeLabel = isPurchase ? (cat.isGold ? 'Pur (Leni)' : 'Purchase (Leni)') : (cat.isGold ? 'Sale (Deni)' : 'Sales (Deni)');
            const catLabel = cat.isGold 
              ? (s.goldCategory === 'kacha' ? 'Gold Kacha' : 'Gold Fine')
              : (s.saudaCategory === 'chorsa-999' ? 'Chorsa 999' : (s.saudaCategory === 'bank-9999' ? 'Bank 9999' : 'Kachi'));
            const sDate = s.saudaDate ? new Date(s.saudaDate).toLocaleDateString('en-GB') : '-';

            if (sIdx % 2 === 1) {
              doc.rect(marginLeft, curY, saudaTableWidth, 12).fill('#f9f9f9');
            }
            doc.rect(marginLeft, curY, saudaTableWidth, 12).strokeColor('#e2e8f0').lineWidth(0.5).stroke();

            doc.fontSize(7).font('Helvetica').fillColor('#000');
            doc.text(s.saudaNo || '-', saudaCols.saudaNo.x + 3, curY + 2);
            doc.text(sDate, saudaCols.date.x, curY + 2, { width: saudaCols.date.w, align: 'center' });
            doc.text(catLabel, saudaCols.category.x + 3, curY + 2);
            doc.font('Helvetica-Bold').fillColor(isPurchase ? '#1d4ed8' : '#b91c1c')
              .text(typeLabel, saudaCols.type.x + 3, curY + 2);
            doc.font('Helvetica').fillColor('#000');
            doc.text(String(s.quantity || '-'), saudaCols.qty.x, curY + 2, { width: saudaCols.qty.w - 3, align: 'right' });
            doc.text(String((parseFloat(s.delivered) || 0) + crossQty || '-'), saudaCols.delivered.x, curY + 2, { width: saudaCols.delivered.w - 3, align: 'right' });
            doc.font('Helvetica-Bold').text(pendingQty.toFixed(1), saudaCols.pending.x, curY + 2, { width: saudaCols.pending.w - 3, align: 'right' });
            doc.font('Helvetica').text(rate ? rate.toLocaleString('en-IN') : '-', saudaCols.rate.x, curY + 2, { width: saudaCols.rate.w - 3, align: 'right' });
            doc.text(amt ? amt.toLocaleString('en-IN') : '-', saudaCols.amount.x, curY + 2, { width: saudaCols.amount.w - 3, align: 'right' });

            curY += 12;
          });

          // Summary box for this category
          checkPageBreak(25);
          doc.rect(marginLeft, curY, saudaTableWidth, 22).fill('#f8fafc');
          doc.rect(marginLeft, curY, saudaTableWidth, 22).strokeColor('#cbd5e1').lineWidth(0.5).stroke();

          doc.fontSize(7.2).font('Helvetica-Bold').fillColor('#1e293b');
          doc.text(`[${cat.label}] Leni (Purchase): ${pQty.toFixed(1)}g @ Avg: Rs.${pAvg.toLocaleString('en-IN')}   |   Deni (Sales): ${sQty.toFixed(1)}g @ Avg: Rs.${sAvg.toLocaleString('en-IN')}`, marginLeft + 5, curY + 3);

          let netLine = nQty > 0 
            ? `Net [${cat.label}]: ${Math.abs(nQty).toFixed(1)}g Leni (Purchase Pending)  |  Net Avg Bhav: Rs.${pAvg.toLocaleString('en-IN')}` 
            : (nQty < 0 
              ? `Net [${cat.label}]: ${Math.abs(nQty).toFixed(1)}g Deni (Sales Pending)  |  Net Avg Bhav: Rs.${sAvg.toLocaleString('en-IN')}` 
              : `Net [${cat.label}]: 0.0g (Barabar)`);

          doc.font('Helvetica-Bold').fillColor(nQty > 0 ? '#15803d' : (nQty < 0 ? '#b91c1c' : '#334155'))
            .text(netLine, marginLeft + 5, curY + 12);

          curY += 26;
        });
      }

      // Printed timestamp on right (matches print layout: Printed: DD/MM/YYYY, HH:MM:SS)
      checkPageBreak(15);
      doc.fontSize(7).font('Helvetica').fillColor('#666')
        .text(`Printed: ${new Date().toLocaleString('en-GB')}`, marginLeft, curY + 4, { align: 'right', width: contentWidth });

      // Page numbers footer on every page
      const pages = doc.bufferedPageRange();
      for (let i = 0; i < pages.count; i++) {
        doc.switchToPage(i);
        doc.fontSize(7).font('Helvetica').fillColor('#888')
          .text(`Page ${i + 1} of ${pages.count}`, marginLeft, pageHeight - 20, { align: 'center', width: contentWidth });
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = {
  generateLedgerPdfBuffer
};
