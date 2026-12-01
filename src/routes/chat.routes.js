/**
 * Chat REST API Routes
 * Reusable across applications via JWT + X-App-Id scoping.
 */

const express = require('express');
const router = express.Router();
const chatController = require('../controllers/chat.controller');
const { authenticate } = require('../middleware/auth');
const { chatApiLimiter, messageSendLimiter } = require('../middleware/rateLimiter');

router.use(authenticate);
router.use(chatApiLimiter);

router.get('/contacts', chatController.getContacts);
router.get('/conversations', chatController.getConversations);
router.post('/conversations/direct', chatController.createOrGetDirectChat);
router.post('/conversations/group', chatController.createGroup);
router.post('/conversations/:id/members', chatController.addGroupMembers);
router.delete('/conversations/:id/members/:userId', chatController.removeGroupMember);

router.get('/conversations/:id/messages', chatController.getMessages);
router.post('/conversations/:id/messages', messageSendLimiter, chatController.sendMessage);
router.post('/conversations/:id/typing', chatController.sendTyping);
router.post('/conversations/:id/read', chatController.markAsRead);

router.patch('/messages/:messageId', chatController.editMessage);
router.delete('/messages/:messageId', chatController.deleteMessage);

router.post('/upload', messageSendLimiter, chatController.uploadImage);

module.exports = router;
