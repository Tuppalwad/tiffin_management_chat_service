/**
 * ChatParticipant Model
 * Tracks membership, roles ('admin' | 'member'), and unread state per conversation.
 */

const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const ChatParticipant = sequelize.define(
  'ChatParticipant',
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    conversation_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: 'chat_conversations',
        key: 'id',
      },
    },
    user_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: 'users',
        key: 'id',
      },
    },
    role: {
      type: DataTypes.ENUM('admin', 'member'),
      allowNull: false,
      defaultValue: 'member',
    },
    last_read_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    unread_count: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    is_active: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
  },
  {
    tableName: 'chat_participants',
    timestamps: true,
    underscored: true,
    indexes: [
      { unique: true, fields: ['conversation_id', 'user_id'] },
      { fields: ['user_id'] },
    ],
  }
);

module.exports = ChatParticipant;
