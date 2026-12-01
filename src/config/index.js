/**
 * Central Chat Service Configuration
 * Supports multi-app reuse via DEFAULT_APP_ID and per-request app_id scoping.
 */

const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../../.env') });

const config = {
  port: parseInt(process.env.PORT, 10) || 5002,
  nodeEnv: process.env.NODE_ENV || 'development',
  defaultAppId: process.env.DEFAULT_APP_ID || 'homemade_tiffin',

  db: {
    url: process.env.DATABASE_URL || null,
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT, 10) || (/^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || '') ? 5432 : 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    name: process.env.DB_NAME || 'homemade_tiffin_db',
    dialect:
      process.env.DB_DIALECT ||
      (/^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || '') ? 'postgres' : 'mysql'),
    ssl: process.env.DB_SSL === 'true',
  },

  jwt: {
    secret: process.env.JWT_SECRET || 'default_jwt_secret',
  },

  cors: {
    allowedOrigins: process.env.ALLOWED_ORIGINS || '*',
  },

  cache: {
    ttlSeconds: parseInt(process.env.CACHE_TTL_SECONDS, 10) || 60,
    maxItems: parseInt(process.env.CACHE_MAX_ITEMS, 10) || 1000,
  },

  media: {
    maxImageSizeBytes: (parseInt(process.env.MAX_IMAGE_SIZE_MB, 10) || 5) * 1024 * 1024,
  },
};

module.exports = config;
