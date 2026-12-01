/**
 * Shared User Model (maps to existing `users` table)
 */

const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const User = sequelize.define(
  'User',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    phone: { type: DataTypes.STRING(15), allowNull: false },
    name: { type: DataTypes.STRING(100), allowNull: true },
    email: { type: DataTypes.STRING(100), allowNull: true },
    role: { type: DataTypes.ENUM('owner', 'customer'), allowNull: true },
    is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
    fcm_token: { type: DataTypes.TEXT, allowNull: true },
    last_seen_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: 'users',
    timestamps: true,
    underscored: true,
  }
);

module.exports = User;
