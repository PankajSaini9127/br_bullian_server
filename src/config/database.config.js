const dns = require('dns');
const mongoose = require('mongoose');

const redactMongoUri = (uri) => {
  if (!uri) return '(not set)';
  return uri.replace(/\/\/([^:@/]+):([^@/]+)@/, '//$1:***@');
};

let listenersAttached = false;

const connectDB = async () => {
  try {
    const mongoUri = process.env.MONGODB_URI;
    if (!mongoUri) {
      throw new Error('MONGODB_URI environment variable is not set');
    }

    if (!listenersAttached) {
      listenersAttached = true;
      mongoose.connection.on('disconnected', () => {
        console.warn('MongoDB disconnected');
      });
      mongoose.connection.on('reconnected', () => {
        console.log('MongoDB reconnected');
      });
      mongoose.connection.on('error', (err) => {
        console.error(`MongoDB connection error: ${err.message}`);
      });
    }

    console.log(`Connecting to MongoDB: ${redactMongoUri(mongoUri)}`);
    let conn;
    try {
      conn = await mongoose.connect(mongoUri, {
        serverSelectionTimeoutMS: 10000,
      });
    } catch (err) {
      if (
        mongoUri.startsWith('mongodb+srv://') &&
        /querySrv|ECONNREFUSED|ETIMEOUT|ENOTFOUND/i.test(err.message)
      ) {
        console.warn(
          'SRV DNS lookup failed with system DNS; retrying with Google/Cloudflare DNS (8.8.8.8, 1.1.1.1)...'
        );
        dns.setServers(['8.8.8.8', '1.1.1.1']);
        conn = await mongoose.connect(mongoUri, {
          serverSelectionTimeoutMS: 10000,
        });
      } else {
        throw err;
      }
    }
    console.log(`MongoDB Connected: ${conn.connection.host}`);
    return conn;
  } catch (error) {
    console.error(`MongoDB connection failed: ${error.message}`);
    process.exit(1);
  }
};

module.exports = connectDB;
