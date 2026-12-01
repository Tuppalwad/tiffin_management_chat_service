/**
 * Authentication & Multi-App Context Middleware
 * Verifies shared JWT tokens for both HTTP requests and Socket.IO handshakes.
 */

const jwt = require('jsonwebtoken');
const config = require('../config');
const { AppError } = require('./errorHandler');
const User = require('../models/User');

const lastTouchByUser = new Map();
const TOUCH_INTERVAL_MS = 15 * 1000;

const touchUserPresence = (userId) => {
  if (!userId || process.env.NODE_ENV === 'test') return;
  const now = Date.now();
  const prev = lastTouchByUser.get(userId) || 0;
  if (now - prev < TOUCH_INTERVAL_MS) return;
  lastTouchByUser.set(userId, now);
  User.update({ last_seen_at: new Date(now) }, { where: { id: userId } }).catch(() => null);
};

/**
 * Sanitize and resolve app_id for multi-app reusability.
 */
const resolveAppId = (rawAppId) => {
  if (!rawAppId || typeof rawAppId !== 'string') {
    return config.defaultAppId;
  }
  const cleaned = rawAppId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned || config.defaultAppId;
};

/**
 * HTTP Bearer Token Middleware
 */
const authenticate = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError('Access denied. No token provided.', 401);
    }

    const token = authHeader.split(' ')[1];
    if (!token) {
      throw new AppError('Access denied. Token missing.', 401);
    }

    const decoded = jwt.verify(token, config.jwt.secret);
    req.user = decoded;
    req.appId = resolveAppId(req.headers['x-app-id'] || req.query.appId || decoded.appId);
    touchUserPresence(decoded.id);
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return next(new AppError('Invalid token.', 401));
    }
    if (error.name === 'TokenExpiredError') {
      return next(new AppError('Token expired. Please login again.', 401));
    }
    next(error);
  }
};

/**
 * Socket.IO Handshake Authentication Middleware
 */
const authenticateSocket = (socket, next) => {
  try {
    const authHeader = socket.handshake.headers?.authorization;
    const rawToken =
      socket.handshake.auth?.token ||
      socket.handshake.query?.token ||
      (authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null);

    if (!rawToken) {
      return next(new Error('Authentication required: missing JWT token'));
    }

    const decoded = jwt.verify(rawToken, config.jwt.secret);
    socket.user = decoded;
    socket.appId = resolveAppId(
      socket.handshake.auth?.appId ||
        socket.handshake.headers?.['x-app-id'] ||
        socket.handshake.query?.appId ||
        decoded.appId
    );
    next();
  } catch (err) {
    next(new Error('Authentication failed: invalid or expired token'));
  }
};

module.exports = {
  authenticate,
  authenticateSocket,
  resolveAppId,
};
