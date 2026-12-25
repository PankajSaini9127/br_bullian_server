require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const mongoose = require('mongoose');
const { rateLimit } = require('express-rate-limit');
const connectDB = require('./src/config/database.config');
const initDatabase = require('./src/utils/initDatabase');

const authRoutes = require('./src/routes/auth.routes');
const userRoutes = require('./src/routes/user.routes');
const partyRoutes = require('./src/routes/party.routes');
const invoiceRoutes = require('./src/routes/invoice.routes');
const puggaRoutes = require('./src/routes/pugga.routes');
const salesInvoiceRoutes = require('./src/routes/salesInvoice.routes');
const saudaRoutes = require('./src/routes/sauda.routes');
const dashboardRoutes = require('./src/routes/dashboard.routes');
const paymentRoutes = require('./src/routes/payment.routes');
const noteRoutes = require('./src/routes/note.routes');
const profileRoutes = require('./src/routes/profile.routes');
const physicalStockVerificationRoutes = require('./src/routes/physicalStockVerification.routes');
const metalBadlaRoutes = require('./src/routes/metalBadla.routes');
const pakkiSalePurchaseRoutes = require('./src/routes/pakkiSalePurchase.routes');
const reportRoutes = require('./src/routes/report.routes');
const whatsappRoutes = require('./src/routes/whatsapp.routes');
const goldRoutes = require('./src/routes/gold.routes');
const directInvoiceRoutes = require('./src/routes/directInvoice.routes');
const companyRoutes = require('./src/routes/company.routes');

const app = express();
const PORT = process.env.PORT || 8081;
const isProduction = process.env.NODE_ENV === 'production';

// Trust first reverse proxy (Nginx / ALB / PM2) for accurate rate-limit IPs
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Middleware
// API server: CORP cross-origin so the separate-origin client can load responses (PDFs etc.)
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

const allowedOrigins = (process.env.CORS_ORIGINS || [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3001',
  'http://localhost:3030',
  'http://127.0.0.1:3030',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://br-jew.netlify.app'
].join(',')).split(',').map((s) => s.trim()).filter(Boolean);

app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Company-Id']
}));
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// Global API rate limiter (generous for active ERP usage, protects against abuse/DoS)
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.API_RATE_LIMIT_MAX) || 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests. Please try again later.'
  }
});
app.use('/api', apiLimiter);

// Sanitize 500 error responses in production so internal error messages are not leaked
if (isProduction) {
  app.use((req, res, next) => {
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 500 && body && typeof body === 'object' && 'error' in body) {
        const sanitized = { ...body };
        delete sanitized.error;
        return originalJson(sanitized);
      }
      return originalJson(body);
    };
    next();
  });
}

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/companies', companyRoutes);
app.use('/api/users', userRoutes);
app.use('/api/parties', partyRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/puggas', puggaRoutes);
app.use('/api/sales-invoices', salesInvoiceRoutes);
app.use('/api/sauda', saudaRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/notes', noteRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/physical-stock-verification', physicalStockVerificationRoutes);
app.use('/api/metal-badla', metalBadlaRoutes);
app.use('/api/pakki-sale-purchase', pakkiSalePurchaseRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/gold', goldRoutes);
app.use('/api/direct-invoices', directInvoiceRoutes);

// Health check route (verifies DB connectivity)
app.get('/health', (req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  res.status(dbReady ? 200 : 503).json({
    status: dbReady ? 'OK' : 'DEGRADED',
    database: dbReady ? 'connected' : 'disconnected',
    uptime: Math.floor(process.uptime())
  });
});

// Root route
app.get('/', (req, res) => {
  res.json({
    status: 'OK',
    message: 'BR Bullian API Server',
    version: '1.0.0'
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack || err);
  res.status(err.status || 500).json({
    success: false,
    message: 'Something went wrong!',
    ...(isProduction ? {} : { error: err.message })
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found'
  });
});

let server;

// Graceful shutdown
const shutdown = async (signal) => {
  console.log(`${signal} received. Shutting down gracefully...`);
  const forceExit = setTimeout(() => {
    console.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
  forceExit.unref();

  try {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.connection.close();
    console.log('HTTP server and MongoDB connection closed');
    process.exit(0);
  } catch (err) {
    console.error('Error during shutdown:', err);
    process.exit(1);
  }
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
  shutdown('uncaughtException');
});

// Connect to database first, initialize collections/default user if missing, then start HTTP server
const startServer = async (port) => {
  await connectDB();
  await initDatabase();
  const numericPort = Number(port) || 8081;
  server = app.listen(numericPort, '0.0.0.0', () => {
    console.log(`Server is running on port ${numericPort}`);
    console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  });
  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${numericPort} already in use` : 'Server error:', err);
    process.exit(1);
  });
};

if (require.main === module) {
  startServer(PORT);
}

module.exports = app;
