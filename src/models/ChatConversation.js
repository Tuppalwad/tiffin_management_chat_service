/**
 * ChatConversation Model
 * Scoped by `app_id` so multiple independent apps can share this microservice cleanly.
 */

const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const ChatConversation = sequelize.define(
  'ChatConversation',
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    app_id: {
      type: DataTypes.STRING(64),
      allowNull: false,
      defaultValue: 'homemade_tiffin',
      comment: 'Tenant/application identifier for multi-app reuse',
    },
    type: {
      type: DataTypes.ENUM('direct', 'group'),
      allowNull: false,
      defaultValue: 'direct',
    },
    name: {
      type: DataTypes.STRING(150),
      allowNull: true,
      comment: 'Group title (null for 1-to-1 direct chats)',
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    created_by: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: 'users',
        key: 'id',
      },
    },
    direct_key: {
      type: DataTypes.STRING(120),
      allowNull: true,
      comment: 'Canonical key <app_id>:<minUserId>:<maxUserId> to prevent duplicate direct chats',
    },
    last_message_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    last_message_text: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    last_message_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    is_active: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
  },
  {
    tableName: 'chat_conversations',
    timestamps: true,
    underscored: true,
    indexes: [
      { fields: ['app_id'] },
      { unique: true, fields: ['direct_key'] },
      { fields: ['last_message_at'] },
    ],
  }
);

module.exports = ChatConversation;
