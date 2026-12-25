const Company = require('../models/Company.model');
const User = require('../models/User.model');
const CompanyProfile = require('../models/CompanyProfile.model');

const getCompanies = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const search = (req.query.search || '').trim();

    const filter = { isDeleted: false };
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.companyName = { $regex: escaped, $options: 'i' };
    }

    const [companies, total] = await Promise.all([
      Company.find(filter)
        .populate('adminUserId', 'username email mobileNumber role isActive')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Company.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: {
        companies,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      },
    });
  } catch (error) {
    console.error('Get Companies Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching companies',
      error: error.message,
    });
  }
};

const getCompanyById = async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.id, isDeleted: false })
      .populate('adminUserId', 'username email mobileNumber role isActive')
      .lean();

    if (!company) {
      return res.status(404).json({
        success: false,
        message: 'Company not found',
      });
    }

    res.status(200).json({
      success: true,
      data: { company },
    });
  } catch (error) {
    console.error('Get Company By Id Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching company',
      error: error.message,
    });
  }
};

const createCompany = async (req, res) => {
  try {
    const {
      companyName,
      phone = '',
      address = '',
      gstNumber = '',
      openingBalance = 0,
      openingFine = 0,
      openingFine9999 = 0,
      isActive = true,
      adminUsername,
      adminEmail,
      adminPassword,
      adminMobile = '',
    } = req.body;

    if (!companyName || !companyName.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Company name is required',
      });
    }

    if (!adminUsername || !adminEmail || !adminPassword) {
      return res.status(400).json({
        success: false,
        message: 'Admin username, email, and password are required',
      });
    }

    const cleanUsername = String(adminUsername).trim();
    const cleanEmail = String(adminEmail).trim().toLowerCase();

    if (String(adminPassword).length < 4) {
      return res.status(400).json({
        success: false,
        message: 'Admin password must be at least 4 characters',
      });
    }

    const existingUser = await User.findOne({
      $or: [
        { email: cleanEmail },
        { username: { $regex: `^${cleanUsername.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } },
      ],
    });

    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'Admin username or email already exists',
      });
    }

    const company = await Company.create({
      companyName: companyName.trim(),
      email: cleanEmail,
      phone: String(phone || '').trim(),
      address: String(address || '').trim(),
      gstNumber: String(gstNumber || '').trim(),
      openingBalance: Number(openingBalance) || 0,
      openingFine: Number(openingFine) || 0,
      openingFine9999: Number(openingFine9999) || 0,
      isActive: isActive !== false,
      createdBy: req.user._id,
    });

    let adminUser;
    try {
      adminUser = await User.create({
        username: cleanUsername,
        email: cleanEmail,
        mobileNumber: String(adminMobile || phone || '').trim(),
        password: String(adminPassword),
        role: 'admin',
        companyId: company._id,
        permissions: ['all'],
        isActive: isActive !== false,
      });
    } catch (userErr) {
      await Company.findByIdAndDelete(company._id);
      throw userErr;
    }

    company.adminUserId = adminUser._id;
    await company.save();

    // Create initial CompanyProfile for the new company
    await CompanyProfile.create({
      companyId: company._id,
      userId: adminUser._id,
      companyName: company.companyName,
      openingBalance: company.openingBalance,
      openingFine: company.openingFine,
      openingFine9999: company.openingFine9999,
      isActive: company.isActive,
      createdBy: req.user._id,
    });

    const populated = await Company.findById(company._id)
      .populate('adminUserId', 'username email mobileNumber role isActive')
      .lean();

    res.status(201).json({
      success: true,
      message: 'Company and admin created successfully',
      data: {
        company: populated,
        admin: adminUser,
      },
    });
  } catch (error) {
    console.error('Create Company Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error creating company',
      error: error.message,
    });
  }
};

const updateCompany = async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.id, isDeleted: false });
    if (!company) {
      return res.status(404).json({
        success: false,
        message: 'Company not found',
      });
    }

    const {
      companyName,
      phone,
      address,
      gstNumber,
      openingBalance,
      openingFine,
      openingFine9999,
      isActive,
      adminUsername,
      adminEmail,
      adminPassword,
      adminMobile,
    } = req.body;

    if (companyName !== undefined && String(companyName).trim()) {
      company.companyName = String(companyName).trim();
    }
    if (phone !== undefined) company.phone = String(phone || '').trim();
    if (address !== undefined) company.address = String(address || '').trim();
    if (gstNumber !== undefined) company.gstNumber = String(gstNumber || '').trim();
    if (openingBalance !== undefined) company.openingBalance = Number(openingBalance) || 0;
    if (openingFine !== undefined) company.openingFine = Number(openingFine) || 0;
    if (openingFine9999 !== undefined) company.openingFine9999 = Number(openingFine9999) || 0;
    if (isActive !== undefined) company.isActive = Boolean(isActive);
    company.updatedBy = req.user._id;

    // Update linked admin user if provided
    if (company.adminUserId) {
      const adminUser = await User.findById(company.adminUserId);
      if (adminUser) {
        if (adminUsername !== undefined && String(adminUsername).trim()) {
          const cleanUsername = String(adminUsername).trim();
          const conflict = await User.findOne({
            _id: { $ne: adminUser._id },
            username: { $regex: `^${cleanUsername.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
          });
          if (conflict) {
            return res.status(400).json({ success: false, message: 'Admin username already exists' });
          }
          adminUser.username = cleanUsername;
        }
        if (adminEmail !== undefined && String(adminEmail).trim()) {
          const cleanEmail = String(adminEmail).trim().toLowerCase();
          const conflict = await User.findOne({
            _id: { $ne: adminUser._id },
            email: cleanEmail,
          });
          if (conflict) {
            return res.status(400).json({ success: false, message: 'Admin email already exists' });
          }
          adminUser.email = cleanEmail;
          company.email = cleanEmail;
        }
        if (adminMobile !== undefined) {
          adminUser.mobileNumber = String(adminMobile || '').trim();
        }
        if (adminPassword && String(adminPassword).trim()) {
          if (String(adminPassword).trim().length < 4) {
            return res.status(400).json({ success: false, message: 'Admin password must be at least 4 characters' });
          }
          adminUser.password = String(adminPassword).trim();
        }
        if (isActive !== undefined && adminUser.role !== 'super_admin') {
          adminUser.isActive = Boolean(isActive);
        }
        await adminUser.save();
      }
    }

    await company.save();

    // Sync CompanyProfile for this company
    await CompanyProfile.findOneAndUpdate(
      { companyId: company._id, isDeleted: false },
      {
        companyName: company.companyName,
        openingBalance: company.openingBalance,
        openingFine: company.openingFine,
        openingFine9999: company.openingFine9999,
        isActive: company.isActive,
        updatedBy: req.user._id,
      },
      { skipTenantFilter: true }
    );

    const populated = await Company.findById(company._id)
      .populate('adminUserId', 'username email mobileNumber role isActive')
      .lean();

    res.status(200).json({
      success: true,
      message: 'Company updated successfully',
      data: { company: populated },
    });
  } catch (error) {
    console.error('Update Company Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error updating company',
      error: error.message,
    });
  }
};

const deleteCompany = async (req, res) => {
  try {
    const company = await Company.findOne({ _id: req.params.id, isDeleted: false });
    if (!company) {
      return res.status(404).json({
        success: false,
        message: 'Company not found',
      });
    }

    // Prevent deleting the super admin's own default company if only 1 active company remains
    const activeCount = await Company.countDocuments({ isDeleted: false });
    if (activeCount <= 1) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete the only remaining company',
      });
    }

    company.isDeleted = true;
    company.isActive = false;
    company.updatedBy = req.user._id;
    await company.save();

    // Deactivate non-super-admin users belonging to this company
    await User.updateMany(
      { companyId: company._id, role: { $ne: 'super_admin' } },
      { $set: { isActive: false } }
    );

    res.status(200).json({
      success: true,
      message: 'Company deleted successfully',
    });
  } catch (error) {
    console.error('Delete Company Error:', error);
    res.status(500).json({
      success: false,
      message: 'Error deleting company',
      error: error.message,
    });
  }
};

module.exports = {
  getCompanies,
  getCompanyById,
  createCompany,
  updateCompany,
  deleteCompany,
};
