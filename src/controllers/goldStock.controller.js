const GoldInvoice = require('../models/GoldInvoice.model');
const GoldPalta = require('../models/GoldPalta.model');
const PhysicalStockVerification = require('../models/PhysicalStockVerification.model');
const { roundTo2Decimals } = require('../utils/goldGenerators');

const isAfterVerification = (txDate, txCreatedAt, verification) => {
  if (!verification) return true;
  const tDate = new Date(txDate).setHours(0, 0, 0, 0);
  const vDate = new Date(verification.date).setHours(0, 0, 0, 0);
  if (tDate > vDate) return true;
  if (tDate === vDate) {
    return new Date(txCreatedAt) > new Date(verification.createdAt);
  }
  return false;
};

const getGoldStockSummary = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    const invoiceFilter = { isDeleted: false };
    const paltaFilter = { isDeleted: false };

    if (startDate && endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      invoiceFilter.invoiceDate = { $gte: new Date(startDate), $lte: end };
      paltaFilter.date = { $gte: new Date(startDate), $lte: end };
    }

    // Use latest physical verification that includes gold stock as opening anchor when no explicit date range is requested
    const latestGoldVerification = !(startDate && endDate)
      ? await PhysicalStockVerification.findOne({
          isDeleted: false,
          $or: [
            { 'goldFine.physicalWeight': { $exists: true } },
            { 'goldKacha.physicalWeight': { $exists: true } }
          ]
        })
          .sort({ date: -1, createdAt: -1 })
          .lean()
      : null;

    const openingFineStock =
      latestGoldVerification?.goldFine?.physicalWeight !== undefined &&
      latestGoldVerification?.goldFine?.physicalWeight !== null
        ? Number(latestGoldVerification.goldFine.physicalWeight) || 0
        : 0;
    const openingKachaGrossStock =
      latestGoldVerification?.goldKacha?.physicalWeight !== undefined &&
      latestGoldVerification?.goldKacha?.physicalWeight !== null
        ? Number(latestGoldVerification.goldKacha.physicalWeight) || 0
        : 0;

    const [rawInvoices, rawPaltas] = await Promise.all([
      GoldInvoice.find(invoiceFilter).populate('partyId', 'partyName').lean(),
      GoldPalta.find(paltaFilter).populate('partyId', 'partyName').lean()
    ]);

    const invoices = latestGoldVerification
      ? rawInvoices.filter((inv) =>
          isAfterVerification(inv.invoiceDate, inv.createdAt, latestGoldVerification)
        )
      : rawInvoices;
    const paltas = latestGoldVerification
      ? rawPaltas.filter((p) =>
          isAfterVerification(p.date, p.createdAt, latestGoldVerification)
        )
      : rawPaltas;

    // 1. Fine Gold Stock Calculation
    let finePurchaseWeight = 0;
    let fineSalesWeight = 0;
    let paltaReceivedFine = 0;

    // 2. Kacha Gold Stock Calculation
    let kachaPurchaseGross = 0;
    let kachaPurchaseFine = 0;
    let kachaSalesGross = 0;
    let kachaSalesFine = 0;
    let paltaSentKachaGross = 0;

    // Movements array for itemized register
    const movements = [];

    invoices.forEach(inv => {
      const isPur = inv.invoiceType === 'purchase';
      const isRet = inv.isReturn === true;
      const partyName = inv.partyId?.partyName || '-';

      // Fine Gold component
      const fWeight = Number(inv.fineWeight) || 0;
      if (fWeight > 0) {
        if (isPur) {
          if (!isRet) {
            finePurchaseWeight += fWeight;
            movements.push({
              date: inv.invoiceDate,
              createdAt: inv.createdAt,
              type: 'Fine Gold Purchase',
              voucherNo: inv.invoiceNo,
              partyName,
              goldType: 'fine',
              inWeight: fWeight,
              outWeight: 0,
              fineWeight: fWeight
            });
          } else {
            finePurchaseWeight -= fWeight;
            movements.push({
              date: inv.invoiceDate,
              createdAt: inv.createdAt,
              type: 'Fine Gold Purchase Return',
              voucherNo: inv.invoiceNo,
              partyName,
              goldType: 'fine',
              inWeight: 0,
              outWeight: fWeight,
              fineWeight: -fWeight
            });
          }
        } else {
          // Sales
          if (!isRet) {
            fineSalesWeight += fWeight;
            movements.push({
              date: inv.invoiceDate,
              createdAt: inv.createdAt,
              type: 'Fine Gold Sale',
              voucherNo: inv.invoiceNo,
              partyName,
              goldType: 'fine',
              inWeight: 0,
              outWeight: fWeight,
              fineWeight: fWeight
            });
          } else {
            fineSalesWeight -= fWeight;
            movements.push({
              date: inv.invoiceDate,
              createdAt: inv.createdAt,
              type: 'Fine Gold Sale Return',
              voucherNo: inv.invoiceNo,
              partyName,
              goldType: 'fine',
              inWeight: fWeight,
              outWeight: 0,
              fineWeight: -fWeight
            });
          }
        }
      }

      // Kacha Gold component
      const kGross = Number(inv.totalGrossWeight - (Number(inv.fineWeight) || 0)) || 0;
      const kFine = Number(inv.totalFineWeight - (Number(inv.fineWeight) || 0)) || 0;

      if (kGross > 0 || kFine > 0) {
        if (isPur) {
          if (!isRet) {
            kachaPurchaseGross += kGross;
            kachaPurchaseFine += kFine;
            movements.push({
              date: inv.invoiceDate,
              createdAt: inv.createdAt,
              type: 'Kacha Gold Purchase',
              voucherNo: inv.invoiceNo,
              partyName,
              goldType: 'kacha',
              inWeight: kGross,
              outWeight: 0,
              fineWeight: kFine,
              itemCount: inv.kachaItems?.length || 0
            });
          } else {
            kachaPurchaseGross -= kGross;
            kachaPurchaseFine -= kFine;
            movements.push({
              date: inv.invoiceDate,
              createdAt: inv.createdAt,
              type: 'Kacha Gold Purchase Return',
              voucherNo: inv.invoiceNo,
              partyName,
              goldType: 'kacha',
              inWeight: 0,
              outWeight: kGross,
              fineWeight: -kFine
            });
          }
        } else {
          if (!isRet) {
            kachaSalesGross += kGross;
            kachaSalesFine += kFine;
            movements.push({
              date: inv.invoiceDate,
              createdAt: inv.createdAt,
              type: 'Kacha Gold Sale',
              voucherNo: inv.invoiceNo,
              partyName,
              goldType: 'kacha',
              inWeight: 0,
              outWeight: kGross,
              fineWeight: kFine
            });
          } else {
            kachaSalesGross -= kGross;
            kachaSalesFine -= kFine;
            movements.push({
              date: inv.invoiceDate,
              createdAt: inv.createdAt,
              type: 'Kacha Gold Sale Return',
              voucherNo: inv.invoiceNo,
              partyName,
              goldType: 'kacha',
              inWeight: kGross,
              outWeight: 0,
              fineWeight: -kFine
            });
          }
        }
      }
    });

    paltas.forEach(p => {
      const partyName = p.partyId?.partyName || '-';

      // 1. Kacha gold sent to melting (Outward from Kacha stock)
      const sentGross = Number(p.grossWeight) || 0;
      if (sentGross > 0) {
        paltaSentKachaGross += sentGross;
        movements.push({
          date: p.date,
          createdAt: p.createdAt,
          type: 'Kacha Sent for Palta (Melting)',
          voucherNo: p.paltaNo,
          partyName,
          goldType: 'kacha',
          inWeight: 0,
          outWeight: sentGross,
          fineWeight: Number(p.expectedFine) || 0,
          status: p.status
        });
      }

      // 2. Refined Fine gold returned (Inward to Fine Gold stock)
      const retFine = Number(p.receivedFine) || 0;
      if (retFine > 0 && p.status === 'completed') {
        paltaReceivedFine += retFine;
        movements.push({
          date: p.receivedDate || p.date,
          createdAt: p.updatedAt || p.createdAt,
          type: 'Fine Gold Received from Palta',
          voucherNo: p.paltaNo,
          partyName,
          goldType: 'fine',
          inWeight: retFine,
          outWeight: 0,
          fineWeight: retFine,
          testedPurity: p.finalPurity
        });
      }
    });

    // Chronological sort: date ascending, createdAt ascending
    movements.sort((a, b) => {
      const dtA = a.date ? new Date(a.date).getTime() : 0;
      const dtB = b.date ? new Date(b.date).getTime() : 0;
      if (dtA !== dtB) return dtA - dtB;
      const cA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const cB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return cA - cB;
    });

    // Current Stock Balances (anchored to latest verified physical gold stock if available)
    const currentFineStock = roundTo2Decimals(openingFineStock + finePurchaseWeight + paltaReceivedFine - fineSalesWeight);
    const currentKachaGrossStock = roundTo2Decimals(openingKachaGrossStock + kachaPurchaseGross - paltaSentKachaGross - kachaSalesGross);
    const currentKachaFineStock = roundTo2Decimals(openingKachaGrossStock + kachaPurchaseFine - kachaSalesFine);

    res.status(200).json({
      success: true,
      data: {
        lastVerifiedDate: latestGoldVerification?.date || null,
        fineStock: {
          openingStock: roundTo2Decimals(openingFineStock),
          purchases: roundTo2Decimals(finePurchaseWeight),
          paltaReturns: roundTo2Decimals(paltaReceivedFine),
          sales: roundTo2Decimals(fineSalesWeight),
          currentStock: currentFineStock
        },
        kachaStock: {
          openingGrossStock: roundTo2Decimals(openingKachaGrossStock),
          purchasesGross: roundTo2Decimals(kachaPurchaseGross),
          purchasesFine: roundTo2Decimals(kachaPurchaseFine),
          sentToPaltaGross: roundTo2Decimals(paltaSentKachaGross),
          salesGross: roundTo2Decimals(kachaSalesGross),
          currentGrossStock: currentKachaGrossStock,
          currentFineStock: currentKachaFineStock
        },
        totalGoldHolding: roundTo2Decimals(currentFineStock + currentKachaFineStock),
        movements: movements.reverse() // Most recent first for ledger table display
      }
    });
  } catch (error) {
    console.error('Get Gold Stock Summary Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching gold stock summary',
      error: error.message
    });
  }
};

module.exports = {
  getGoldStockSummary
};
