/**
 * Shared OwnerProfile Model (maps to existing `owner_profiles` table)
 */

const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const OwnerProfile = sequelize.define(
  'OwnerProfile',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    user_id: { type: DataTypes.INTEGER, allowNull: false, unique: true },
    business_name: { type: DataTypes.STRING(200), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: true },
    city: { type: DataTypes.STRING(100), allowNull: true },
    delivery_available: { type: DataTypes.BOOLEAN, defaultValue: true },
    pickup_available: { type: DataTypes.BOOLEAN, defaultValue: true },
    opening_time: { type: DataTypes.TIME, allowNull: true },
    closing_time: { type: DataTypes.TIME, allowNull: true },
    is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  {
    tableName: 'owner_profiles',
    timestamps: true,
    underscored: true,
  }
);

module.exports = OwnerProfile;
