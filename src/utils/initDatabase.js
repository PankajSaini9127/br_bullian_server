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
    const password = process.env.SEED_ADMIN_PASSWORD || 'Admin@123';
    const role = process.env.SEED_ADMIN_ROLE || 'admin';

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

      console.log('Default admin user created:', {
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
};

module.exports = initDatabase;
