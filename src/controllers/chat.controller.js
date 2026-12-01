/**
 * Chat REST Controller
 * Delegates to chat.service and broadcasts real-time updates via Socket.IO when available.
 */

const chatService = require('../services/chat.service');
const { AppError } = require('../middleware/errorHandler');
const config = require('../config');

const emitToConversation = (req, conversationId, memberUserIds, event, payload) => {
  const io = req.app.get('io');
  if (!io) return;

  io.to(`conv:${conversationId}`).emit(event, payload);
  (memberUserIds || []).forEach((uid) => {
    io.to(`user:${req.appId}:${uid}`).emit('conversation:updated', {
      conversationId,
      event,
      payload,
    });
  });
};

const getContacts = async (req, res, next) => {
  try {
    const contacts = await chatService.getEligibleContacts(req.user, req.appId);
    res.status(200).json({
      success: true,
      data: contacts,
      message: 'Chat contacts retrieved',
    });
  } catch (error) {
    next(error);
  }
};

const getConversations = async (req, res, next) => {
  try {
    const conversations = await chatService.getUserConversations(req.user.id, req.appId);
    res.status(200).json({
      success: true,
      data: conversations,
      message: 'Conversations retrieved',
    });
  } catch (error) {
    next(error);
  }
};

const createOrGetDirectChat = async (req, res, next) => {
  try {
    const { targetUserId } = req.body;
    const conversation = await chatService.getOrCreateDirectConversation(
      req.user.id,
      targetUserId,
      req.appId
    );
    res.status(200).json({
      success: true,
      data: conversation,
      message: 'Direct conversation ready',
    });
  } catch (error) {
    next(error);
  }
};

const createGroup = async (req, res, next) => {
  try {
    const { name, description, memberIds } = req.body;
    const group = await chatService.createGroupConversation(
      req.user,
      { name, description, memberIds },
      req.appId
    );

    const io = req.app.get('io');
    if (io && group?.participants) {
      group.participants.forEach((p) => {
        io.to(`user:${req.appId}:${p.userId || p.id}`).emit('conversation:updated', {
          conversationId: group.id,
          event: 'group:created',
          payload: group,
        });
      });
    }

    res.status(201).json({
      success: true,
      data: group,
      message: 'Group created successfully',
    });
  } catch (error) {
    next(error);
  }
};

const addGroupMembers = async (req, res, next) => {
  try {
    const { memberIds } = req.body;
    const result = await chatService.addGroupMembers(
      req.user,
      req.params.id,
      memberIds,
      req.appId
    );
    res.status(200).json({
      success: true,
      data: result,
      message: 'Members added to group',
    });
  } catch (error) {
    next(error);
  }
};

const removeGroupMember = async (req, res, next) => {
  try {
    const result = await chatService.removeGroupMember(
      req.user,
      req.params.id,
      req.params.userId,
      req.appId
    );
    const io = req.app.get('io');
    if (io) {
      io.to(`conv:${result.conversationId}`).emit('conversation:updated', {
        conversationId: result.conversationId,
        event: 'group:member_removed',
        payload: result,
      });
    }
    res.status(200).json({
      success: true,
      data: result,
      message: 'Member removed from group',
    });
  } catch (error) {
    next(error);
  }
};

const getMessages = async (req, res, next) => {
  try {
    const { page, pageSize } = req.query;
    const result = await chatService.getMessages(req.params.id, req.user.id, req.appId, {
      page,
      pageSize,
    });
    res.status(200).json({
      success: true,
      data: result,
      message: 'Messages retrieved',
    });
  } catch (error) {
    next(error);
  }
};

const sendMessage = async (req, res, next) => {
  try {
    const { messageType = 'text', content, mediaUrl, replyToId } = req.body;
    const { message, memberUserIds } = await chatService.sendMessage({
      conversationId: req.params.id,
      senderId: req.user.id,
      messageType,
      content,
      mediaUrl,
      replyToId,
      appId: req.appId,
    });

    emitToConversation(req, message.conversationId, memberUserIds, 'message:new', message);

    res.status(201).json({
      success: true,
      data: message,
      message: 'Message sent',
    });
  } catch (error) {
    next(error);
  }
};

const editMessage = async (req, res, next) => {
  try {
    const { content } = req.body;
    const { message, memberUserIds } = await chatService.editMessage({
      messageId: req.params.messageId,
      userId: req.user.id,
      content,
      appId: req.appId,
    });

    emitToConversation(req, message.conversationId, memberUserIds, 'message:updated', message);

    res.status(200).json({
      success: true,
      data: message,
      message: 'Message updated',
    });
  } catch (error) {
    next(error);
  }
};

const deleteMessage = async (req, res, next) => {
  try {
    const { message, memberUserIds } = await chatService.deleteMessage({
      messageId: req.params.messageId,
      userId: req.user.id,
      appId: req.appId,
    });

    emitToConversation(req, message.conversationId, memberUserIds, 'message:deleted', message);

    res.status(200).json({
      success: true,
      data: message,
      message: 'Message deleted',
    });
  } catch (error) {
    next(error);
  }
};

const markAsRead = async (req, res, next) => {
  try {
    const result = await chatService.markConversationRead(
      req.params.id,
      req.user.id,
      req.appId
    );
    const io = req.app.get('io');
    if (io) {
      io.to(`conv:${result.conversationId}`).emit('conversation:read_receipt', {
        conversationId: result.conversationId,
        userId: req.user.id,
      });
    }
    res.status(200).json({
      success: true,
      data: { conversationId: result.conversationId },
      message: 'Conversation marked as read',
    });
  } catch (error) {
    next(error);
  }
};

const sendTyping = async (req, res, next) => {
  try {
    const isTyping = Boolean(req.body?.isTyping);
    const result = await chatService.setTypingStatus(
      req.params.id,
      req.user,
      isTyping,
      req.appId
    );
    const io = req.app.get('io');
    if (io) {
      io.to(`conv:${result.conversationId}`).emit('typing:update', result);
    }
    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Validated base64 image upload endpoint for cross-device reliable image messaging
 */
const uploadImage = async (req, res, next) => {
  try {
    const { base64, mimeType = 'image/jpeg' } = req.body;

    if (!base64 || typeof base64 !== 'string') {
      throw new AppError('Image base64 data is required', 400);
    }

    const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowedMimes.includes(mimeType.toLowerCase())) {
      throw new AppError('Unsupported image format. Use JPEG, PNG, or WEBP.', 400);
    }

    const dataUri = base64.startsWith('data:image/')
      ? base64
      : `data:${mimeType};base64,${base64}`;

    if (Buffer.byteLength(dataUri, 'utf8') > config.media.maxImageSizeBytes) {
      throw new AppError('Image exceeds maximum allowed size', 400);
    }

    res.status(200).json({
      success: true,
      data: { mediaUrl: dataUri },
      message: 'Image processed successfully',
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getContacts,
  getConversations,
  createOrGetDirectChat,
  createGroup,
  addGroupMembers,
  removeGroupMember,
  getMessages,
  sendMessage,
  editMessage,
  deleteMessage,
  markAsRead,
  sendTyping,
  uploadImage,
};
