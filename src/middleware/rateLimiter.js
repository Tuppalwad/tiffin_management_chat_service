/**
 * Rate Limiter Middleware for Chat Service
 */

const rateLimit = require('express-rate-limit');

const skipInTest = (req) =>
  process.env.NODE_ENV === 'test' && !req.headers['x-test-rate-limit'];

const chatApiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  skip: skipInTest,
  handler: (req, res) =>
    res.status(429).json({
      success: false,
      status: 'fail',
      statusCode: 429,
      message: 'Too many chat API requests. Please slow down.',
    }),
});

const messageSendLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  skip: skipInTest,
  handler: (req, res) =>
    res.status(429).json({
      success: false,
      status: 'fail',
      statusCode: 429,
      message: 'Message rate limit reached. Please wait a moment.',
    }),
});

module.exports = {
  chatApiLimiter,
  messageSendLimiter,
};
