const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

/**
 * Load all Mongoose models from src/models so every collection is registered.
 */
const loadAllModels = () => {
  const modelsDir = path.join(__dirname, '../models');
  const files = fs
    .readdirSync(modelsDir)
    .filter((file) => file.endsWith('.model.js'));

  for (const file of files) {
    require(path.join(modelsDir, file));
  }
};

/**
 * First-run database initializer:
 * 1. Ensures the database and every Mongoose model collection exist (creates only missing ones).
 * 2. Inserts a default admin user into the `users` collection only if no user exists yet.
 */
const initDatabase = async () => {
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error('MongoDB connection is not initialized');
  }

  // Ensure all models are loaded before inspecting collections
  loadAllModels();

  const existingList = await db
    .listCollections({}, { nameOnly: true })
    .toArray();
  const existingCollections = new Set(existingList.map((col) => col.name));

  const createdCollections = [];
  const models = Object.values(mongoose.models);

  for (const model of models) {
    const collectionName = model.collection.collectionName;
    if (!existingCollections.has(collectionName)) {
      try {
        await model.createCollection();
        existingCollections.add(collectionName);
        createdCollections.push(collectionName);
      } catch (err) {
        // Ignore NamespaceExists (code 48) in case of concurrent startup
        if (err && err.code === 48) {
          existingCollections.add(collectionName);
        } else {
          throw err;
        }
      }
    }
  }

  if (createdCollections.length > 0) {
    console.log(
      `Database initialized (${db.databaseName}). Created collections (${createdCollections.length}): ${createdCollections.join(', ')}`
    );
  } else {
    console.log(
      `Database verified (${db.databaseName}). All ${models.length} collections already exist.`
    );
  }

  // Seed default user only if users collection has no users
  const User = mongoose.model('User');
  const userCount = await User.countDocuments();

  if (userCount === 0) {
    const username = (process.env.SEED_ADMIN_USERNAME || 'pankaj').trim();
    const email = (process.env.SEED_ADMIN_EMAIL || 'pankajsolanki6008@gmail.com')
      .trim()
      .toLowerCase();
    const mobileNumber = (process.env.SEED_ADMIN_MOBILE || '8239879127').trim();
    const password = process.env.SEED_ADMIN_PASSWORD || '2420';
    const role = process.env.SEED_ADMIN_ROLE || 'super_admin';

    try {
      const defaultUser = await User.create({
        username,
        email,
        mobileNumber,
        password,
        role,
        permissions: ['all'],
        isActive: true,
      });

      console.log('Default super admin user created:', {
        username: defaultUser.username,
        email: defaultUser.email,
        mobileNumber: defaultUser.mobileNumber,
        role: defaultUser.role,
      });

      if (!process.env.SEED_ADMIN_PASSWORD) {
        console.warn(
          'Using fallback default admin password. Set SEED_ADMIN_PASSWORD in env or change password after first login.'
        );
      }
    } catch (err) {
      // Ignore duplicate key error (code 11000) in case of concurrent startup
      if (!err || err.code !== 11000) {
        throw err;
      }
    }
  } else {
    console.log(`Users collection already has ${userCount} user(s); skipping default user creation.`);
  }

  // Ensure at least one super_admin exists (upgrade earliest admin if migrating existing DB)
  let superAdmin = await User.findOne({ role: 'super_admin' });
  if (!superAdmin) {
    const firstAdmin = await User.findOne({ role: 'admin' }).sort({ createdAt: 1 });
    if (firstAdmin) {
      firstAdmin.role = 'super_admin';
      await firstAdmin.save();
      superAdmin = firstAdmin;
      console.log(`Promoted existing admin '${firstAdmin.username}' to super_admin for multi-company support.`);
    }
  }

  // Ensure a default Company exists and backfill legacy records missing companyId
  const Company = mongoose.model('Company');
  const CompanyProfile = mongoose.model('CompanyProfile');
  let defaultCompany = await Company.findOne({ isDeleted: false }).sort({ createdAt: 1 });

  if (!defaultCompany) {
    const existingProfile = await CompanyProfile.findOne({ isDeleted: false }).setOptions({ skipTenantFilter: true }).lean();
    defaultCompany = await Company.create({
      companyName: existingProfile?.companyName || 'BR Jewellers',
      email: superAdmin?.email || '',
      phone: superAdmin?.mobileNumber || '',
      openingBalance: existingProfile?.openingBalance || 0,
      openingBalanceDate: existingProfile?.openingBalanceDate || null,
      openingFine: existingProfile?.openingFine || 0,
      openingFineDate: existingProfile?.openingFineDate || null,
      openingFine9999: existingProfile?.openingFine9999 || 0,
      openingFine9999Date: existingProfile?.openingFine9999Date || null,
      adminUserId: superAdmin?._id || null,
      isActive: true,
      createdBy: superAdmin?._id || null,
    });
    console.log(`Default company created: ${defaultCompany.companyName} (${defaultCompany._id})`);
  }

  // Assign defaultCompany to any existing users without companyId
  await User.updateMany(
    { $or: [{ companyId: { $exists: false } }, { companyId: null }] },
    { $set: { companyId: defaultCompany._id } }
  );

  // Backfill companyId on all tenant-scoped models where missing/null
  const tenantModels = Object.values(mongoose.models).filter(
    (m) => m.modelName !== 'User' && m.modelName !== 'Company' && m.schema.path('companyId')
  );

  for (const model of tenantModels) {
    const res = await model.updateMany(
      { $or: [{ companyId: { $exists: false } }, { companyId: null }] },
      { $set: { companyId: defaultCompany._id } },
      { skipTenantFilter: true }
    );
    if (res.modifiedCount > 0) {
      console.log(`Migrated ${res.modifiedCount} ${model.modelName} record(s) to company '${defaultCompany.companyName}'.`);
    }
  }

  // Drop legacy single-field unique indexes so different companies can use independent sequences
  const legacyUniqueIndexes = [
    { model: 'GoldInvoice', index: 'invoiceNo_1' },
    { model: 'GoldPalta', index: 'paltaNo_1' },
    { model: 'GoldSauda', index: 'saudaNo_1' },
    { model: 'Invoice', index: 'invoiceNo_1' },
    { model: 'MetalBadla', index: 'badlaNo_1' },
    { model: 'Note', index: 'noteNo_1' },
    { model: 'PakkiSalePurchase', index: 'invoiceNo_1' },
    { model: 'Payment', index: 'paymentNo_1' },
    { model: 'SalesInvoice', index: 'salesInvoiceNo_1' },
    { model: 'Sauda', index: 'saudaNo_1' },
  ];

  for (const { model: modelName, index: indexName } of legacyUniqueIndexes) {
    if (mongoose.models[modelName]) {
      try {
        const col = mongoose.models[modelName].collection;
        const indexes = await col.indexes();
        if (indexes.some((idx) => idx.name === indexName)) {
          await col.dropIndex(indexName);
          console.log(`Dropped legacy unique index ${modelName}.${indexName}`);
        }
      } catch (err) {
        if (err.code !== 27) {
          console.warn(`Could not drop legacy index ${modelName}.${indexName}:`, err.message);
        }
      }
    }
  }
};

module.exports = initDatabase;
