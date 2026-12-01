/**
 * Models Index for Chat Service
 * Defines associations across shared DB tables and chat-specific tables.
 */

const sequelize = require('../config/database');
const User = require('./User');
const OwnerProfile = require('./OwnerProfile');
const Order = require('./Order');
const Subscription = require('./Subscription');
const ChatConversation = require('./ChatConversation');
const ChatParticipant = require('./ChatParticipant');
const ChatMessage = require('./ChatMessage');

// User <-> OwnerProfile
User.hasOne(OwnerProfile, { foreignKey: 'user_id', as: 'ownerProfile' });
OwnerProfile.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

// Order -> User (customer & owner)
Order.belongsTo(User, { foreignKey: 'customer_id', as: 'customer' });
Order.belongsTo(User, { foreignKey: 'owner_id', as: 'owner' });

// Subscription -> User (customer & owner)
Subscription.belongsTo(User, { foreignKey: 'customer_id', as: 'customer' });
Subscription.belongsTo(User, { foreignKey: 'owner_id', as: 'owner' });

// Conversation <-> Participants <-> User
ChatConversation.hasMany(ChatParticipant, {
  foreignKey: 'conversation_id',
  as: 'participants',
  onDelete: 'CASCADE',
});
ChatParticipant.belongsTo(ChatConversation, {
  foreignKey: 'conversation_id',
  as: 'conversation',
});
ChatParticipant.belongsTo(User, {
  foreignKey: 'user_id',
  as: 'user',
});
User.hasMany(ChatParticipant, {
  foreignKey: 'user_id',
  as: 'chatMemberships',
});

ChatConversation.belongsTo(User, {
  foreignKey: 'created_by',
  as: 'creator',
});

// Conversation <-> Messages
ChatConversation.hasMany(ChatMessage, {
  foreignKey: 'conversation_id',
  as: 'messages',
  onDelete: 'CASCADE',
});
ChatMessage.belongsTo(ChatConversation, {
  foreignKey: 'conversation_id',
  as: 'conversation',
});

// Message -> Sender
ChatMessage.belongsTo(User, {
  foreignKey: 'sender_id',
  as: 'sender',
});

// Message -> ReplyTo (self-referencing)
ChatMessage.belongsTo(ChatMessage, {
  foreignKey: 'reply_to_id',
  as: 'replyTo',
});

/**
 * Sync ONLY chat-owned tables so core backend tables remain untouched.
 */
const syncChatTables = async () => {
  await ChatConversation.sync({ alter: false });
  await ChatParticipant.sync({ alter: false });
  await ChatMessage.sync({ alter: false });
};

module.exports = {
  sequelize,
  User,
  OwnerProfile,
  Order,
  Subscription,
  ChatConversation,
  ChatParticipant,
  ChatMessage,
  syncChatTables,
};
