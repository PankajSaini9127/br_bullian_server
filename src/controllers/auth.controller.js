const User = require('../models/User.model');
const Company = require('../models/Company.model');
const { generateToken } = require('../config/jwt.config');

const register = async (req, res) => {
  try {
    const { username, email, password, role } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({ 
        success: false, 
        message: 'Please provide username, email, and password' 
      });
    }

    const existingUser = await User.findOne({ $or: [{ email }, { username }] });
    if (existingUser) {
      return res.status(400).json({ 
        success: false, 
        message: 'User with this email or username already exists' 
      });
    }

    const user = await User.create({
      username,
      email,
      password,
      role: role || 'user'
    });

    const token = generateToken({ userId: user._id, role: user.role });

    res.status(201).json({
      success: true,
      message: 'User registered successfully',
      data: {
        user,
        token
      }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error registering user', 
      error: error.message 
    });
  }
};

const login = async (req, res) => {
  try {
    const {username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ 
        success: false, 
        message: 'Please provide username and password' 
      });
    }

    const identifier = String(username).trim();
    const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const user = await User.findOne({
      $or: [
        { username: { $regex: `^${escaped}$`, $options: 'i' } },
        { email: identifier.toLowerCase() }
      ]
    }).populate('companyId', 'companyName email phone address gstNumber isActive isDeleted');

    if (!user) {
      return res.status(401).json({ 
        success: false, 
        message: 'Invalid credentials' 
      });
    }

    if (!user.isActive) {
      return res.status(401).json({ 
        success: false, 
        message: 'Account is deactivated' 
      });
    }

    // Auto-attach default company for legacy users missing companyId
    if (!user.companyId) {
      const defaultCompany = await Company.findOne({ isDeleted: false, isActive: true }).sort({ createdAt: 1 });
      if (defaultCompany) {
        user.companyId = defaultCompany._id;
        await user.save();
        await user.populate('companyId', 'companyName email phone address gstNumber isActive isDeleted');
      }
    }

    if (user.role !== 'super_admin' && user.companyId && (user.companyId.isDeleted || user.companyId.isActive === false)) {
      return res.status(403).json({
        success: false,
        message: 'Your company account is deactivated. Please contact Super Admin.'
      });
    }

    const isPasswordValid = await user.comparePassword(password);
    if (!isPasswordValid) {
      return res.status(401).json({ 
        success: false, 
        message: 'Invalid credentials' 
      });
    }

    const companyObj = user.companyId && typeof user.companyId === 'object' ? user.companyId : null;
    const companyId = companyObj?._id || user.companyId || null;

    const token = generateToken({ userId: user._id, role: user.role, companyId });

    const userJson = user.toJSON();
    userJson.companyId = companyId;
    userJson.companyName = companyObj?.companyName || '';
    userJson.company = companyObj || null;

    res.status(200).json({
      success: true,
      message: 'Login successful',
      data: {
        user: userJson,
        token
      }
    });
  } catch (error) {

    console.log(error)
    res.status(500).json({ 
      success: false, 
      message: 'Error logging in', 
      error: error.message 
    });
  }
};

const getProfile = async (req, res) => {
  try {
    const companyObj = req.user.companyId && typeof req.user.companyId === 'object' ? req.user.companyId : null;
    const userJson = req.user.toJSON ? req.user.toJSON() : { ...req.user };
    userJson.companyId = companyObj?._id || req.companyId || null;
    userJson.companyName = companyObj?.companyName || '';
    userJson.company = companyObj || null;

    res.status(200).json({
      success: true,
      data: {
        user: userJson
      }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false, 
      message: 'Error fetching profile', 
      error: error.message 
    });
  }
};

module.exports = {
  register,
  login,
  getProfile
};
