const GoldPalta = require('../models/GoldPalta.model');
const Party = require('../models/Party.model');
const { generateGoldPaltaNo, roundTo2Decimals } = require('../utils/goldGenerators');

const calculatePaltaValues = ({ grossWeight, testedPurity, tukde, receivedFine, rate, ratePer = 10, settlementType }) => {
  const cleanGross = roundTo2Decimals(grossWeight);
  const cleanTested = roundTo2Decimals(testedPurity);
  const cleanTukde = Number(tukde) || 0;

  // Final Purity: e.g. 94.80 + (30 / 100) = 95.10
  const finalPurity = cleanTested > 0 ? roundTo2Decimals(cleanTested + (cleanTukde / 100)) : 0;
  // Expected Fine: (grossWeight * finalPurity) / 100
  const expectedFine = finalPurity > 0 ? roundTo2Decimals((cleanGross * finalPurity) / 100) : 0;

  let cleanReceived = 0;
  let fineDifference = 0;
  let differenceType = 'exact';
  let cashAmount = 0;
  let cashAction = 'none';
  let accountGoldWeight = 0;
  let accountGoldDirection = 'none';

  if (receivedFine !== undefined && receivedFine !== null && receivedFine !== '') {
    cleanReceived = roundTo2Decimals(receivedFine);
    fineDifference = roundTo2Decimals(cleanReceived - expectedFine);

    if (fineDifference < 0) {
      differenceType = 'shortage'; // सोना कम आया
      const shortageGrams = Math.abs(fineDifference);

      if (settlementType === 'cash' || settlementType === 'both') {
        const ratePerGram = Number(rate) / (Number(ratePer) || 10);
        cashAmount = roundTo2Decimals(shortageGrams * ratePerGram);
        cashAction = 'received'; // भाव काटकर कैश लिया (Refiner pays us cash)
      }
      if (settlementType === 'account_gold' || settlementType === 'both') {
        accountGoldWeight = shortageGrams;
        accountGoldDirection = 'lena'; // खाते में गोल्ड लेना जोड़ा
      }
    } else if (fineDifference > 0) {
      differenceType = 'excess'; // सोना ज्यादा आया
      const excessGrams = fineDifference;

      if (settlementType === 'cash' || settlementType === 'both') {
        const ratePerGram = Number(rate) / (Number(ratePer) || 10);
        cashAmount = roundTo2Decimals(excessGrams * ratePerGram);
        cashAction = 'paid'; // ज्यादा आया तो कैश दिया (We pay refiner cash)
      }
      if (settlementType === 'account_gold' || settlementType === 'both') {
        accountGoldWeight = excessGrams;
        accountGoldDirection = 'dena'; // खाते में गोल्ड देना जोड़ा
      }
    } else {
      differenceType = 'exact'; // बराबर
    }
  }

  return {
    cleanGross,
    cleanTested,
    cleanTukde,
    finalPurity,
    expectedFine,
    cleanReceived,
    fineDifference,
    differenceType,
    cashAmount,
    cashAction,
    accountGoldWeight,
    accountGoldDirection
  };
};

const createGoldPalta = async (req, res) => {
  try {
    const {
      partyId,
      date,
      grossWeight,
      estimatedPurity = 0,
      kachaItems = [],
      testedPurity = 0,
      tukde = 0,
      receivedDate,
      receivedFine,
      settlementType = 'none',
      rate = 0,
      ratePer = 10,
      cashStatus = 'pending',
      remarks
    } = req.body;

    if (!partyId || !date || !grossWeight) {
      return res.status(400).json({
        success: false,
        message: 'Refiner Party, Date, and Gross Weight are required'
      });
    }

    const paltaNo = await generateGoldPaltaNo();

    const calcs = calculatePaltaValues({
      grossWeight,
      testedPurity,
      tukde,
      receivedFine,
      rate,
      ratePer,
      settlementType
    });

    const isCompleted = Boolean(receivedFine !== undefined && receivedFine !== null && receivedFine !== '');

    const palta = await GoldPalta.create({
      paltaNo,
      partyId,
      date: new Date(date),
      grossWeight: calcs.cleanGross,
      estimatedPurity: roundTo2Decimals(estimatedPurity),
      estimatedFine: roundTo2Decimals((calcs.cleanGross * Number(estimatedPurity)) / 100),
      kachaItems: Array.isArray(kachaItems) ? kachaItems.map((item, idx) => ({
        serialNo: Number(item.serialNo) || (idx + 1),
        itemName: item.itemName || `Item ${idx + 1}`,
        weight: roundTo2Decimals(item.weight),
        purity: roundTo2Decimals(item.purity),
        fine: roundTo2Decimals((Number(item.weight) * Number(item.purity)) / 100),
        remark: item.remark || ''
      })) : [],
      testedPurity: calcs.cleanTested,
      tukde: calcs.cleanTukde,
      finalPurity: calcs.finalPurity,
      expectedFine: calcs.expectedFine,
      receivedDate: receivedDate ? new Date(receivedDate) : (isCompleted ? new Date(date) : null),
      receivedFine: isCompleted ? calcs.cleanReceived : 0,
      fineDifference: isCompleted ? calcs.fineDifference : 0,
      differenceType: isCompleted ? calcs.differenceType : 'exact',
      settlementType: isCompleted ? settlementType : 'none',
      rate: Number(rate) || 0,
      ratePer: Number(ratePer) || 10,
      cashAmount: isCompleted ? calcs.cashAmount : 0,
      cashAction: isCompleted ? calcs.cashAction : 'none',
      cashStatus: isCompleted ? cashStatus : 'pending',
      accountGoldWeight: isCompleted ? calcs.accountGoldWeight : 0,
      accountGoldDirection: isCompleted ? calcs.accountGoldDirection : 'none',
      status: isCompleted ? 'completed' : 'sent',
      remarks,
      createdBy: req.user._id
    });

    const populated = await GoldPalta.findById(palta._id).populate('partyId', 'partyName contactNo');

    res.status(201).json({
      success: true,
      message: 'Gold Palta entry created successfully',
      data: { palta: populated }
    });
  } catch (error) {
    console.error('Create Gold Palta Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error creating gold palta entry',
      error: error.message
    });
  }
};

const getAllGoldPaltas = async (req, res) => {
  try {
    const {
      partyId,
      status,
      startDate,
      endDate,
      page = 1,
      limit = 10
    } = req.query;

    const filter = { isDeleted: false };
    if (partyId) filter.partyId = partyId;
    if (status) filter.status = status;

    if (startDate && endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      filter.date = {
        $gte: new Date(startDate),
        $lte: end
      };
    }

    const total = await GoldPalta.countDocuments(filter);
    const pageNum = parseInt(page) || 1;
    const limitNum = parseInt(limit) || 10;
    const skip = (pageNum - 1) * limitNum;

    const paltas = await GoldPalta.find(filter)
      .populate('partyId', 'partyName contactNo')
      .sort({ date: -1, createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean();

    // Summary calculations
    const allMatching = await GoldPalta.find(filter).lean();
    let totalGrossSent = 0;
    let totalExpectedFine = 0;
    let totalReceivedFine = 0;
    let totalShortage = 0;
    let totalExcess = 0;
    let totalCashReceived = 0;
    let totalCashPaid = 0;

    allMatching.forEach(p => {
      totalGrossSent += Number(p.grossWeight) || 0;
      totalExpectedFine += Number(p.expectedFine) || 0;
      totalReceivedFine += Number(p.receivedFine) || 0;
      if (p.differenceType === 'shortage') totalShortage += Math.abs(Number(p.fineDifference) || 0);
      if (p.differenceType === 'excess') totalExcess += Number(p.fineDifference) || 0;
      if (p.cashAction === 'received') totalCashReceived += Number(p.cashAmount) || 0;
      if (p.cashAction === 'paid') totalCashPaid += Number(p.cashAmount) || 0;
    });

    res.status(200).json({
      success: true,
      data: {
        paltas,
        summary: {
          totalGrossSent: roundTo2Decimals(totalGrossSent),
          totalExpectedFine: roundTo2Decimals(totalExpectedFine),
          totalReceivedFine: roundTo2Decimals(totalReceivedFine),
          totalShortage: roundTo2Decimals(totalShortage),
          totalExcess: roundTo2Decimals(totalExcess),
          totalCashReceived: roundTo2Decimals(totalCashReceived),
          totalCashPaid: roundTo2Decimals(totalCashPaid),
          pendingCount: allMatching.filter(p => p.status === 'sent').length,
          completedCount: allMatching.filter(p => p.status === 'completed').length
        },
        pagination: {
          currentPage: pageNum,
          totalPages: Math.ceil(total / limitNum) || 1,
          totalItems: total,
          itemsPerPage: limitNum
        }
      }
    });
  } catch (error) {
    console.error('Get All Gold Paltas Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching gold palta records',
      error: error.message
    });
  }
};

const getGoldPaltaById = async (req, res) => {
  try {
    const palta = await GoldPalta.findOne({ _id: req.params.id, isDeleted: false })
      .populate('partyId', 'partyName contactNo address');

    if (!palta) {
      return res.status(404).json({ success: false, message: 'Gold palta not found' });
    }

    res.status(200).json({ success: true, data: { palta } });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error fetching gold palta', error: error.message });
  }
};

/**
 * Record return gold delivery and settlement for an existing Palta entry
 */
const receiveGoldPalta = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      testedPurity,
      tukde,
      receivedDate,
      receivedFine,
      settlementType = 'none',
      rate,
      ratePer = 10,
      cashStatus = 'settled',
      remarks
    } = req.body;

    const palta = await GoldPalta.findOne({ _id: id, isDeleted: false });
    if (!palta) {
      return res.status(404).json({ success: false, message: 'Gold palta not found' });
    }

    const tPur = testedPurity !== undefined ? testedPurity : palta.testedPurity;
    const tTuk = tukde !== undefined ? tukde : palta.tukde;

    const calcs = calculatePaltaValues({
      grossWeight: palta.grossWeight,
      testedPurity: tPur,
      tukde: tTuk,
      receivedFine,
      rate: rate || palta.rate,
      ratePer: ratePer || palta.ratePer || 10,
      settlementType
    });

    palta.testedPurity = calcs.cleanTested;
    palta.tukde = calcs.cleanTukde;
    palta.finalPurity = calcs.finalPurity;
    palta.expectedFine = calcs.expectedFine;
    palta.receivedDate = receivedDate ? new Date(receivedDate) : new Date();
    palta.receivedFine = calcs.cleanReceived;
    palta.fineDifference = calcs.fineDifference;
    palta.differenceType = calcs.differenceType;
    palta.settlementType = settlementType;
    palta.rate = Number(rate) || palta.rate;
    palta.ratePer = Number(ratePer) || palta.ratePer || 10;
    palta.cashAmount = calcs.cashAmount;
    palta.cashAction = calcs.cashAction;
    palta.cashStatus = cashStatus;
    palta.accountGoldWeight = calcs.accountGoldWeight;
    palta.accountGoldDirection = calcs.accountGoldDirection;
    palta.status = 'completed';
    if (remarks) palta.remarks = remarks;
    palta.updatedBy = req.user._id;

    await palta.save();

    const populated = await GoldPalta.findById(palta._id).populate('partyId', 'partyName contactNo');

    res.status(200).json({
      success: true,
      message: 'Gold Palta return & settlement recorded successfully',
      data: { palta: populated }
    });
  } catch (error) {
    console.error('Receive Gold Palta Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error recording gold palta return',
      error: error.message
    });
  }
};

const updateGoldPalta = async (req, res) => {
  try {
    const palta = await GoldPalta.findOne({ _id: req.params.id, isDeleted: false });
    if (!palta) {
      return res.status(404).json({ success: false, message: 'Gold palta not found' });
    }

    const {
      partyId,
      date,
      grossWeight,
      estimatedPurity,
      testedPurity,
      tukde,
      receivedDate,
      receivedFine,
      settlementType,
      rate,
      ratePer,
      cashStatus,
      remarks
    } = req.body;

    const gWeight = grossWeight !== undefined ? grossWeight : palta.grossWeight;
    const tPur = testedPurity !== undefined ? testedPurity : palta.testedPurity;
    const tTuk = tukde !== undefined ? tukde : palta.tukde;
    const rFine = receivedFine !== undefined ? receivedFine : palta.receivedFine;
    const sType = settlementType !== undefined ? settlementType : palta.settlementType;
    const rRate = rate !== undefined ? rate : palta.rate;

    const calcs = calculatePaltaValues({
      grossWeight: gWeight,
      testedPurity: tPur,
      tukde: tTuk,
      receivedFine: rFine,
      rate: rRate,
      ratePer: ratePer || palta.ratePer || 10,
      settlementType: sType
    });

    const isCompleted = Boolean(rFine !== undefined && rFine !== null && rFine !== '' && Number(rFine) > 0);

    const updated = await GoldPalta.findByIdAndUpdate(
      req.params.id,
      {
        partyId: partyId || palta.partyId,
        date: date ? new Date(date) : palta.date,
        grossWeight: calcs.cleanGross,
        estimatedPurity: estimatedPurity !== undefined ? roundTo2Decimals(estimatedPurity) : palta.estimatedPurity,
        estimatedFine: roundTo2Decimals((calcs.cleanGross * Number(estimatedPurity || palta.estimatedPurity)) / 100),
        testedPurity: calcs.cleanTested,
        tukde: calcs.cleanTukde,
        finalPurity: calcs.finalPurity,
        expectedFine: calcs.expectedFine,
        receivedDate: receivedDate ? new Date(receivedDate) : palta.receivedDate,
        receivedFine: isCompleted ? calcs.cleanReceived : 0,
        fineDifference: isCompleted ? calcs.fineDifference : 0,
        differenceType: isCompleted ? calcs.differenceType : 'exact',
        settlementType: isCompleted ? sType : 'none',
        rate: Number(rRate) || 0,
        ratePer: Number(ratePer) || palta.ratePer || 10,
        cashAmount: isCompleted ? calcs.cashAmount : 0,
        cashAction: isCompleted ? calcs.cashAction : 'none',
        cashStatus: cashStatus || palta.cashStatus,
        accountGoldWeight: isCompleted ? calcs.accountGoldWeight : 0,
        accountGoldDirection: isCompleted ? calcs.accountGoldDirection : 'none',
        status: isCompleted ? 'completed' : 'sent',
        remarks: remarks !== undefined ? remarks : palta.remarks,
        updatedBy: req.user._id
      },
      { new: true }
    ).populate('partyId', 'partyName contactNo');

    res.status(200).json({
      success: true,
      message: 'Gold Palta updated successfully',
      data: { palta: updated }
    });
  } catch (error) {
    console.error('Update Gold Palta Error:', error);
    res.status(500).json({ success: false, message: 'Error updating gold palta', error: error.message });
  }
};

const deleteGoldPalta = async (req, res) => {
  try {
    const palta = await GoldPalta.findOne({ _id: req.params.id, isDeleted: false });
    if (!palta) {
      return res.status(404).json({ success: false, message: 'Gold palta not found' });
    }

    palta.isDeleted = true;
    palta.deletedBy = req.user._id;
    await palta.save();

    res.status(200).json({ success: true, message: 'Gold Palta entry deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error deleting gold palta', error: error.message });
  }
};

module.exports = {
  createGoldPalta,
  getAllGoldPaltas,
  getGoldPaltaById,
  receiveGoldPalta,
  updateGoldPalta,
  deleteGoldPalta
};
