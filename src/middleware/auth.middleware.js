const mongoose = require('mongoose');
const { verifyToken } = require('../config/jwt.config');
const User = require('../models/User.model');
const Company = require('../models/Company.model');
const { runWithTenant } = require('../utils/tenantContext');

const authMiddleware = async (req, res, next) => {
  try {
    const token = req.header('Authorization')?.replace('Bearer ', '');

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Access denied. No token provided.'
      });
    }

    const decoded = verifyToken(token);
    const user = await User.findById(decoded.userId).populate('companyId', 'companyName isActive isDeleted');

    if (!user || !user.isActive) {
      return res.status(401).json({
        success: false,
        message: 'Invalid token or user not active.'
      });
    }

    let activeCompanyId = user.companyId?._id || (mongoose.Types.ObjectId.isValid(user.companyId) ? user.companyId : null);

    if (user.role === 'super_admin') {
      const requestedCompanyId = req.header('X-Company-Id');
      if (requestedCompanyId && mongoose.Types.ObjectId.isValid(requestedCompanyId)) {
        const targetCompany = await Company.findOne({ _id: requestedCompanyId, isDeleted: false }).select('_id').lean();
        if (targetCompany) {
          activeCompanyId = targetCompany._id;
        }
      }
    } else {
      if (!user.companyId) {
        const defaultCompany = await Company.findOne({ isDeleted: false, isActive: true }).sort({ createdAt: 1 }).select('_id').lean();
        if (defaultCompany) {
          user.companyId = defaultCompany._id;
          await user.save();
          activeCompanyId = defaultCompany._id;
        }
      }
      if (!activeCompanyId || (user.companyId && (user.companyId.isDeleted || user.companyId.isActive === false))) {
        return res.status(403).json({
          success: false,
          message: 'Company account is inactive or unavailable.'
        });
      }
    }

    req.user = user;
    req.companyId = activeCompanyId;

    return runWithTenant(
      {
        companyId: activeCompanyId,
        role: user.role,
        userId: user._id,
      },
      () => next()
    );
  } catch (error) {
    res.status(401).json({
      success: false,
      message: 'Invalid token.'
    });
  }
};

module.exports = authMiddleware;
