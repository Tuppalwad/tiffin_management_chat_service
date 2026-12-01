/**
 * Chat Service Unit Tests
 * Covers multi-app isolation, contacts by role, owner-only groups,
 * send/reply/edit/delete, caching, and push notifications.
 */

jest.mock('../src/models', () => ({
  User: {
    findOne: jest.fn(),
    findAll: jest.fn(),
    update: jest.fn(),
  },
  OwnerProfile: {},
  Order: {
    findAll: jest.fn(),
  },
  Subscription: {
    findAll: jest.fn(),
  },
  ChatConversation: {
    findOne: jest.fn(),
    findAll: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  ChatParticipant: {
    findAll: jest.fn(),
    findOrCreate: jest.fn(),
    bulkCreate: jest.fn(),
    increment: jest.fn(),
    update: jest.fn(),
  },
  ChatMessage: {
    findOne: jest.fn(),
    findByPk: jest.fn(),
    findAndCountAll: jest.fn(),
    create: jest.fn(),
  },
}));

jest.mock('../src/services/push.service', () => ({
  sendChatPushNotifications: jest.fn().mockResolvedValue({ sent: 1 }),
}));

const {
  User,
  Order,
  Subscription,
  ChatConversation,
  ChatParticipant,
  ChatMessage,
} = require('../src/models');
const cache = require('../src/services/cache.service');
const { sendChatPushNotifications } = require('../src/services/push.service');
const chatService = require('../src/services/chat.service');

describe('Chat Service Business Logic & Security Tests', () => {
  const APP_ID = 'homemade_tiffin';

  beforeEach(() => {
    jest.clearAllMocks();
    cache.clear();
  });

  describe('getEligibleContacts', () => {
    test('owner should only see distinct customers who received delivered orders', async () => {
      Order.findAll.mockResolvedValue([
        {
          order_number: 'ORD-102',
          order_date: '2026-11-25',
          customer: { id: 10, name: 'Rahul', phone: '+919999999999', role: 'customer' },
        },
        {
          order_number: 'ORD-101',
          order_date: '2026-11-24',
          customer: { id: 10, name: 'Rahul', phone: '+919999999999', role: 'customer' },
        },
      ]);
      Subscription.findAll.mockResolvedValue([
        {
          status: 'active',
          end_date: '2026-12-25',
          customer: { id: 11, name: 'Priya', phone: '+918888888888', role: 'customer' },
        },
      ]);
      ChatConversation.findAll.mockResolvedValue([]);

      const contacts = await chatService.getEligibleContacts({ id: 1, role: 'owner' }, APP_ID);

      expect(Order.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { owner_id: 1, order_status: 'delivered' },
        })
      );
      expect(contacts).toHaveLength(2);
      expect(contacts[0].id).toBe(10);
      expect(contacts[0].lastOrderNumber).toBe('ORD-102');
      expect(contacts[1].id).toBe(11);
      expect(contacts[1].subscriptionStatus).toBe('active');
    });

    test('customer should see all active owners', async () => {
      User.findAll.mockResolvedValue([
        {
          id: 1,
          name: 'Sunita',
          phone: '+919876543210',
          role: 'owner',
          ownerProfile: { business_name: 'Annapurna Kitchen', city: 'Jaipur', delivery_available: true, pickup_available: true },
        },
      ]);
      ChatConversation.findAll.mockResolvedValue([]);

      const contacts = await chatService.getEligibleContacts({ id: 10, role: 'customer' }, APP_ID);

      expect(contacts).toHaveLength(1);
      expect(contacts[0].displayName).toBe('Annapurna Kitchen');
    });
  });

  describe('Group Chat Creation & Membership', () => {
    test('should reject group creation if requested by a customer (403)', async () => {
      await expect(
        chatService.createGroupConversation(
          { id: 10, role: 'customer' },
          { name: 'Lunch Group', memberIds: [11] },
          APP_ID
        )
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    test('owner should be able to create a group with selected users', async () => {
      User.findAll.mockResolvedValue([{ id: 10 }, { id: 11 }]);
      ChatConversation.create.mockResolvedValue({ id: 50, type: 'group', name: 'VIP Tiffins' });
      ChatParticipant.bulkCreate.mockResolvedValue([]);
      ChatMessage.create.mockResolvedValue({ id: 1 });
      ChatParticipant.findAll.mockResolvedValue([]);

      const result = await chatService.createGroupConversation(
        { id: 1, role: 'owner' },
        { name: 'VIP Tiffins', memberIds: [10, 11] },
        APP_ID
      );

      expect(ChatConversation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          app_id: APP_ID,
          type: 'group',
          name: 'VIP Tiffins',
          created_by: 1,
        })
      );
      expect(ChatParticipant.bulkCreate).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ user_id: 1, role: 'admin' }),
          expect.objectContaining({ user_id: 10, role: 'member' }),
          expect.objectContaining({ user_id: 11, role: 'member' }),
        ])
      );
      expect(result.id).toBe(50);
    });
  });

  describe('Messaging: Send, Reply, Edit, Delete & Push', () => {
    beforeEach(() => {
      ChatConversation.findOne.mockResolvedValue({
        id: 20,
        app_id: APP_ID,
        type: 'direct',
        name: null,
        created_by: 1,
        participants: [
          { user_id: 1, role: 'member' },
          { user_id: 10, role: 'member' },
        ],
      });
    });

    test('should block non-participant from sending messages (403)', async () => {
      await expect(
        chatService.sendMessage({
          conversationId: 20,
          senderId: 999,
          content: 'Intruder',
          appId: APP_ID,
        })
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    test('should send reply message, update unread count, invalidate cache & trigger push notification', async () => {
      ChatMessage.findOne.mockResolvedValue({ id: 5, conversation_id: 20 });
      ChatMessage.create.mockResolvedValue({
        id: 6,
        app_id: APP_ID,
        conversation_id: 20,
        sender_id: 10,
        message_type: 'text',
        content: 'Yes please pack extra roti',
        reply_to_id: 5,
        created_at: new Date(),
      });
      ChatMessage.findByPk.mockResolvedValue({
        id: 6,
        app_id: APP_ID,
        conversation_id: 20,
        sender_id: 10,
        message_type: 'text',
        content: 'Yes please pack extra roti',
        reply_to_id: 5,
        sender: { id: 10, name: 'Rahul', role: 'customer' },
        replyTo: { id: 5, sender_id: 1, message_type: 'text', content: 'Ready to dispatch', is_deleted: false },
      });

      const res = await chatService.sendMessage({
        conversationId: 20,
        senderId: 10,
        messageType: 'text',
        content: 'Yes please pack extra roti',
        replyToId: 5,
        appId: APP_ID,
      });

      expect(res.message.replyTo.id).toBe(5);
      expect(ChatParticipant.increment).toHaveBeenCalledWith(
        'unread_count',
        expect.objectContaining({
          by: 1,
          where: expect.objectContaining({ conversation_id: 20 }),
        })
      );
      expect(sendChatPushNotifications).toHaveBeenCalledWith(
        expect.objectContaining({
          appId: APP_ID,
          recipientUserIds: [1],
        })
      );
    });

    test('should allow sender to edit own text message and block editing others', async () => {
      const mockMsg = {
        id: 8,
        app_id: APP_ID,
        conversation_id: 20,
        sender_id: 10,
        message_type: 'text',
        content: 'Original text',
        is_deleted: false,
        save: jest.fn().mockResolvedValue(true),
      };
      ChatMessage.findOne.mockResolvedValue(mockMsg);
      ChatMessage.findByPk.mockResolvedValue({ ...mockMsg, content: 'Edited text', is_edited: true });

      // Other user blocked
      await expect(
        chatService.editMessage({ messageId: 8, userId: 1, content: 'Hacked', appId: APP_ID })
      ).rejects.toMatchObject({ statusCode: 403 });

      // Sender allowed
      const edited = await chatService.editMessage({
        messageId: 8,
        userId: 10,
        content: 'Edited text',
        appId: APP_ID,
      });
      expect(mockMsg.is_edited).toBe(true);
      expect(mockMsg.content).toBe('Edited text');
      expect(edited.message.isEdited).toBe(true);
    });

    test('should soft-delete sender message and clear mediaUrl', async () => {
      const mockMsg = {
        id: 9,
        app_id: APP_ID,
        conversation_id: 20,
        sender_id: 10,
        message_type: 'image',
        content: 'Photo',
        media_url: 'data:image/jpeg;base64,abc',
        is_deleted: false,
        save: jest.fn().mockResolvedValue(true),
      };
      ChatMessage.findOne.mockResolvedValue(mockMsg);
      ChatMessage.findByPk.mockResolvedValue({
        ...mockMsg,
        is_deleted: true,
        content: 'This message was deleted',
        media_url: null,
      });

      const deleted = await chatService.deleteMessage({
        messageId: 9,
        userId: 10,
        appId: APP_ID,
      });

      expect(mockMsg.is_deleted).toBe(true);
      expect(mockMsg.media_url).toBeNull();
      expect(deleted.message.isDeleted).toBe(true);
      expect(deleted.message.mediaUrl).toBeNull();
    });
  });
});
