/**
 * Shared Subscription Model (maps to existing `subscriptions` table)
 * Used to list customers who have subscribed to an owner's tiffin plans.
 */

const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Subscription = sequelize.define(
  'Subscription',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    owner_id: { type: DataTypes.INTEGER, allowNull: false },
    plan_id: { type: DataTypes.INTEGER, allowNull: false },
    status: { type: DataTypes.STRING(30), allowNull: false },
    start_date: { type: DataTypes.DATEONLY, allowNull: true },
    end_date: { type: DataTypes.DATEONLY, allowNull: true },
  },
  {
    tableName: 'subscriptions',
    timestamps: true,
    underscored: true,
  }
);

module.exports = Subscription;
