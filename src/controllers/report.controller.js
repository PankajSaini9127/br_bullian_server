const Invoice = require('../models/Invoice.model');
const SalesInvoice = require('../models/SalesInvoice.model');
const Pugga = require('../models/Pugga.model');
const MetalBadla = require('../models/MetalBadla.model');
const PakkiSalePurchase = require('../models/PakkiSalePurchase.model');
const Party = require('../models/Party.model');
const Sauda = require('../models/Sauda.model');
const GoldSauda = require('../models/GoldSauda.model');
const GoldInvoice = require('../models/GoldInvoice.model');
const GoldInvoiceSauda = require('../models/GoldInvoiceSauda.model');
const GoldSaudaCrosscut = require('../models/GoldSaudaCrosscut.model');
const Payment = require('../models/Payment.model');
const InvoiceSauda = require('../models/InvoiceSauda.model');
const Note = require('../models/Note.model');
const SaudaCrosscut = require('../models/SaudaCrosscut.model');
const { roundToHalf } = require('../utils/rounding.util');

// Generate Report Summary Grouped by Party for a Selected Date
const getReportSummary = async (req, res) => {
  try {
    const { date, partyId } = req.query;

    // Default to today if date is not selected
    let targetDateStr;
    if (date) {
      targetDateStr = date;
    } else {
      const offset = 5.5 * 60 * 60 * 1000;
      targetDateStr = new Date(Date.now() + offset).toISOString().split('T')[0];
    }

    const start = new Date(`${targetDateStr}T00:00:00.000Z`);
    const end = new Date(`${targetDateStr}T23:59:59.999Z`);

    const queryFilter = {
      isDeleted: false
    };

    const dateFilter = {
      $gte: start,
      $lte: end
    };

    // 1. Fetch Party List for mapping names
    const parties = await Party.find({ isDeleted: false }).select('partyName').lean();
    const partyMap = {};
    parties.forEach(p => {
      partyMap[p._id.toString()] = p.partyName;
    });

    // 2. Fetch Kachi Purchases (Invoice)
    const purchaseFilter = { ...queryFilter, invoiceDate: dateFilter, isReturn: false };
    if (partyId) purchaseFilter.partyId = partyId;
    const purchases = await Invoice.find(purchaseFilter).lean();
    const purchaseIds = purchases.map(p => p._id);
    const purchasePuggas = await Pugga.find({ invoiceId: { $in: purchaseIds }, isDeleted: false }).lean();
    const purchasePuggaMap = {};
    purchasePuggas.forEach(p => {
      if (!purchasePuggaMap[p.invoiceId.toString()]) {
        purchasePuggaMap[p.invoiceId.toString()] = [];
      }
      purchasePuggaMap[p.invoiceId.toString()].push(p);
    });

    // 3. Fetch Kachi Sales (SalesInvoice)
    const salesFilter = { ...queryFilter, invoiceDate: dateFilter, isReturn: false };
    if (partyId) salesFilter.partyId = partyId;
    const salesInvoices = await SalesInvoice.find(salesFilter).lean();
    const allSalesPaggaIds = salesInvoices.reduce((acc, s) => acc.concat(s.paggaIds || []), []);
    const salesPuggas = await Pugga.find({ _id: { $in: allSalesPaggaIds }, isDeleted: false }).lean();
    const salesPuggaMap = {};
    salesPuggas.forEach(p => {
      salesPuggaMap[p._id.toString()] = p;
    });

    // 4. Fetch Metal Badlas
    const badlaFilter = { ...queryFilter, date: dateFilter };
    if (partyId) badlaFilter.partyId = partyId;
    const badlas = await MetalBadla.find(badlaFilter).lean();
    const allBadlaPuggaIds = badlas.reduce((acc, b) => acc.concat(b.paggaIds || []), []);
    const badlaPuggas = await Pugga.find({ _id: { $in: allBadlaPuggaIds }, isDeleted: false }).lean();
    const badlaPuggaMap = {};
    badlaPuggas.forEach(p => {
      badlaPuggaMap[p._id.toString()] = p;
    });

    // 5. Fetch Pakki Sales/Purchases (Chorsa/Bank)
    const pakkiFilter = { ...queryFilter, date: dateFilter };
    if (partyId) pakkiFilter.partyId = partyId;
    const pakkiRecords = await PakkiSalePurchase.find(pakkiFilter).lean();

    // Map compiled results by partyId (only one entry per party)
    const reportData = {};

    const initializeRow = (pId) => {
      if (!reportData[pId]) {
        reportData[pId] = {
          partyId: pId,
          partyName: partyMap[pId] || 'Unknown Party',
          kachiBuyWeight: 0,
          kachiBuyFine: 0,
          kachiSellWeight: 0,
          kachiSellFine: 0,
          exchangeKachiWeight: 0,
          exchangeKachiFine: 0,
          exchangeBadlaWeight: 0,
          exchangeGivenSilver: 0,
          chorsaBuyWeight: 0,
          chorsaSellWeight: 0,
          bankBuyWeight: 0,
          bankSellWeight: 0
        };
      }
      return pId;
    };

    // Aggregate Kachi Purchases
    purchases.forEach(inv => {
      const pId = inv.partyId.toString();
      const key = initializeRow(pId);
      const items = purchasePuggaMap[inv._id.toString()] || [];
      let weight = items.reduce((sum, item) => sum + (Number(item.weight) || 0), 0);
      let fine = items.reduce((sum, item) => sum + ((Number(item.weight) || 0) * (Number(item.touch) || 0) / 100), 0);
      if (items.length === 0 && (inv.fine || inv.weight)) {
        weight = Number(inv.weight) || Number(inv.fine) || 0;
        fine = Number(inv.fine) || 0;
      }
      reportData[key].kachiBuyWeight += weight;
      reportData[key].kachiBuyFine += fine;
    });

    // Aggregate Kachi Sales
    salesInvoices.forEach(inv => {
      const pId = inv.partyId.toString();
      const key = initializeRow(pId);
      const items = (inv.paggaIds || []).map(id => salesPuggaMap[id.toString()]).filter(Boolean);
      let weight = items.reduce((sum, item) => sum + (Number(item.weight) || 0), 0);
      let fine = items.reduce((sum, item) => sum + ((Number(item.weight) || 0) * (Number(item.touch) || 0) / 100), 0);
      if (items.length === 0 && (inv.fine || inv.weight)) {
        weight = Number(inv.weight) || Number(inv.fine) || 0;
        fine = Number(inv.fine) || 0;
      }
      reportData[key].kachiSellWeight += weight;
      reportData[key].kachiSellFine += fine;
    });

    // Aggregate Metal Badla (Exchange)
    badlas.forEach(b => {
      const pId = b.partyId.toString();
      const key = initializeRow(pId);
      const items = (b.paggaIds || []).map(id => badlaPuggaMap[id.toString()]).filter(Boolean);
      const kachiWeight = items.reduce((sum, item) => sum + (Number(item.weight) || 0), 0);
      
      reportData[key].exchangeKachiWeight += kachiWeight;
      reportData[key].exchangeKachiFine += Number(b.totalFine) || 0;
      reportData[key].exchangeBadlaWeight += Number(b.requiredSilver) || 0; // requiredSilver is already palta weight
      reportData[key].exchangeGivenSilver += Number(b.givenSilver) || 0;
    });

    // Aggregate Pakki records
    pakkiRecords.forEach(r => {
      const pId = r.partyId.toString();
      const key = initializeRow(pId);
      const weight = Number(r.weight) || 0;
      if (r.chorsaType === 'bank-9999') {
        if (r.type === 'buy') reportData[key].bankBuyWeight += weight;
        else reportData[key].bankSellWeight += weight;
      } else {
        if (r.type === 'buy') reportData[key].chorsaBuyWeight += weight;
        else reportData[key].chorsaSellWeight += weight;
      }
    });

    // Transform map to sorted list (alphabetically by party name)
    const records = Object.values(reportData).sort((a, b) => a.partyName.localeCompare(b.partyName));

    res.status(200).json({
      success: true,
      data: {
        date: targetDateStr,
        records,
        partyTotals: records // Same since it's already grouped by party for that date
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error generating report summary',
      error: error.message
    });
  }
};

// Daily stock report: aggregates Kachi fine, Chorsa, Bank per day
const getDailyStockReport = async (req, res) => {
  try {
    const { start, end } = req.query;
    const startDate = start ? new Date(start) : new Date();
    const endDate = end ? new Date(end) : new Date();
    startDate.setHours(0,0,0,0);
    endDate.setHours(23,59,59,999);

    // Kachi stock (unsold) up to endDate
    const purchases = await Invoice.find({ isDeleted: false, isReturn: false, invoiceDate: { $lte: endDate } })
      .select('_id invoiceDate')
      .lean();
    const purchaseIds = purchases.map(p => p._id);
    const badlas = await MetalBadla.find({ isDeleted: false, date: { $lte: endDate } })
      .select('paggaIds date')
      .lean();
    const badlaPuggaIds = badlas.flatMap(b => b.paggaIds || []);
    const createdPuggas = await Pugga.find({
      isDeleted: false,
      $or: [
        { invoiceId: { $in: purchaseIds } },
        { _id: { $in: badlaPuggaIds } }
      ]
    }).lean();

    const salesInvoices = await SalesInvoice.find({ isDeleted: false, isReturn: false, invoiceDate: { $lte: endDate } })
      .select('paggaIds')
      .lean();
    const soldPuggaIds = new Set(salesInvoices.flatMap(si => si.paggaIds || []).map(id => id.toString()));

    const returnInvoices = await Invoice.find({ isDeleted: false, isReturn: true, invoiceDate: { $lte: endDate } })
      .select('_id')
      .lean();
    const returnInvoiceIds = new Set(returnInvoices.map(r => r._id.toString()));

    const remainingPuggas = createdPuggas.filter(p => {
      if (soldPuggaIds.has(p._id.toString())) return false;
      if (p.isPurchaseReturn) {
        if (!p.returnInvoiceId || returnInvoiceIds.has(p.returnInvoiceId.toString())) return false;
      } else if (p.returnInvoiceId && returnInvoiceIds.has(p.returnInvoiceId.toString())) {
        return false;
      }
      return true;
    });

    const kachiEntries = remainingPuggas.map(p => {
      let entryDate = p.createdAt;
      if (p.invoiceId) {
        const inv = purchases.find(i => i._id.toString() === p.invoiceId.toString());
        if (inv && inv.invoiceDate) entryDate = inv.invoiceDate;
      } else if (badlaPuggaIds.includes(p._id)) {
        const mb = badlas.find(b => (b.paggaIds || []).some(id => id.toString() === p._id.toString()));
        if (mb && mb.date) entryDate = mb.date;
      }
      const fine = roundToHalf((Number(p.weight) * Number(p.touch)) / 100);
      return { date: entryDate, fine };
    });

    const kachiMap = {};
    kachiEntries.forEach(e => {
      const ds = new Date(e.date).toISOString().split('T')[0];
      kachiMap[ds] = (kachiMap[ds] || 0) + e.fine;
    });

    // Pakki records (Chorsa / Bank)
    const pakkiFilter = { isDeleted: false, date: { $gte: startDate, $lte: endDate } };
    const pakkiRecords = await PakkiSalePurchase.find(pakkiFilter).lean();
    const pakkiMap = {};
    pakkiRecords.forEach(r => {
      const ds = new Date(r.date).toISOString().split('T')[0];
      if (!pakkiMap[ds]) pakkiMap[ds] = { chorsa: 0, bank: 0 };
      const w = Number(r.weight) || 0;
      if (r.chorsaType === 'bank-9999') {
        pakkiMap[ds].bank += r.type === 'buy' ? w : -w;
      } else {
        pakkiMap[ds].chorsa += r.type === 'buy' ? w : -w;
      }
    });

    const allDates = new Set([...Object.keys(kachiMap), ...Object.keys(pakkiMap)]);
    const report = Array.from(allDates).sort().map(ds => ({
      date: ds,
      kachiFine: kachiMap[ds] || 0,
      chorsaStock: (pakkiMap[ds] && pakkiMap[ds].chorsa) || 0,
      bankStock: (pakkiMap[ds] && pakkiMap[ds].bank) || 0
    }));

    res.status(200).json({ success: true, data: report });
  } catch (error) {
    console.error('Error generating daily stock report:', error);
    res.status(500).json({ success: false, message: 'Error generating daily stock report', error: error.message });
  }
};

// Party-wise consolidated report: Exactly matching Party Ledger calculations
const getPartyWiseReport = async (req, res) => {
  try {
    // 1. Fetch all active parties
    const parties = await Party.find({ isDeleted: false, isActive: { $ne: false } })
      .select('_id partyName contactNo openingBalance openingBalanceType openingGoldBalance openingGoldBalanceType')
      .sort({ partyName: 1 })
      .lean();

    const partyIds = parties.map(p => p._id);

    // 2. Fetch all related collections in parallel
    const [
      incomingInvoices,
      salesInvoices,
      pakkiRecords,
      saudaCuts,
      goldInvoices,
      goldSaudaCuts,
      payments,
      notes,
      crossCuts,
      goldCrossCuts,
      allPuggas,
      pendingSaudas,
      pendingGoldSaudas
    ] = await Promise.all([
      Invoice.find({ partyId: { $in: partyIds }, isDeleted: false, isMetalPalta: { $ne: true } })
        .select('_id partyId isReturn amount fine weight invoiceDate')
        .lean(),
      SalesInvoice.find({ partyId: { $in: partyIds }, isDeleted: false })
        .populate('paggaIds', 'weight touch')
        .select('_id partyId isReturn amount fine weight invoiceDate paggaIds')
        .lean(),
      PakkiSalePurchase.find({ partyId: { $in: partyIds }, isDeleted: false })
        .select('_id partyId type amount weight chorsaType date')
        .lean(),
      InvoiceSauda.find({ isDeleted: false })
        .populate('saudaId', 'rate isBhavCut')
        .lean(),
      GoldInvoice.find({ partyId: { $in: partyIds }, isDeleted: false })
        .select('_id partyId invoiceType isReturn totalAmount totalFineWeight rate ratePer invoiceDate')
        .lean(),
      GoldInvoiceSauda.find({ isDeleted: false })
        .populate('saudaId', 'rate ratePer isBhavCut')
        .lean(),
      Payment.find({
        partyId: { $in: partyIds },
        isDeleted: false,
        $or: [{ noteId: null }, { noteId: { $exists: false } }]
      })
        .select('partyId paymentType amount')
        .lean(),
      Note.find({ partyId: { $in: partyIds }, isDeleted: false })
        .select('partyId noteType amount fine')
        .lean(),
      SaudaCrosscut.find({ isDeleted: false })
        .populate('sourceSaudaId', 'partyId')
        .populate('targetSaudaId', 'partyId')
        .lean(),
      GoldSaudaCrosscut.find({ isDeleted: false })
        .populate('sourceSaudaId', 'partyId')
        .populate('targetSaudaId', 'partyId')
        .lean(),
      Pugga.find({ isDeleted: false })
        .select('_id invoiceId weight touch')
        .lean(),
      Sauda.find({
        partyId: { $in: partyIds },
        status: { $in: ['pending', 'partial', 'cross'] },
        isDeleted: false
      })
        .select('partyId quantity delivered crossQuantity rate saudaType saudaCategory saudaNo saudaDate')
        .lean(),
      GoldSauda.find({
        partyId: { $in: partyIds },
        status: { $in: ['pending', 'partial', 'cross'] },
        isDeleted: false
      })
        .select('partyId quantity delivered crossQuantity rate saudaType goldCategory saudaNo saudaDate ratePer')
        .lean(),
    ]);

    // Index puggas by invoice and by id
    const puggasByInvoice = {};
    const puggaById = {};
    allPuggas.forEach(p => {
      puggaById[p._id.toString()] = p;
      if (p.invoiceId) {
        const invId = p.invoiceId.toString();
        if (!puggasByInvoice[invId]) puggasByInvoice[invId] = [];
        puggasByInvoice[invId].push(p);
      }
    });

    // Index silver sauda cuts by invoiceId
    // Note: Do not filter out !c.saudaId because uncut fine calculation needs all cut fine deducted
    const cutsByInvoice = {};
    saudaCuts.forEach(c => {
      if (!c.invoiceId) return;
      const invId = c.invoiceId.toString();
      if (!cutsByInvoice[invId]) cutsByInvoice[invId] = [];
      cutsByInvoice[invId].push(c);
    });

    // Index gold sauda cuts by invoiceId
    const goldCutsByInvoice = {};
    goldSaudaCuts.forEach(c => {
      if (!c.invoiceId) return;
      const invId = c.invoiceId.toString();
      if (!goldCutsByInvoice[invId]) goldCutsByInvoice[invId] = [];
      goldCutsByInvoice[invId].push(c);
    });

    const getCutsAmount = (cuts) => {
      return cuts.reduce((sum, c) => {
        if (!c.saudaId) return sum;
        return sum + Math.trunc(((c.fine || 0) * (c.saudaId.rate || 0)) / 1000);
      }, 0);
    };

    const getGoldCutsAmount = (cuts) => {
      return cuts.reduce((sum, c) => {
        if (!c.saudaId) return sum;
        const ratePer = c.saudaId.ratePer || 10;
        return sum + Math.round(((c.fine || 0) * (c.saudaId.rate || 0)) / ratePer);
      }, 0);
    };

    const getCutsFine = (cuts) => {
      return cuts.reduce((sum, c) => sum + (Number(c.fine) || 0), 0);
    };

    // Index pending saudas by partyId (Silver and Gold)
    const pendingSaudasByParty = {};
    (pendingSaudas || []).forEach(s => {
      const pid = s.partyId?.toString();
      if (!pid) return;
      const qty = parseFloat(s.quantity) || 0;
      const delivered = parseFloat(s.delivered) || 0;
      const crossQty = parseFloat(s.crossQuantity) || 0;
      if ((qty - delivered - crossQty) <= 0.001) return;
      if (!pendingSaudasByParty[pid]) pendingSaudasByParty[pid] = [];
      pendingSaudasByParty[pid].push({
        ...s,
        isGold: false,
        ratePer: 1000,
        saudaCategory: s.saudaCategory || 'kachi'
      });
    });

    (pendingGoldSaudas || []).forEach(s => {
      const pid = s.partyId?.toString();
      if (!pid) return;
      const qty = parseFloat(s.quantity) || 0;
      const delivered = parseFloat(s.delivered) || 0;
      const crossQty = parseFloat(s.crossQuantity) || 0;
      if ((qty - delivered - crossQty) <= 0.001) return;
      if (!pendingSaudasByParty[pid]) pendingSaudasByParty[pid] = [];
      pendingSaudasByParty[pid].push({
        ...s,
        isGold: true,
        ratePer: s.ratePer || 10,
        goldCategory: s.goldCategory || 'fine',
        saudaCategory: s.goldCategory || 'fine'
      });
    });

    // Initialize party map
    const partyMap = {};
    parties.forEach(p => {
      const pid = p._id.toString();
      const rawOpening = Math.abs(Math.trunc(p.openingBalance || 0));
      const openingBalanceType = p.openingBalanceType || (Number(p.openingBalance) < 0 ? 'dena' : 'lena');
      const isDena = openingBalanceType === 'dena';
      const openingDebit = (rawOpening > 0 && isDena) ? rawOpening : 0;
      const openingCredit = (rawOpening > 0 && !isDena) ? rawOpening : 0;

      const rawOpeningGold = Number(p.openingGoldBalance) || 0;
      const isGoldDena = p.openingGoldBalanceType === 'dena';

      partyMap[pid] = {
        partyId: p._id,
        partyName: p.partyName,
        openingDebit,
        openingCredit,
        totalDebit: openingDebit,
        totalCredit: openingCredit,
        kachiJama: 0,
        kachiLeni: 0,
        chorsaJama: 0,
        chorsaLeni: 0,
        bankJama: 0,
        bankLeni: 0,
        goldJama: (rawOpeningGold > 0 && isGoldDena) ? rawOpeningGold : 0,
        goldLeni: (rawOpeningGold > 0 && !isGoldDena) ? rawOpeningGold : 0,
      };
    });

    // 1. Process Incoming Invoices (Purchases) - matches PartyLedger (uses saudaCuts amount)
    incomingInvoices.forEach(inv => {
      const pid = inv.partyId?.toString();
      if (!partyMap[pid]) return;
      const cuts = cutsByInvoice[inv._id.toString()] || [];
      const amt = getCutsAmount(cuts);
      if (inv.isReturn) {
        partyMap[pid].totalCredit += amt; // Purchase Return = Credit
      } else {
        partyMap[pid].totalDebit += amt; // Purchase = Debit
      }

      // Fine calculations (matches computePartyFineSummary)
      const puggas = puggasByInvoice[inv._id.toString()] || [];
      const totalFine = puggas.length > 0
        ? puggas.reduce((sum, p) => sum + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0)
        : (Number(inv.fine) || Number(inv.weight) || 0);
      const cutFine = getCutsFine(cuts);
      const uncutFine = roundToHalf(Math.max(0, totalFine - cutFine));
      if (uncutFine > 0) {
        if (inv.isReturn) {
          partyMap[pid].kachiLeni += uncutFine;
        } else {
          partyMap[pid].kachiJama += uncutFine;
        }
      }
    });

    // 2. Process Sales Invoices - matches PartyLedger (uses saudaCuts amount)
    salesInvoices.forEach(si => {
      const pid = si.partyId?.toString();
      if (!partyMap[pid]) return;
      const cuts = cutsByInvoice[si._id.toString()] || [];
      const amt = getCutsAmount(cuts);
      if (si.isReturn) {
        partyMap[pid].totalDebit += amt; // Sales Return = Debit
      } else {
        partyMap[pid].totalCredit += amt; // Sales = Credit
      }

      // Fine calculations (matches computePartyFineSummary)
      const puggas = si.paggaIds || [];
      const totalFine = puggas.length > 0
        ? puggas.reduce((sum, p) => sum + roundToHalf((Number(p.weight) * Number(p.touch)) / 100), 0)
        : (Number(si.fine) || Number(si.weight) || 0);
      const cutFine = getCutsFine(cuts);
      const uncutFine = roundToHalf(Math.max(0, totalFine - cutFine));
      if (uncutFine > 0) {
        if (si.isReturn) {
          partyMap[pid].kachiJama += uncutFine;
        } else {
          partyMap[pid].kachiLeni += uncutFine;
        }
      }
    });

    // 3. Process Pakki Records (Chorsa & Bank) - matches PartyLedger (uses saudaCuts amount)
    pakkiRecords.forEach(pr => {
      const pid = pr.partyId?.toString();
      if (!partyMap[pid]) return;
      const cuts = cutsByInvoice[pr._id.toString()] || [];
      const amt = getCutsAmount(cuts);
      if (pr.type === 'buy') {
        partyMap[pid].totalDebit += amt;
      } else {
        partyMap[pid].totalCredit += amt;
      }

      // Fine calculations
      const totalFine = Number(pr.weight) || 0;
      const cutFine = getCutsFine(cuts);
      const uncutFine = roundToHalf(Math.max(0, totalFine - cutFine));
      if (uncutFine > 0) {
        const isBuy = pr.type === 'buy';
        if (pr.chorsaType === 'bank-9999') {
          if (isBuy) partyMap[pid].bankJama += uncutFine;
          else partyMap[pid].bankLeni += uncutFine;
        } else {
          if (isBuy) partyMap[pid].chorsaJama += uncutFine;
          else partyMap[pid].chorsaLeni += uncutFine;
        }
      }
    });

    // 3b. Process Gold Invoices (Purchase & Sales + Returns) - matches PartyLedger
    goldInvoices.forEach(gInv => {
      const pid = gInv.partyId?.toString();
      if (!partyMap[pid]) return;
      const cuts = goldCutsByInvoice[gInv._id.toString()] || [];
      const cutsAmount = getGoldCutsAmount(cuts);
      let amount = Number(gInv.totalAmount) || cutsAmount || 0;
      if (amount === 0 && gInv.rate > 0 && gInv.totalFineWeight > 0) {
        amount = Math.round((gInv.totalFineWeight * gInv.rate) / (gInv.ratePer || 10));
      }
      const amt = Math.trunc(Math.round(amount));
      const isPur = gInv.invoiceType === 'purchase';
      const isRet = gInv.isReturn === true;

      if (isPur) {
        if (isRet) partyMap[pid].totalCredit += amt; // Gold Purchase Return = Credit
        else partyMap[pid].totalDebit += amt; // Gold Purchase = Debit
      } else {
        if (isRet) partyMap[pid].totalDebit += amt; // Gold Sales Return = Debit
        else partyMap[pid].totalCredit += amt; // Gold Sales = Credit
      }

      // Gold Fine calculations (matches computePartyFineSummary)
      const totalFine = Number(gInv.totalFineWeight) || 0;
      const cutFine = getCutsFine(cuts);
      const uncutFine = Math.round(Math.max(0, totalFine - cutFine) * 100) / 100;
      if (uncutFine > 0) {
        const direction = isPur ? (isRet ? 'leni' : 'jama') : (isRet ? 'jama' : 'leni');
        if (direction === 'jama') partyMap[pid].goldJama += uncutFine;
        else partyMap[pid].goldLeni += uncutFine;
      }
    });

    // 4. Process Payments
    payments.forEach(pay => {
      const pid = pay.partyId?.toString();
      if (!partyMap[pid]) return;
      const amt = Math.trunc(pay.amount || 0);
      if (pay.paymentType === 'incoming') {
        partyMap[pid].totalDebit += amt; // Incoming Payment = Debit
      } else if (pay.paymentType === 'outgoing') {
        partyMap[pid].totalCredit += amt; // Outgoing Payment = Credit
      }
    });

    // 5. Process Credit & Debit Notes
    notes.forEach(note => {
      const pid = note.partyId?.toString();
      if (!partyMap[pid]) return;
      const amt = Math.trunc(note.amount || 0);
      if (note.noteType === 'debit') {
        partyMap[pid].totalDebit += amt; // Debit Note = Debit
      } else if (note.noteType === 'credit') {
        partyMap[pid].totalCredit += amt; // Credit Note = Credit
      }
    });

    // 6. Process Silver & Gold Cross Cuts (grouped by party + targetSaudaId, deduplicated when same party!)
    // Matches fetchPartyLedgerData in party.controller.js exactly
    const processCrossCutList = (list) => {
      const byPartyAndTarget = {};
      (list || []).forEach(cc => {
        if (!cc.targetSaudaId || !cc.sourceSaudaId) return;
        const targetId = cc.targetSaudaId._id.toString();
        const involvedPids = new Set();
        if (cc.sourceSaudaId.partyId) involvedPids.add(cc.sourceSaudaId.partyId.toString());
        if (cc.targetSaudaId.partyId) involvedPids.add(cc.targetSaudaId.partyId.toString());

        involvedPids.forEach(pid => {
          if (!partyMap[pid]) return;
          const groupKey = `${pid}_${targetId}`;
          if (!byPartyAndTarget[groupKey]) {
            byPartyAndTarget[groupKey] = { pid, totalProfitLoss: 0 };
          }
          byPartyAndTarget[groupKey].totalProfitLoss += (Number(cc.profitLoss) || 0);
        });
      });

      Object.values(byPartyAndTarget).forEach(({ pid, totalProfitLoss }) => {
        const amt = Math.abs(Math.trunc(totalProfitLoss));
        if (totalProfitLoss >= 0) {
          partyMap[pid].totalCredit += amt;
        } else {
          partyMap[pid].totalDebit += amt;
        }
      });
    };

    processCrossCutList(crossCuts);
    processCrossCutList(goldCrossCuts);

    // Grand Totals
    let grandTotalLena = 0;
    let grandTotalDena = 0;
    let grandTotalKachiJama = 0;
    let grandTotalKachiLeni = 0;
    let grandTotalChorsaJama = 0;
    let grandTotalChorsaLeni = 0;
    let grandTotalPurchasePendingQty = 0;
    let grandTotalPurchasePendingVal = 0;
    let grandTotalSalesPendingQty = 0;
    let grandTotalSalesPendingVal = 0;
    let totalPartiesWithPendingDelivery = 0;

    const rows = parties.map(p => {
      const stat = partyMap[p._id.toString()];

      // Ledger net balance: totalDebit - totalCredit
      // If balance < 0 (Credit > Debit): Party se LENA HAI!
      // If balance > 0 (Debit > Credit): Party ko DENA HAI!
      const net = stat.totalDebit - stat.totalCredit;
      const isLena = net < 0;
      const isDena = net > 0;
      const netAmount = Math.abs(net);

      const lenaAmount = isLena ? netAmount : 0;
      const denaAmount = isDena ? netAmount : 0;
      const status = isLena ? 'lena' : isDena ? 'dena' : 'clear';

      grandTotalLena += lenaAmount;
      grandTotalDena += denaAmount;

      // Fine net calculations
      const kachiNet = parseFloat((stat.kachiJama - stat.kachiLeni).toFixed(2));
      const chorsaNet = parseFloat((stat.chorsaJama - stat.chorsaLeni).toFixed(2));
      const bankNet = parseFloat((stat.bankJama - stat.bankLeni).toFixed(2));
      const goldNet = parseFloat((stat.goldJama - stat.goldLeni).toFixed(2));

      grandTotalKachiJama += stat.kachiJama;
      grandTotalKachiLeni += stat.kachiLeni;
      grandTotalChorsaJama += stat.chorsaJama;
      grandTotalChorsaLeni += stat.chorsaLeni;

      // Pending Delivery calculations
      const pSaudas = pendingSaudasByParty[p._id.toString()] || [];
      let pQty = 0;
      let pVal = 0;
      let sQty = 0;
      let sVal = 0;

      const catMap = {
        'kachi': { key: 'kachi', label: 'Kachi Fine', pQty: 0, pVal: 0, sQty: 0, sVal: 0, count: 0, isGold: false },
        'chorsa-999': { key: 'chorsa-999', label: 'Chorsa 999', pQty: 0, pVal: 0, sQty: 0, sVal: 0, count: 0, isGold: false },
        'bank-9999': { key: 'bank-9999', label: 'Bank 9999', pQty: 0, pVal: 0, sQty: 0, sVal: 0, count: 0, isGold: false },
        'fine': { key: 'fine', label: 'Gold Fine 99.50', pQty: 0, pVal: 0, sQty: 0, sVal: 0, count: 0, isGold: true },
        'kacha': { key: 'kacha', label: 'Gold Kacha', pQty: 0, pVal: 0, sQty: 0, sVal: 0, count: 0, isGold: true }
      };

      pSaudas.forEach(s => {
        const qty = parseFloat(s.quantity) || 0;
        const delivered = parseFloat(s.delivered) || 0;
        const crossQty = parseFloat(s.crossQuantity) || 0;
        const pending = Math.max(0, qty - delivered - crossQty);
        const rate = parseFloat(s.rate) || 0;
        const isGold = !!s.isGold;
        const cKey = isGold ? (s.goldCategory || 'fine') : (s.saudaCategory || 'kachi');
        if (!catMap[cKey]) {
          catMap[cKey] = { key: cKey, label: isGold ? (cKey === 'kacha' ? 'Gold Kacha' : 'Gold Fine 99.50') : cKey, pQty: 0, pVal: 0, sQty: 0, sVal: 0, count: 0, isGold };
        }
        catMap[cKey].count += 1;
        if (s.saudaType === 'purchase') {
          pQty += pending;
          pVal += (pending * rate);
          catMap[cKey].pQty += pending;
          catMap[cKey].pVal += (pending * rate);
        } else if (s.saudaType === 'sales') {
          sQty += pending;
          sVal += (pending * rate);
          catMap[cKey].sQty += pending;
          catMap[cKey].sVal += (pending * rate);
        }
      });

      const pAvg = pQty > 0 ? Math.round(pVal / pQty) : 0;
      const sAvg = sQty > 0 ? Math.round(sVal / sQty) : 0;
      const netPending = parseFloat((pQty - sQty).toFixed(2));
      const absNet = Math.abs(netPending);
      const netAvg = netPending > 0 ? pAvg : (netPending < 0 ? sAvg : 0);
      const deliveryStatus = netPending > 0 ? 'leni' : (netPending < 0 ? 'deni' : 'clear');

      if (pQty > 0 || sQty > 0) {
        totalPartiesWithPendingDelivery++;
      }
      grandTotalPurchasePendingQty += pQty;
      grandTotalPurchasePendingVal += pVal;
      grandTotalSalesPendingQty += sQty;
      grandTotalSalesPendingVal += sVal;

      const deliveryCategories = Object.values(catMap).filter(c => c.count > 0).map(c => {
        const cpAvg = c.pQty > 0 ? Math.round(c.pVal / c.pQty) : 0;
        const csAvg = c.sQty > 0 ? Math.round(c.sVal / c.sQty) : 0;
        const cNet = parseFloat((c.pQty - c.sQty).toFixed(2));
        const divisor = c.isGold ? 10 : 1000;
        return {
          key: c.key,
          label: c.label,
          isGold: c.isGold,
          pQty: parseFloat(c.pQty.toFixed(2)),
          pAvg: cpAvg,
          pAmt: Math.round(c.pVal / divisor),
          sQty: parseFloat(c.sQty.toFixed(2)),
          sAvg: csAvg,
          sAmt: Math.round(c.sVal / divisor),
          netQty: cNet,
          absNet: Math.abs(cNet),
          netAvg: cNet > 0 ? cpAvg : (cNet < 0 ? csAvg : 0),
          status: cNet > 0 ? 'leni' : (cNet < 0 ? 'deni' : 'clear'),
          count: c.count
        };
      });

      const purchaseTotalAmount = deliveryCategories.reduce((sum, c) => sum + (c.pAmt || 0), 0);
      const salesTotalAmount = deliveryCategories.reduce((sum, c) => sum + (c.sAmt || 0), 0);

      return {
        partyId: p._id,
        partyName: p.partyName,
        contactNo: p.contactNo,
        payment: {
          lena: lenaAmount,
          dena: denaAmount,
          totalDebit: stat.totalDebit,
          totalCredit: stat.totalCredit,
          netBalance: net,
          status, // 'lena' | 'dena' | 'clear'
          netAmount,
        },
        fine: {
          kachi: {
            jamaFine: parseFloat(stat.kachiJama.toFixed(2)),
            leniFine: parseFloat(stat.kachiLeni.toFixed(2)),
            netFine: kachiNet,
            status: kachiNet > 0 ? 'deni' : kachiNet < 0 ? 'leni' : 'clear',
            absNet: Math.abs(kachiNet),
          },
          chorsa999: {
            jamaFine: parseFloat(stat.chorsaJama.toFixed(2)),
            leniFine: parseFloat(stat.chorsaLeni.toFixed(2)),
            netFine: chorsaNet,
            status: chorsaNet > 0 ? 'deni' : chorsaNet < 0 ? 'leni' : 'clear',
            absNet: Math.abs(chorsaNet),
          },
          bank9999: {
            jamaFine: parseFloat(stat.bankJama.toFixed(2)),
            leniFine: parseFloat(stat.bankLeni.toFixed(2)),
            netFine: bankNet,
            status: bankNet > 0 ? 'deni' : bankNet < 0 ? 'leni' : 'clear',
            absNet: Math.abs(bankNet),
          },
          goldFine: {
            jamaFine: parseFloat(stat.goldJama.toFixed(2)),
            leniFine: parseFloat(stat.goldLeni.toFixed(2)),
            netFine: goldNet,
            status: goldNet > 0 ? 'deni' : goldNet < 0 ? 'leni' : 'clear',
            absNet: Math.abs(goldNet),
          },
          totalNetFine: parseFloat((kachiNet + chorsaNet + bankNet).toFixed(2)),
        },
        pendingDelivery: {
          purchaseQty: parseFloat(pQty.toFixed(2)),
          purchaseAvgRate: pAvg,
          purchaseTotalAmount,
          salesQty: parseFloat(sQty.toFixed(2)),
          salesAvgRate: sAvg,
          salesTotalAmount,
          netQty: netPending,
          absNetQty: absNet,
          netAvgRate: netAvg,
          status: deliveryStatus, // 'leni' | 'deni' | 'clear'
          deliveryStatus, // alias for client compatibility
          hasPending: (pQty > 0 || sQty > 0),
          totalSaudasCount: pSaudas.length,
          categories: deliveryCategories,
          saudas: pSaudas.map(s => {
            const sqty = parseFloat(s.quantity) || 0;
            const sdel = parseFloat(s.delivered) || 0;
            const scross = parseFloat(s.crossQuantity) || 0;
            const spend = Math.max(0, sqty - sdel - scross);
            return {
              _id: s._id,
              saudaNo: s.saudaNo,
              saudaDate: s.saudaDate,
              quantity: sqty,
              delivered: sdel,
              crossQuantity: scross,
              pendingQty: spend,
              rate: parseFloat(s.rate) || 0,
              ratePer: s.ratePer || (s.isGold ? 10 : 1000),
              saudaType: s.saudaType,
              saudaCategory: s.saudaCategory || (s.isGold ? 'fine' : 'kachi'),
              goldCategory: s.goldCategory,
              isGold: !!s.isGold
            };
          }),
        },
      };
    });

    res.status(200).json({
      success: true,
      data: {
        summary: {
          totalParties: parties.length,
          grandTotalLena: Math.round(grandTotalLena),
          grandTotalDena: Math.round(grandTotalDena),
          grandNetPayment: Math.round(grandTotalLena - grandTotalDena),
          kachi: {
            totalJama: roundToHalf(grandTotalKachiJama),
            totalLeni: roundToHalf(grandTotalKachiLeni),
            net: roundToHalf(grandTotalKachiJama - grandTotalKachiLeni),
          },
          chorsa999: {
            totalJama: roundToHalf(grandTotalChorsaJama),
            totalLeni: roundToHalf(grandTotalChorsaLeni),
            net: roundToHalf(grandTotalChorsaJama - grandTotalChorsaLeni),
          },
          pendingDelivery: {
            totalPurchaseQty: roundToHalf(grandTotalPurchasePendingQty),
            purchaseAvgRate: grandTotalPurchasePendingQty > 0 ? Math.round(grandTotalPurchasePendingVal / grandTotalPurchasePendingQty) : 0,
            totalSalesQty: roundToHalf(grandTotalSalesPendingQty),
            salesAvgRate: grandTotalSalesPendingQty > 0 ? Math.round(grandTotalSalesPendingVal / grandTotalSalesPendingQty) : 0,
            netQty: roundToHalf(grandTotalPurchasePendingQty - grandTotalSalesPendingQty),
            totalPartiesWithPending: totalPartiesWithPendingDelivery,
          },
        },
        parties: rows,
      },
    });
  } catch (error) {
    console.error('Get Party Wise Report Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error generating party-wise report',
      error: error.message,
    });
  }
};

module.exports = {
  getReportSummary,
  getDailyStockReport,
  getPartyWiseReport,
};
