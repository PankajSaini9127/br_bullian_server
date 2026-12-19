const express = require('express');
const { rateLimit } = require('express-rate-limit');
const router = express.Router();
const { register, login, getProfile } = require('../controllers/auth.controller');
const authMiddleware = require('../middleware/auth.middleware');
const { rbacMiddleware } = require('../middleware/rbac.middleware');

// Brute-force protection: max 10 attempts per 15 minutes per IP
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many attempts. Please try again after 15 minutes.'
  }
});

router.post('/register', authLimiter, authMiddleware, rbacMiddleware(['admin', 'super_admin']), register);
router.post('/login', authLimiter, login);
router.get('/profile', authMiddleware, getProfile);

module.exports = router;
