/**
 * Database Configuration
 * Connects to the same MySQL database as the core backend service.
 */

const { Sequelize } = require('sequelize');
const mysql2 = require('mysql2');
const pg = require('pg');
const config = require('./index');

const isPostgres = config.db.dialect === 'postgres';

const needsSSL =
  Boolean(config.db.url) ||
  config.db.ssl ||
  (config.db.host &&
    config.db.host !== 'localhost' &&
    config.db.host !== '127.0.0.1' &&
    config.db.host !== 'mysql');

const dbOptions = {
  host: config.db.host,
  port: config.db.port,
  dialect: config.db.dialect,
  dialectModule: isPostgres ? pg : mysql2,
  logging: config.nodeEnv === 'development' ? false : false,
  ...(!isPostgres ? { timezone: '+05:30' } : {}),
  pool: {
    max: 10,
    min: 0,
    acquire: 30000,
    idle: 10000,
  },
  dialectOptions: needsSSL
    ? {
        ssl: {
          require: true,
          rejectUnauthorized: false,
        },
      }
    : {},
  define: {
    timestamps: true,
    underscored: true,
    freezeTableName: true,
  },
};

let dbUrl = config.db.url;
if (dbUrl && dbUrl.includes('?')) {
  dbUrl = dbUrl.split('?')[0];
}

const sequelize = dbUrl
  ? new Sequelize(dbUrl, dbOptions)
  : new Sequelize(config.db.name, config.db.user, config.db.password, dbOptions);

module.exports = sequelize;
