/**
 * Shared Order Model (maps to existing `orders` table)
 * Used to list customers who have received delivered items from an owner.
 */

const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Order = sequelize.define(
  'Order',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    order_number: { type: DataTypes.STRING(20), allowNull: false },
    customer_id: { type: DataTypes.INTEGER, allowNull: false },
    owner_id: { type: DataTypes.INTEGER, allowNull: false },
    order_date: { type: DataTypes.DATEONLY, allowNull: false },
    order_status: { type: DataTypes.STRING(40), allowNull: false },
    total_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  },
  {
    tableName: 'orders',
    timestamps: true,
    underscored: true,
  }
);

module.exports = Order;
