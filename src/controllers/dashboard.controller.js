const Invoice = require('../models/Invoice.model');
const Pugga = require('../models/Pugga.model');
const SalesInvoice = require('../models/SalesInvoice.model');
const CompanyProfile = require('../models/CompanyProfile.model');
const Payment = require('../models/Payment.model');
const PhysicalStockVerification = require('../models/PhysicalStockVerification.model');
const MetalBadla = require('../models/MetalBadla.model');
const PakkiSalePurchase = require('../models/PakkiSalePurchase.model');
const GoldInvoice = require('../models/GoldInvoice.model');
const GoldPalta = require('../models/GoldPalta.model');
const GoldSauda = require('../models/GoldSauda.model');
const { roundToHalf } = require('../utils/rounding.util');
const { roundTo2Decimals } = require('../utils/goldGenerators');
const { calculateCurrentStock } = require('./pakkiSalePurchase.controller');

const calcFine = (puggas) => puggas.reduce((sum, p) => sum + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0);

// Helper to calculate Gold Stock (Fine Stock, Kacha Stock, Total Holding) as of a specific date
const calculateGoldStockAsOfDate = async (targetDate) => {
  const endOfDate = new Date(targetDate);
  endOfDate.setHours(23, 59, 59, 999);

  const [invoices, paltas] = await Promise.all([
    GoldInvoice.find({ isDeleted: false, invoiceDate: { $lte: endOfDate } }).lean(),
    GoldPalta.find({ isDeleted: false, date: { $lte: endOfDate } }).lean()
  ]);

  let finePurchaseWeight = 0;
  let fineSalesWeight = 0;
  let paltaReceivedFine = 0;

  let kachaPurchaseGross = 0;
  let kachaPurchaseFine = 0;
  let kachaSalesGross = 0;
  let kachaSalesFine = 0;
  let paltaSentKachaGross = 0;
  let paltaSentKachaFine = 0;

  invoices.forEach(inv => {
    const isPur = inv.invoiceType === 'purchase';
    const isRet = inv.isReturn === true;
    const fWeight = Number(inv.fineWeight) || 0;

    if (fWeight > 0) {
      if (isPur) {
        finePurchaseWeight += isRet ? -fWeight : fWeight;
      } else {
        fineSalesWeight += isRet ? -fWeight : fWeight;
      }
    }

    const kGross = Number(inv.totalGrossWeight - (Number(inv.fineWeight) || 0)) || 0;
    const kFine = Number(inv.totalFineWeight - (Number(inv.fineWeight) || 0)) || 0;

    if (kGross > 0 || kFine > 0) {
      if (isPur) {
        kachaPurchaseGross += isRet ? -kGross : kGross;
        kachaPurchaseFine += isRet ? -kFine : kFine;
      } else {
        kachaSalesGross += isRet ? -kGross : kGross;
        kachaSalesFine += isRet ? -kFine : kFine;
      }
    }
  });

  paltas.forEach(p => {
    const sentGross = Number(p.grossWeight) || 0;
    if (sentGross > 0) {
      paltaSentKachaGross += sentGross;
      paltaSentKachaFine += Number(p.expectedFine || p.estimatedFine) || 0;
    }
    const retFine = Number(p.receivedFine) || 0;
    if (retFine > 0 && p.status === 'completed') {
      paltaReceivedFine += retFine;
    }
  });

  const currentFineStock = roundTo2Decimals(finePurchaseWeight + paltaReceivedFine - fineSalesWeight);
  const currentKachaGrossStock = roundTo2Decimals(kachaPurchaseGross - paltaSentKachaGross - kachaSalesGross);
  const currentKachaFineStock = roundTo2Decimals(kachaPurchaseFine - paltaSentKachaFine - kachaSalesFine);
  const totalHoldingFine = roundTo2Decimals(currentFineStock + currentKachaFineStock);

  return {
    fineStock: currentFineStock,
    kachaGrossStock: currentKachaGrossStock,
    kachaFineStock: currentKachaFineStock,
    totalHoldingFine
  };
};

// Helper to calculate cash in hand as of a specific date
const calculateCashInHand = async (userId, targetDate) => {
  const endOfDate = new Date(targetDate);
  endOfDate.setHours(23, 59, 59, 999);

  const companyProfile = await CompanyProfile.findOne({ userId, isDeleted: false }).lean();
  const openingBalance = companyProfile ? Number(companyProfile.openingBalance) || 0 : 0;

  const latestVerification = await PhysicalStockVerification.findOne({
    isDeleted: false,
    physicalBalance: { $gt: 0 },
    date: { $lte: endOfDate }
  }).sort({ date: -1, createdAt: -1 }).lean();

  let startBalance = openingBalance;
  let paymentFilter = { isActive: true, isDeleted: false, paymentDate: { $lte: endOfDate } };

  if (latestVerification) {
    startBalance = Number(latestVerification.physicalBalance) || 0;
    
    const verificationMidnight = new Date(latestVerification.date);
    verificationMidnight.setHours(0, 0, 0, 0);
    const verificationMidnightEnd = new Date(verificationMidnight);
    verificationMidnightEnd.setHours(23, 59, 59, 999);

    paymentFilter = {
      isActive: true,
      isDeleted: false,
      $and: [
        { paymentDate: { $lte: endOfDate } },
        {
          $or: [
            { paymentDate: { $gt: verificationMidnightEnd } },
            {
              paymentDate: { $gte: verificationMidnight, $lte: verificationMidnightEnd },
              createdAt: { $gt: latestVerification.createdAt }
            }
          ]
        }
      ]
    };
  }

  const payments = await Payment.aggregate([
    { $match: paymentFilter },
    { $group: { _id: '$paymentType', total: { $sum: '$amount' } } }
  ]);

  const incomingAmount = payments.find(p => p._id === 'incoming')?.total || 0;
  const outgoingAmount = payments.find(p => p._id === 'outgoing')?.total || 0;

  return startBalance + incomingAmount - outgoingAmount;
};

// Helper to calculate Kachi Stock (puggas count & fine) as of a specific date
const calculateKachiStock = async (targetDate) => {
  const endOfDate = new Date(targetDate);
  endOfDate.setHours(23, 59, 59, 999);

  // Invoices (Purchase Kachi)
  const purchases = await Invoice.find({ isDeleted: false, isReturn: false, invoiceDate: { $lte: endOfDate } }).select('_id').lean();
  const purchaseIds = purchases.map(p => p._id);

  // Metal Badlas (Exchange Kachi)
  const badlas = await MetalBadla.find({ isDeleted: false, date: { $lte: endOfDate } }).select('paggaIds').lean();
  const badlaPuggaIds = badlas.reduce((acc, b) => acc.concat(b.paggaIds || []), []);

  // Created puggas
  const createdPuggas = await Pugga.find({
    isDeleted: false,
    isPurchaseReturn: false,
    $or: [
      { invoiceId: { $in: purchaseIds } },
      { _id: { $in: badlaPuggaIds } }
    ]
  }).lean();

  // Sold puggas (Sales Kachi)
  const salesInvoices = await SalesInvoice.find({ isDeleted: false, isReturn: false, invoiceDate: { $lte: endOfDate } }).select('paggaIds').lean();
  const soldPuggaIds = new Set(salesInvoices.reduce((acc, s) => acc.concat((s.paggaIds || []).map(id => id.toString())), []));

  // Remaining puggas in stock
  const remainingPuggas = createdPuggas.filter(p => !soldPuggaIds.has(p._id.toString()));

  return {
    totalPuggas: remainingPuggas.length,
    totalFine: calcFine(remainingPuggas)
  };
};

const getDashboard = async (req, res) => {
  try {
    const { date } = req.query;
    const targetDate = date ? new Date(date) : new Date();

    const todayStart = new Date(targetDate);
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date(targetDate);
    todayEnd.setHours(23, 59, 59, 999);

    const yesterdayDate = new Date(todayStart);
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);

    // Queries for today's transactions
    const [
      todayPurchases,
      todaySales,
      todayBadlas,
      todayPakki,
      chorsaStockToday,
      chorsaStockYesterday,
      bankStockToday,
      bankStockYesterday,
      cashInHandToday,
      cashInHandYesterday,
      kachiStockToday,
      kachiStockYesterday,
      // Gold Data
      todayGoldInvoices,
      todayGoldSaudas,
      goldStockToday,
      goldStockYesterday
    ] = await Promise.all([
      // Kachi Purchases
      Invoice.find({ isDeleted: false, isReturn: false, invoiceDate: { $gte: todayStart, $lte: todayEnd } }).select('_id').lean(),
      // Kachi Sales
      SalesInvoice.find({ isDeleted: false, isReturn: false, invoiceDate: { $gte: todayStart, $lte: todayEnd } }).select('paggaIds').lean(),
      // Metal Exchange
      MetalBadla.find({ isDeleted: false, date: { $gte: todayStart, $lte: todayEnd } }).lean(),
      // Pakki transactions
      PakkiSalePurchase.find({ isDeleted: false, date: { $gte: todayStart, $lte: todayEnd } }).lean(),
      // Stocks
      calculateCurrentStock(req.user._id, 'chorsa-999', targetDate),
      calculateCurrentStock(req.user._id, 'chorsa-999', yesterdayDate),
      calculateCurrentStock(req.user._id, 'bank-9999', targetDate),
      calculateCurrentStock(req.user._id, 'bank-9999', yesterdayDate),
      calculateCashInHand(req.user._id, targetDate),
      calculateCashInHand(req.user._id, yesterdayDate),
      calculateKachiStock(targetDate),
      calculateKachiStock(yesterdayDate),
      // Gold
      GoldInvoice.find({ isDeleted: false, invoiceDate: { $gte: todayStart, $lte: todayEnd } }).lean(),
      GoldSauda.find({ isDeleted: false, saudaDate: { $gte: todayStart, $lte: todayEnd } }).lean(),
      calculateGoldStockAsOfDate(targetDate),
      calculateGoldStockAsOfDate(yesterdayDate)
    ]);

    // Calculate Today's Kachi Purchases Weight & Fine
    const todayPurchaseIds = todayPurchases.map(p => p._id);
    const todayPurchasePuggas = todayPurchaseIds.length > 0 
      ? await Pugga.find({ invoiceId: { $in: todayPurchaseIds }, isDeleted: false }).lean()
      : [];
    const kachiPurchaseWeight = todayPurchasePuggas.reduce((sum, p) => sum + (Number(p.weight) || 0), 0);
    const kachiPurchaseFine = calcFine(todayPurchasePuggas);

    // Calculate Today's Kachi Sales Weight & Fine
    const todaySalesPaggaIds = todaySales.reduce((acc, s) => acc.concat(s.paggaIds || []), []);
    const todaySalesPuggas = todaySalesPaggaIds.length > 0
      ? await Pugga.find({ _id: { $in: todaySalesPaggaIds }, isDeleted: false }).lean()
      : [];
    const kachiSellWeight = todaySalesPuggas.reduce((sum, p) => sum + (Number(p.weight) || 0), 0);
    const kachiSellFine = calcFine(todaySalesPuggas);

    // Calculate Today's Metal Exchange
    const todayBadlaPaggaIds = todayBadlas.reduce((acc, b) => acc.concat(b.paggaIds || []), []);
    const todayBadlaPuggas = todayBadlaPaggaIds.length > 0
      ? await Pugga.find({ _id: { $in: todayBadlaPaggaIds }, isDeleted: false }).lean()
      : [];
    const exchangeKachiWeight = todayBadlaPuggas.reduce((sum, p) => sum + (Number(p.weight) || 0), 0);
    const exchangeKachiFine = todayBadlas.reduce((sum, b) => sum + (Number(b.totalFine) || 0), 0);
    const exchangeBadlaWeight = todayBadlas.reduce((sum, b) => sum + (Number(b.requiredSilver) || 0), 0);
    const exchangeGivenSilver = todayBadlas.reduce((sum, b) => sum + (Number(b.givenSilver) || 0), 0);

    // Calculate Today's Pakki transactions
    const chorsaBuyWeight = todayPakki.filter(r => r.chorsaType === 'chorsa-999' && r.type === 'buy').reduce((sum, r) => sum + (Number(r.weight) || 0), 0);
    const chorsaSellWeight = todayPakki.filter(r => r.chorsaType === 'chorsa-999' && r.type === 'sell').reduce((sum, r) => sum + (Number(r.weight) || 0), 0);
    const bankBuyWeight = todayPakki.filter(r => r.chorsaType === 'bank-9999' && r.type === 'buy').reduce((sum, r) => sum + (Number(r.weight) || 0), 0);
    const bankSellWeight = todayPakki.filter(r => r.chorsaType === 'bank-9999' && r.type === 'sell').reduce((sum, r) => sum + (Number(r.weight) || 0), 0);

    // Calculate Today's Gold Deliveries
    let goldBuyFine = 0;
    let goldBuyGross = 0;
    let goldSellFine = 0;
    let goldSellGross = 0;

    todayGoldInvoices.forEach(inv => {
      const isPur = inv.invoiceType === 'purchase';
      const isRet = inv.isReturn === true;
      const tGross = Number(inv.totalGrossWeight) || 0;
      const tFine = Number(inv.totalFineWeight) || 0;

      if (isPur) {
        if (!isRet) {
          goldBuyFine += tFine;
          goldBuyGross += tGross;
        } else {
          goldBuyFine -= tFine;
          goldBuyGross -= tGross;
        }
      } else {
        if (!isRet) {
          goldSellFine += tFine;
          goldSellGross += tGross;
        } else {
          goldSellFine -= tFine;
          goldSellGross -= tGross;
        }
      }
    });

    // Calculate Today's Gold Saudas
    let goldSaudaBuyWeight = 0;
    let goldSaudaSellWeight = 0;

    todayGoldSaudas.forEach(s => {
      const qty = Number(s.originalQuantity || s.quantity) || 0;
      if (s.saudaType === 'purchase') {
        goldSaudaBuyWeight += qty;
      } else if (s.saudaType === 'sales') {
        goldSaudaSellWeight += qty;
      }
    });

    res.status(200).json({
      success: true,
      data: {
        date: targetDate.toISOString().split('T')[0],
        kachi: {
          purchaseWeight: kachiPurchaseWeight,
          purchaseFine: kachiPurchaseFine,
          sellWeight: kachiSellWeight,
          sellFine: kachiSellFine
        },
        exchange: {
          kachiWeight: exchangeKachiWeight,
          kachiFine: exchangeKachiFine,
          badlaWeight: exchangeBadlaWeight,
          givenSilver: exchangeGivenSilver
        },
        chorsa: {
          buyWeight: chorsaBuyWeight,
          sellWeight: chorsaSellWeight,
          stockToday: chorsaStockToday,
          stockYesterday: chorsaStockYesterday
        },
        bank: {
          buyWeight: bankBuyWeight,
          sellWeight: bankSellWeight,
          stockToday: bankStockToday,
          stockYesterday: bankStockYesterday
        },
        cashInHand: {
          today: cashInHandToday,
          yesterday: cashInHandYesterday
        },
        kachiStock: {
          todayPuggas: kachiStockToday.totalPuggas,
          todayFine: kachiStockToday.totalFine,
          yesterdayPuggas: kachiStockYesterday.totalPuggas,
          yesterdayFine: kachiStockYesterday.totalFine
        },
        gold: {
          todayDelivery: {
            buyFine: roundTo2Decimals(goldBuyFine),
            buyGross: roundTo2Decimals(goldBuyGross),
            sellFine: roundTo2Decimals(goldSellFine),
            sellGross: roundTo2Decimals(goldSellGross)
          },
          todaySauda: {
            buyWeight: roundTo2Decimals(goldSaudaBuyWeight),
            sellWeight: roundTo2Decimals(goldSaudaSellWeight)
          },
          stockToday: {
            fineStock: goldStockToday.fineStock,
            kachaGrossStock: goldStockToday.kachaGrossStock,
            kachaFineStock: goldStockToday.kachaFineStock,
            totalHoldingFine: goldStockToday.totalHoldingFine
          },
          stockYesterday: {
            fineStock: goldStockYesterday.fineStock,
            kachaGrossStock: goldStockYesterday.kachaGrossStock,
            kachaFineStock: goldStockYesterday.kachaFineStock,
            totalHoldingFine: goldStockYesterday.totalHoldingFine
          }
        }
      }
    });
  } catch (error) {
    console.error('Error generating dashboard data:', error);
    res.status(500).json({
      success: false,
      message: 'Error generating dashboard data',
      error: error.message
    });
  }
};

module.exports = {
  getDashboard,
  calculateCashInHand
};
