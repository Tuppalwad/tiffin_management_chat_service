/**
 * Socket.IO Real-Time Chat Gateway
 * Handles bidirectional messaging, typing indicators, edits, deletions, read receipts, and presence.
 */

const { Server } = require('socket.io');
const { authenticateSocket } = require('../middleware/auth');
const chatService = require('../services/chat.service');
const cache = require('../services/cache.service');
const config = require('../config');

const initializeChatSocket = (httpServer) => {
  const io = new Server(httpServer, {
    cors: {
      origin: config.cors.allowedOrigins === '*' ? '*' : config.cors.allowedOrigins.split(','),
      methods: ['GET', 'POST'],
    },
    maxHttpBufferSize: config.media.maxImageSizeBytes + 1024 * 1024,
  });

  io.use(authenticateSocket);

  io.on('connection', (socket) => {
    const userId = socket.user.id;
    const appId = socket.appId;
    const userName = socket.user.name || socket.user.phone || `User #${userId}`;

    // Personal multi-device room
    socket.join(`user:${appId}:${userId}`);

    const connectionCount = cache.addUserSocket(appId, userId, socket.id);
    if (connectionCount === 1) {
      io.emit('presence:update', { appId, userId, isOnline: true });
    }

    // Join conversation room (verifying membership first)
    socket.on('conversation:join', async ({ conversationId } = {}, ack) => {
      try {
        await chatService.verifyParticipant(conversationId, userId, appId);
        socket.join(`conv:${conversationId}`);
        if (typeof ack === 'function') ack({ ok: true, conversationId });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('conversation:leave', ({ conversationId } = {}) => {
      if (conversationId) {
        socket.leave(`conv:${conversationId}`);
      }
    });

    // Real-time typing indicators
    socket.on('typing:start', async ({ conversationId } = {}) => {
      try {
        await chatService.verifyParticipant(conversationId, userId, appId);
        socket.to(`conv:${conversationId}`).emit('typing:update', {
          conversationId: parseInt(conversationId, 10),
          userId,
          userName,
          isTyping: true,
        });
      } catch (_) {
        // Ignore unauthorized typing events silently
      }
    });

    socket.on('typing:stop', async ({ conversationId } = {}) => {
      try {
        await chatService.verifyParticipant(conversationId, userId, appId);
        socket.to(`conv:${conversationId}`).emit('typing:update', {
          conversationId: parseInt(conversationId, 10),
          userId,
          userName,
          isTyping: false,
        });
      } catch (_) {
        // Ignore unauthorized typing events silently
      }
    });

    // Send message (text, image, reply)
    socket.on('message:send', async (payload = {}, ack) => {
      try {
        const { conversationId, messageType = 'text', content, mediaUrl, replyToId } = payload;
        const { message, memberUserIds } = await chatService.sendMessage({
          conversationId,
          senderId: userId,
          messageType,
          content,
          mediaUrl,
          replyToId,
          appId,
        });

        io.to(`conv:${message.conversationId}`).emit('message:new', message);
        memberUserIds.forEach((uid) => {
          io.to(`user:${appId}:${uid}`).emit('conversation:updated', {
            conversationId: message.conversationId,
            event: 'message:new',
            payload: message,
          });
        });

        if (typeof ack === 'function') ack({ ok: true, data: message });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    // Edit own message
    socket.on('message:edit', async (payload = {}, ack) => {
      try {
        const { messageId, content } = payload;
        const { message, memberUserIds } = await chatService.editMessage({
          messageId,
          userId,
          content,
          appId,
        });

        io.to(`conv:${message.conversationId}`).emit('message:updated', message);
        memberUserIds.forEach((uid) => {
          io.to(`user:${appId}:${uid}`).emit('conversation:updated', {
            conversationId: message.conversationId,
            event: 'message:updated',
            payload: message,
          });
        });

        if (typeof ack === 'function') ack({ ok: true, data: message });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    // Delete own message
    socket.on('message:delete', async (payload = {}, ack) => {
      try {
        const { messageId } = payload;
        const { message, memberUserIds } = await chatService.deleteMessage({
          messageId,
          userId,
          appId,
        });

        io.to(`conv:${message.conversationId}`).emit('message:deleted', message);
        memberUserIds.forEach((uid) => {
          io.to(`user:${appId}:${uid}`).emit('conversation:updated', {
            conversationId: message.conversationId,
            event: 'message:deleted',
            payload: message,
          });
        });

        if (typeof ack === 'function') ack({ ok: true, data: message });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    // Mark conversation read
    socket.on('conversation:read', async ({ conversationId } = {}, ack) => {
      try {
        const result = await chatService.markConversationRead(conversationId, userId, appId);
        io.to(`conv:${result.conversationId}`).emit('conversation:read_receipt', {
          conversationId: result.conversationId,
          userId,
        });
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('disconnect', () => {
      const remaining = cache.removeUserSocket(appId, userId, socket.id);
      if (remaining === 0) {
        io.emit('presence:update', { appId, userId, isOnline: false });
      }
    });
  });

  return io;
};

module.exports = {
  initializeChatSocket,
};
