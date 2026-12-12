const Party = require('../models/Party.model');
const GoldInvoice = require('../models/GoldInvoice.model');
const GoldPalta = require('../models/GoldPalta.model');
const { roundTo2Decimals } = require('../utils/goldGenerators');

const getPartyGoldLedger = async (req, res) => {
  try {
    const { partyId } = req.params;
    const { startDate, endDate } = req.query;

    const party = await Party.findOne({ _id: partyId, isDeleted: false });
    if (!party) {
      return res.status(404).json({ success: false, message: 'Party not found' });
    }

    const dateFilter = {};
    if (startDate || endDate) {
      if (startDate) dateFilter.$gte = new Date(startDate.includes('T') ? startDate : `${startDate}T00:00:00.000Z`);
      if (endDate) dateFilter.$lte = new Date(endDate.includes('T') ? endDate : `${endDate}T23:59:59.999Z`);
    }

    const invoiceFilter = { partyId, isDeleted: false };
    const paltaFilter = { partyId, isDeleted: false };

    if (startDate || endDate) {
      invoiceFilter.invoiceDate = dateFilter;
      paltaFilter.date = dateFilter;
    }

    const [invoices, paltas] = await Promise.all([
      GoldInvoice.find(invoiceFilter).lean(),
      GoldPalta.find(paltaFilter).lean()
    ]);

    const entries = [];

    // Opening Gold Balance
    const rawOpening = Number(party.openingGoldBalance) || 0;
    const isDena = party.openingGoldBalanceType === 'dena';
    const openingLena = (!isDena && rawOpening > 0) ? rawOpening : 0;
    const openingDena = (isDena && rawOpening > 0) ? rawOpening : 0;

    // Process Invoices
    invoices.forEach(inv => {
      const isPur = inv.invoiceType === 'purchase';
      const isRet = inv.isReturn === true;
      const totalFine = Number(inv.totalFineWeight) || 0;
      const totalGross = Number(inv.totalGrossWeight) || 0;

      // Purchase = Party deposited gold with us (Party is Jama/Dena)
      // Sales = Party took gold from us (Party is Name/Lena)
      let direction = '';
      let fineGrams = totalFine;

      if (isPur) {
        direction = isRet ? 'lena' : 'dena'; // Return reverses jama
      } else {
        direction = isRet ? 'dena' : 'lena'; // Return reverses leni
      }

      entries.push({
        date: inv.invoiceDate,
        createdAt: inv.createdAt,
        type: isPur ? (isRet ? 'Purchase Return' : 'Purchase') : (isRet ? 'Sales Return' : 'Sales'),
        voucherNo: inv.invoiceNo,
        goldType: inv.goldType,
        grossWeight: totalGross,
        fineWeight: fineGrams,
        rate: inv.rate,
        totalAmount: inv.totalAmount,
        direction, // 'lena' (Party owes gold to us) or 'dena' (We owe gold to party)
        lenaFine: direction === 'lena' ? fineGrams : 0,
        denaFine: direction === 'dena' ? fineGrams : 0,
        remarks: inv.remarks || ''
      });
    });

    // Process Palta entries
    paltas.forEach(p => {
      // Sent kacha gold
      entries.push({
        date: p.date,
        createdAt: p.createdAt,
        type: 'Palta Sent (Kacha Gold)',
        voucherNo: p.paltaNo,
        goldType: 'kacha',
        grossWeight: p.grossWeight,
        fineWeight: p.expectedFine,
        direction: 'lena', // Refiner took kacha gold, owes return
        lenaFine: p.expectedFine,
        denaFine: 0,
        remarks: `Melting: Purity ${p.testedPurity}% + ${p.tukde} tukde = ${p.finalPurity}%`
      });

      // Return fine gold received
      if (p.status === 'completed' && Number(p.receivedFine) > 0) {
        entries.push({
          date: p.receivedDate || p.date,
          createdAt: p.updatedAt || p.createdAt,
          type: 'Palta Return (Fine Gold)',
          voucherNo: p.paltaNo,
          goldType: 'fine',
          grossWeight: p.receivedFine,
          fineWeight: p.receivedFine,
          direction: 'dena', // Refiner gave back fine gold
          lenaFine: 0,
          denaFine: p.receivedFine,
          remarks: `Difference: ${p.fineDifference > 0 ? '+' : ''}${p.fineDifference}g (${p.differenceType})`
        });

        // Account Gold Adjustment if settlement was account_gold or both
        if ((p.settlementType === 'account_gold' || p.settlementType === 'both') && p.accountGoldWeight > 0) {
          entries.push({
            date: p.receivedDate || p.date,
            createdAt: p.updatedAt || p.createdAt,
            type: 'Palta Gold Adjustment',
            voucherNo: p.paltaNo,
            goldType: 'fine',
            grossWeight: p.accountGoldWeight,
            fineWeight: p.accountGoldWeight,
            direction: p.accountGoldDirection,
            lenaFine: p.accountGoldDirection === 'lena' ? p.accountGoldWeight : 0,
            denaFine: p.accountGoldDirection === 'dena' ? p.accountGoldWeight : 0,
            remarks: `Palta ${p.differenceType} settled in Gold Account`
          });
        }
      }
    });

    // Sort entries strictly date-wise (oldest date first) and then createdAt ascending
    entries.sort((a, b) => {
      const dtA = a.date ? new Date(a.date) : new Date(0);
      const dtB = b.date ? new Date(b.date) : new Date(0);
      const dayA = !isNaN(dtA.getTime()) ? dtA.toISOString().slice(0, 10) : '';
      const dayB = !isNaN(dtB.getTime()) ? dtB.toISOString().slice(0, 10) : '';

      if (dayA !== dayB) return dayA < dayB ? -1 : 1;

      const cA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const cB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      if (cA !== cB) return cA - cB;

      return dtA.getTime() - dtB.getTime();
    });

    // Compute running balance
    let runningNet = openingLena - openingDena; // positive = lena, negative = dena
    let totalLena = openingLena;
    let totalDena = openingDena;

    const entriesWithRunningBalance = entries.map(e => {
      totalLena += e.lenaFine;
      totalDena += e.denaFine;
      runningNet = roundTo2Decimals(runningNet + e.lenaFine - e.denaFine);
      return {
        ...e,
        runningBalance: runningNet,
        balanceDirection: runningNet > 0 ? 'lena' : (runningNet < 0 ? 'dena' : 'settled')
      };
    });

    const netFinal = roundTo2Decimals(totalLena - totalDena);

    res.status(200).json({
      success: true,
      data: {
        party: {
          _id: party._id,
          partyName: party.partyName,
          contactNo: party.contactNo,
          openingGoldBalance: party.openingGoldBalance || 0,
          openingGoldBalanceType: party.openingGoldBalanceType || 'lena'
        },
        entries: entriesWithRunningBalance,
        summary: {
          openingLena: roundTo2Decimals(openingLena),
          openingDena: roundTo2Decimals(openingDena),
          totalLena: roundTo2Decimals(totalLena),
          totalDena: roundTo2Decimals(totalDena),
          netGoldBalance: Math.abs(netFinal),
          netDirection: netFinal > 0 ? 'lena' : (netFinal < 0 ? 'dena' : 'settled'),
          statusText: netFinal > 0
            ? `${Math.abs(netFinal)}g (पार्टी से लेना है)`
            : (netFinal < 0 ? `${Math.abs(netFinal)}g (पार्टी को देना है)` : '0.00g (हिसाब चुकता)')
        }
      }
    });
  } catch (error) {
    console.error('Get Party Gold Ledger Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching party gold ledger',
      error: error.message
    });
  }
};

module.exports = {
  getPartyGoldLedger
};
