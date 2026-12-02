/**
 * Chat Business Logic Service
 * Shared by both REST API controllers and Socket.IO real-time handlers.
 * Enforces participant authorization, caching, multi-app isolation (app_id), and push notifications.
 */

const { Op } = require('sequelize');
const {
  User,
  OwnerProfile,
  Order,
  Subscription,
  ChatConversation,
  ChatParticipant,
  ChatMessage,
} = require('../models');
const { AppError } = require('../middleware/errorHandler');
const cache = require('./cache.service');
const { sendChatPushNotifications } = require('./push.service');
const config = require('../config');

const USER_PUBLIC_ATTRS = ['id', 'name', 'phone', 'role', 'last_seen_at'];
const ONLINE_WINDOW_MS = 60 * 1000;

const isRecentlyActive = (lastSeenAt) => {
  if (!lastSeenAt) return false;
  const ts = new Date(lastSeenAt).getTime();
  return !Number.isNaN(ts) && Date.now() - ts < ONLINE_WINDOW_MS;
};

/**
 * Resolve display name for a user (business name for owner if available, else user name/phone).
 */
const formatUserSummary = (userObj, appId) => {
  if (!userObj) return null;
  const plain = typeof userObj.toJSON === 'function' ? userObj.toJSON() : userObj;
  const displayName =
    plain.ownerProfile?.business_name || plain.name || plain.phone || `User #${plain.id}`;
  const socketOnline = appId ? cache.isUserOnline(appId, plain.id) : false;
  return {
    id: plain.id,
    name: plain.name || plain.phone || `User #${plain.id}`,
    displayName,
    phone: plain.phone,
    role: plain.role,
    businessName: plain.ownerProfile?.business_name || null,
    isOnline: socketOnline || isRecentlyActive(plain.last_seen_at),
  };
};

/**
 * Verify that `userId` is an active participant of `conversationId` within `appId`.
 * Uses in-memory cache for fast authorization on WebSocket typing & messaging events.
 */
const verifyParticipant = async (conversationId, userId, appId) => {
  const convId = parseInt(conversationId, 10);
  if (!convId || Number.isNaN(convId)) {
    throw new AppError('Invalid conversation ID', 400);
  }

  const cacheKey = `conv_members:${convId}`;
  let cached = await cache.getAsync(cacheKey);

  if (!cached) {
    const conv = await ChatConversation.findOne({
      where: { id: convId, is_active: true },
      include: [
        {
          model: ChatParticipant,
          as: 'participants',
          where: { is_active: true },
          required: false,
        },
      ],
    });

    if (!conv) {
      throw new AppError('Conversation not found', 404);
    }

    cached = {
      id: conv.id,
      app_id: conv.app_id,
      type: conv.type,
      name: conv.name,
      created_by: conv.created_by,
      members: (conv.participants || []).map((p) => ({
        user_id: p.user_id,
        role: p.role,
      })),
    };
    await cache.setAsync(cacheKey, cached);
  }

  if (cached.app_id !== appId) {
    throw new AppError('Conversation does not belong to this application', 403);
  }

  const membership = cached.members.find((m) => m.user_id === userId);
  if (!membership) {
    throw new AppError('You are not a participant of this conversation', 403);
  }

  return {
    conversation: cached,
    membership,
    memberUserIds: cached.members.map((m) => m.user_id),
  };
};

/**
 * Fetch eligible chat contacts:
 * - For `homemade_tiffin` Owner: distinct customers with at least one `delivered` order.
 * - For `homemade_tiffin` Customer: all active Owners (tiffin providers).
 * - For any other `app_id`: all other active users (multi-app plug-and-play).
 */
const getEligibleContacts = async (currentUser, appId) => {
  let contacts = [];

  if (appId === 'homemade_tiffin' && currentUser.role === 'owner') {
    const [deliveredOrders, subscriptions] = await Promise.all([
      Order.findAll({
        where: {
          owner_id: currentUser.id,
          order_status: 'delivered',
        },
        include: [
          {
            model: User,
            as: 'customer',
            attributes: USER_PUBLIC_ATTRS,
            where: { is_active: true },
          },
        ],
        order: [['created_at', 'DESC']],
      }),
      Subscription.findAll({
        where: {
          owner_id: currentUser.id,
          status: { [Op.ne]: 'cancelled' },
        },
        include: [
          {
            model: User,
            as: 'customer',
            attributes: USER_PUBLIC_ATTRS,
            where: { is_active: true },
          },
        ],
        order: [['created_at', 'DESC']],
      }),
    ]);

    const customerMap = new Map();
    for (const ord of deliveredOrders) {
      if (ord.customer && !customerMap.has(ord.customer.id)) {
        customerMap.set(ord.customer.id, {
          ...formatUserSummary(ord.customer, appId),
          lastOrderNumber: ord.order_number,
          lastOrderDate: ord.order_date,
        });
      }
    }
    for (const sub of subscriptions) {
      if (sub.customer && !customerMap.has(sub.customer.id)) {
        customerMap.set(sub.customer.id, {
          ...formatUserSummary(sub.customer, appId),
          subscriptionStatus: sub.status,
          subscriptionEndDate: sub.end_date,
        });
      }
    }
    contacts = Array.from(customerMap.values());
  } else if (appId === 'homemade_tiffin' && currentUser.role === 'customer') {
    const owners = await User.findAll({
      where: {
        role: 'owner',
        is_active: true,
        id: { [Op.ne]: currentUser.id },
      },
      attributes: USER_PUBLIC_ATTRS,
      include: [
        {
          model: OwnerProfile,
          as: 'ownerProfile',
          where: { is_active: true },
          required: false,
        },
      ],
      order: [['name', 'ASC']],
    });

    contacts = owners.map((o) => ({
      ...formatUserSummary(o, appId),
      city: o.ownerProfile?.city || null,
      description: o.ownerProfile?.description || null,
      deliveryAvailable: o.ownerProfile?.delivery_available !== false,
      pickupAvailable: o.ownerProfile?.pickup_available !== false,
    }));
  } else {
    const users = await User.findAll({
      where: {
        is_active: true,
        id: { [Op.ne]: currentUser.id },
      },
      attributes: USER_PUBLIC_ATTRS,
      limit: 100,
    });
    contacts = users.map((u) => formatUserSummary(u, appId));
  }

  // Attach existing direct conversation ID if one already exists
  if (contacts.length > 0) {
    const directKeys = contacts.map((c) => {
      const low = Math.min(currentUser.id, c.id);
      const high = Math.max(currentUser.id, c.id);
      return `${appId}:${low}:${high}`;
    });

    const existingDirects = await ChatConversation.findAll({
      where: {
        app_id: appId,
        type: 'direct',
        direct_key: { [Op.in]: directKeys },
        is_active: true,
      },
      attributes: ['id', 'direct_key', 'last_message_text', 'last_message_at'],
    });

    const directMap = new Map(existingDirects.map((d) => [d.direct_key, d]));
    contacts = contacts.map((c) => {
      const low = Math.min(currentUser.id, c.id);
      const high = Math.max(currentUser.id, c.id);
      const existing = directMap.get(`${appId}:${low}:${high}`);
      return {
        ...c,
        conversationId: existing ? existing.id : null,
        lastMessageText: existing ? existing.last_message_text : null,
        lastMessageAt: existing ? existing.last_message_at : null,
      };
    });
  }

  return contacts;
};

/**
 * List all conversations (direct + group) for a user, cached for fast retrieval.
 */
const getUserConversations = async (userId, appId) => {
  const cacheKey = `user_convs:${appId}:${userId}`;
  let conversations = await cache.getAsync(cacheKey);

  if (!conversations) {
    const myMemberships = await ChatParticipant.findAll({
      where: { user_id: userId, is_active: true },
      attributes: ['conversation_id', 'unread_count', 'role', 'last_read_at'],
    });

    if (myMemberships.length === 0) {
      return [];
    }

    const convIds = myMemberships.map((m) => m.conversation_id);
    const membershipMap = new Map(myMemberships.map((m) => [m.conversation_id, m]));

    const rows = await ChatConversation.findAll({
      where: {
        id: { [Op.in]: convIds },
        app_id: appId,
        is_active: true,
      },
      include: [
        {
          model: ChatParticipant,
          as: 'participants',
          where: { is_active: true },
          required: false,
          include: [
            {
              model: User,
              as: 'user',
              attributes: USER_PUBLIC_ATTRS,
              include: [
                {
                  model: OwnerProfile,
                  as: 'ownerProfile',
                  attributes: ['business_name', 'city'],
                  required: false,
                },
              ],
            },
          ],
        },
      ],
      order: [
        ['last_message_at', 'DESC'],
        ['updated_at', 'DESC'],
      ],
    });

    conversations = rows.map((conv) => {
      const plain = conv.toJSON();
      const myMeta = membershipMap.get(plain.id);
      const participants = (plain.participants || []).map((p) => ({
        userId: p.user_id,
        role: p.role,
        ...formatUserSummary(p.user, appId),
      }));

      const peer =
        plain.type === 'direct'
          ? participants.find((p) => p.userId !== userId) || participants[0] || null
          : null;

      return {
        id: plain.id,
        appId: plain.app_id,
        type: plain.type,
        name: plain.type === 'group' ? plain.name : peer?.displayName || 'Chat',
        description: plain.description,
        createdBy: plain.created_by,
        myRole: myMeta?.role || 'member',
        unreadCount: myMeta?.unread_count || 0,
        lastMessageText: plain.last_message_text,
        lastMessageAt: plain.last_message_at,
        peer,
        participants,
        participantCount: participants.length,
        updatedAt: plain.updated_at,
      };
    });

    await cache.setAsync(cacheKey, conversations, 30);
  }

  // Always refresh live online status on cached entries
  const participantIds = [
    ...new Set(
      conversations.flatMap((c) => (c.participants || []).map((p) => p.id)).filter(Boolean)
    ),
  ];
  const lastSeenMap = new Map();
  if (participantIds.length > 0) {
    const freshUsers = await User.findAll({
      where: { id: { [Op.in]: participantIds } },
      attributes: ['id', 'last_seen_at'],
    }).catch(() => []);
    freshUsers.forEach((u) => lastSeenMap.set(u.id, u.last_seen_at));
  }

  const checkOnline = (uid) =>
    cache.isUserOnline(appId, uid) || isRecentlyActive(lastSeenMap.get(uid));

  return conversations.map((c) => ({
    ...c,
    peer: c.peer ? { ...c.peer, isOnline: checkOnline(c.peer.id) } : null,
    participants: (c.participants || []).map((p) => ({
      ...p,
      isOnline: checkOnline(p.id),
    })),
  }));
};

/**
 * Get or create a 1-to-1 direct conversation between currentUserId and targetUserId.
 */
const getOrCreateDirectConversation = async (currentUserId, targetUserId, appId) => {
  const targetId = parseInt(targetUserId, 10);
  if (!targetId || Number.isNaN(targetId)) {
    throw new AppError('Valid targetUserId is required', 400);
  }
  if (targetId === currentUserId) {
    throw new AppError('Cannot start a chat with yourself', 400);
  }

  const targetUser = await User.findOne({
    where: { id: targetId, is_active: true },
    attributes: USER_PUBLIC_ATTRS,
    include: [{ model: OwnerProfile, as: 'ownerProfile', required: false }],
  });

  if (!targetUser) {
    throw new AppError('Target user not found', 404);
  }

  const low = Math.min(currentUserId, targetId);
  const high = Math.max(currentUserId, targetId);
  const directKey = `${appId}:${low}:${high}`;

  let conv = await ChatConversation.findOne({
    where: { direct_key: directKey },
  });

  if (!conv) {
    conv = await ChatConversation.create({
      app_id: appId,
      type: 'direct',
      created_by: currentUserId,
      direct_key: directKey,
      last_message_at: new Date(),
    });

    await ChatParticipant.bulkCreate([
      { conversation_id: conv.id, user_id: currentUserId, role: 'member' },
      { conversation_id: conv.id, user_id: targetId, role: 'member' },
    ]);

    cache.invalidateConversation(conv.id, [currentUserId, targetId], appId);
  }

  const allUserConvs = await getUserConversations(currentUserId, appId);
  return allUserConvs.find((c) => c.id === conv.id) || { id: conv.id, type: 'direct' };
};

/**
 * Create a new group chat (Owner-only in Homemade Tiffin).
 */
const createGroupConversation = async (currentUser, { name, description = '', memberIds = [] }, appId) => {
  if (currentUser.role === 'customer') {
    throw new AppError('Only owners can create groups', 403);
  }

  if (!name || !String(name).trim()) {
    throw new AppError('Group name is required', 400);
  }

  const cleanName = String(name).trim().slice(0, 150);
  const cleanMemberIds = [
    ...new Set(
      (Array.isArray(memberIds) ? memberIds : [])
        .map((id) => parseInt(id, 10))
        .filter((id) => id && !Number.isNaN(id) && id !== currentUser.id)
    ),
  ];

  if (cleanMemberIds.length === 0) {
    throw new AppError('Please select at least one user to add to the group', 400);
  }

  // Verify members exist
  const validUsers = await User.findAll({
    where: { id: { [Op.in]: cleanMemberIds }, is_active: true },
    attributes: ['id'],
  });
  const validIds = validUsers.map((u) => u.id);

  if (validIds.length === 0) {
    throw new AppError('No valid users found to add', 400);
  }

  const conv = await ChatConversation.create({
    app_id: appId,
    type: 'group',
    name: cleanName,
    description: description ? String(description).trim() : null,
    created_by: currentUser.id,
    last_message_text: `Group "${cleanName}" created`,
    last_message_at: new Date(),
  });

  const participantsData = [
    { conversation_id: conv.id, user_id: currentUser.id, role: 'admin' },
    ...validIds.map((uid) => ({
      conversation_id: conv.id,
      user_id: uid,
      role: 'member',
    })),
  ];
  await ChatParticipant.bulkCreate(participantsData);

  // Create initial system message
  await ChatMessage.create({
    app_id: appId,
    conversation_id: conv.id,
    sender_id: currentUser.id,
    message_type: 'system',
    content: `Group "${cleanName}" created with ${validIds.length} member(s)`,
  });

  cache.invalidateConversation(conv.id, [currentUser.id, ...validIds], appId);

  const list = await getUserConversations(currentUser.id, appId);
  return list.find((c) => c.id === conv.id) || conv;
};

/**
 * Add members to an existing group (Owner / Group Admin only).
 */
const addGroupMembers = async (currentUser, conversationId, memberIds = [], appId) => {
  if (currentUser.role === 'customer') {
    throw new AppError('Only owners can add members to groups', 403);
  }

  const { conversation, membership, memberUserIds } = await verifyParticipant(
    conversationId,
    currentUser.id,
    appId
  );

  if (conversation.type !== 'group') {
    throw new AppError('Members can only be added to group conversations', 400);
  }

  if (membership.role !== 'admin') {
    throw new AppError('Only the group admin can add members', 403);
  }

  const newIds = [
    ...new Set(
      (Array.isArray(memberIds) ? memberIds : [])
        .map((id) => parseInt(id, 10))
        .filter((id) => id && !Number.isNaN(id) && !memberUserIds.includes(id))
    ),
  ];

  if (newIds.length === 0) {
    throw new AppError('No new users selected to add', 400);
  }

  const validUsers = await User.findAll({
    where: { id: { [Op.in]: newIds }, is_active: true },
    attributes: ['id', 'name'],
  });

  if (validUsers.length === 0) {
    throw new AppError('Selected users were not found', 404);
  }

  for (const u of validUsers) {
    const [participant, created] = await ChatParticipant.findOrCreate({
      where: { conversation_id: conversation.id, user_id: u.id },
      defaults: { conversation_id: conversation.id, user_id: u.id, role: 'member', is_active: true },
    });
    if (!created && !participant.is_active) {
      participant.is_active = true;
      await participant.save();
    }
  }

  const names = validUsers.map((u) => u.name || `User #${u.id}`).join(', ');
  await ChatMessage.create({
    app_id: appId,
    conversation_id: conversation.id,
    sender_id: currentUser.id,
    message_type: 'system',
    content: `Added ${names} to the group`,
  });

  const allMemberIds = [...memberUserIds, ...validUsers.map((u) => u.id)];
  await cache.invalidateConversationAsync(conversation.id, allMemberIds, appId);

  return { addedCount: validUsers.length, addedUserIds: validUsers.map((u) => u.id) };
};

/**
 * Remove a member from an existing group (Owner / Group Admin only).
 */
const removeGroupMember = async (currentUser, conversationId, targetUserId, appId) => {
  if (currentUser.role === 'customer') {
    throw new AppError('Only owners can remove members from groups', 403);
  }

  const targetId = parseInt(targetUserId, 10);
  if (!targetId || Number.isNaN(targetId)) {
    throw new AppError('Valid member user ID is required', 400);
  }

  if (targetId === currentUser.id) {
    throw new AppError('You cannot remove yourself as the group admin', 400);
  }

  const { conversation, membership, memberUserIds } = await verifyParticipant(
    conversationId,
    currentUser.id,
    appId
  );

  if (conversation.type !== 'group') {
    throw new AppError('Members can only be removed from group conversations', 400);
  }

  if (membership.role !== 'admin') {
    throw new AppError('Only the group admin can remove members', 403);
  }

  const participant = await ChatParticipant.findOne({
    where: { conversation_id: conversation.id, user_id: targetId, is_active: true },
  });

  if (!participant) {
    throw new AppError('User is not an active member of this group', 404);
  }

  participant.is_active = false;
  await participant.save();

  const targetUser = await User.findByPk(targetId, { attributes: ['id', 'name'] });
  const targetName = targetUser?.name || `User #${targetId}`;

  await ChatMessage.create({
    app_id: appId,
    conversation_id: conversation.id,
    sender_id: currentUser.id,
    message_type: 'system',
    content: `Removed ${targetName} from the group`,
  });

  await cache.invalidateConversationAsync(conversation.id, [...memberUserIds, targetId], appId);

  return { removedUserId: targetId, conversationId: conversation.id };
};

/**
 * Hydrate a ChatMessage with sender and replyTo info cleanly.
 */
const formatMessage = (msg) => {
  const plain = typeof msg.toJSON === 'function' ? msg.toJSON() : msg;
  return {
    id: plain.id,
    appId: plain.app_id,
    conversationId: plain.conversation_id,
    senderId: plain.sender_id,
    sender: plain.sender ? formatUserSummary(plain.sender) : null,
    messageType: plain.message_type,
    content: plain.is_deleted ? 'This message was deleted' : plain.content,
    mediaUrl: plain.is_deleted ? null : plain.media_url,
    replyToId: plain.reply_to_id,
    replyTo: plain.replyTo
      ? {
          id: plain.replyTo.id,
          senderId: plain.replyTo.sender_id,
          senderName:
            plain.replyTo.sender?.ownerProfile?.business_name ||
            plain.replyTo.sender?.name ||
            plain.replyTo.sender?.phone ||
            'User',
          messageType: plain.replyTo.message_type,
          content: plain.replyTo.is_deleted
            ? 'This message was deleted'
            : plain.replyTo.message_type === 'image'
            ? '📷 Photo'
            : plain.replyTo.content,
          isDeleted: plain.replyTo.is_deleted,
        }
      : null,
    isEdited: Boolean(plain.is_edited),
    editedAt: plain.edited_at,
    isDeleted: Boolean(plain.is_deleted),
    deletedAt: plain.deleted_at,
    createdAt: plain.created_at || plain.createdAt,
    updatedAt: plain.updated_at || plain.updatedAt,
  };
};

const MESSAGE_INCLUDE = [
  {
    model: User,
    as: 'sender',
    attributes: USER_PUBLIC_ATTRS,
    include: [{ model: OwnerProfile, as: 'ownerProfile', attributes: ['business_name'], required: false }],
  },
  {
    model: ChatMessage,
    as: 'replyTo',
    attributes: ['id', 'sender_id', 'message_type', 'content', 'is_deleted'],
    include: [
      {
        model: User,
        as: 'sender',
        attributes: USER_PUBLIC_ATTRS,
        include: [{ model: OwnerProfile, as: 'ownerProfile', attributes: ['business_name'], required: false }],
      },
    ],
  },
];

/**
 * Retrieve paginated message history for a conversation (cached).
 */
const getMessages = async (conversationId, userId, appId, { page = 1, pageSize = 50 } = {}) => {
  const { conversation, memberUserIds } = await verifyParticipant(conversationId, userId, appId);

  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedSize = Math.min(100, Math.max(1, parseInt(pageSize, 10) || 50));
  const cacheKey = `conv_msgs:${conversation.id}:p:${parsedPage}:s:${parsedSize}`;

  let peerOnline = false;
  if (conversation.type === 'direct') {
    const peerId = (memberUserIds || []).find((uid) => uid !== userId);
    if (peerId) {
      if (cache.isUserOnline(appId, peerId)) {
        peerOnline = true;
      } else {
        const peerUser = await User.findByPk(peerId, { attributes: ['id', 'last_seen_at'] }).catch(
          () => null
        );
        peerOnline = isRecentlyActive(peerUser?.last_seen_at);
      }
    }
  }

  const otherParticipants = await ChatParticipant.findAll({
    where: {
      conversation_id: conversation.id,
      is_active: true,
      user_id: { [Op.ne]: userId },
    },
    attributes: ['user_id', 'last_read_at'],
  });

  let peerLastReadAt = null;
  if (otherParticipants.length > 0 && otherParticipants.every((p) => Boolean(p.last_read_at))) {
    const timestamps = otherParticipants.map((p) => new Date(p.last_read_at).getTime());
    peerLastReadAt = new Date(Math.min(...timestamps)).toISOString();
  }

  const cached = await cache.getAsync(cacheKey);
  if (cached) {
    return {
      ...cached,
      peerOnline,
      peerLastReadAt,
      typingUsers: await cache.getTypingUsersAsync(appId, conversation.id, userId),
    };
  }

  const offset = (parsedPage - 1) * parsedSize;
  const { count, rows } = await ChatMessage.findAndCountAll({
    where: { conversation_id: conversation.id, app_id: appId },
    include: MESSAGE_INCLUDE,
    order: [['created_at', 'DESC'], ['id', 'DESC']],
    limit: parsedSize,
    offset,
  });

  // Reverse so client receives chronological ascending order for rendering
  const items = rows.map(formatMessage).reverse();

  const result = {
    items,
    pagination: {
      totalItems: count,
      totalPages: Math.ceil(count / parsedSize),
      currentPage: parsedPage,
      pageSize: parsedSize,
    },
  };

  await cache.setAsync(cacheKey, result, 45);
  return {
    ...result,
    peerOnline,
    peerLastReadAt,
    typingUsers: await cache.getTypingUsersAsync(appId, conversation.id, userId),
  };
};

/**
 * Send a text or image message (with optional replyToId).
 */
const sendMessage = async ({
  conversationId,
  senderId,
  messageType = 'text',
  content = '',
  mediaUrl = null,
  replyToId = null,
  appId,
}) => {
  const { conversation, memberUserIds } = await verifyParticipant(conversationId, senderId, appId);

  if (!['text', 'image'].includes(messageType)) {
    throw new AppError('Invalid messageType. Must be text or image', 400);
  }

  const cleanContent = content ? String(content).trim() : '';

  if (messageType === 'text' && !cleanContent) {
    throw new AppError('Message content cannot be empty', 400);
  }

  if (messageType === 'image') {
    if (!mediaUrl || typeof mediaUrl !== 'string') {
      throw new AppError('Image mediaUrl is required for image messages', 400);
    }
    const byteLength = Buffer.byteLength(mediaUrl, 'utf8');
    if (byteLength > config.media.maxImageSizeBytes) {
      throw new AppError('Image exceeds maximum allowed size', 400);
    }
  }

  if (replyToId) {
    const targetReply = await ChatMessage.findOne({
      where: { id: replyToId, conversation_id: conversation.id },
      attributes: ['id'],
    });
    if (!targetReply) {
      throw new AppError('Reply target message not found in this conversation', 404);
    }
  }

  const created = await ChatMessage.create({
    app_id: appId,
    conversation_id: conversation.id,
    sender_id: senderId,
    message_type: messageType,
    content: cleanContent || null,
    media_url: messageType === 'image' ? mediaUrl : null,
    reply_to_id: replyToId || null,
  });

  const previewText =
    messageType === 'image' ? (cleanContent ? `📷 ${cleanContent}` : '📷 Photo') : cleanContent;

  await ChatConversation.update(
    {
      last_message_id: created.id,
      last_message_text: previewText.slice(0, 200),
      last_message_at: created.created_at || new Date(),
    },
    { where: { id: conversation.id } }
  );

  // Increment unread_count for all other active participants
  const recipientUserIds = memberUserIds.filter((uid) => uid !== senderId);
  if (recipientUserIds.length > 0) {
    await ChatParticipant.increment('unread_count', {
      by: 1,
      where: {
        conversation_id: conversation.id,
        user_id: { [Op.in]: recipientUserIds },
        is_active: true,
      },
    });
  }

  await cache.invalidateConversationAsync(conversation.id, memberUserIds, appId);

  const hydrated = await ChatMessage.findByPk(created.id, { include: MESSAGE_INCLUDE });
  const formatted = formatMessage(hydrated || created);

  // Fire FCM push notifications asynchronously to recipients
  const senderDisplayName =
    formatted.sender?.displayName || formatted.sender?.name || 'New Message';

  await sendChatPushNotifications({
    appId,
    conversation,
    message: created,
    senderName: senderDisplayName,
    recipientUserIds,
  }).catch(() => null);

  return {
    message: formatted,
    memberUserIds,
    conversation,
  };
};

/**
 * Edit an existing text message (sender only).
 */
const editMessage = async ({ messageId, userId, content, appId }) => {
  const cleanContent = content ? String(content).trim() : '';
  if (!cleanContent) {
    throw new AppError('Updated message content cannot be empty', 400);
  }

  const msg = await ChatMessage.findOne({
    where: { id: messageId, app_id: appId },
  });

  if (!msg) {
    throw new AppError('Message not found', 404);
  }
  if (msg.sender_id !== userId) {
    throw new AppError('You can only edit your own messages', 403);
  }
  if (msg.is_deleted) {
    throw new AppError('Cannot edit a deleted message', 400);
  }
  if (msg.message_type !== 'text') {
    throw new AppError('Only text messages can be edited', 400);
  }

  const { memberUserIds } = await verifyParticipant(msg.conversation_id, userId, appId);

  msg.content = cleanContent;
  msg.is_edited = true;
  msg.edited_at = new Date();
  await msg.save();

  await ChatConversation.update(
    { last_message_text: cleanContent.slice(0, 200) },
    { where: { id: msg.conversation_id, last_message_id: msg.id } }
  );

  cache.invalidateConversation(msg.conversation_id, memberUserIds, appId);

  const hydrated = await ChatMessage.findByPk(msg.id, { include: MESSAGE_INCLUDE });
  return {
    message: formatMessage(hydrated || msg),
    memberUserIds,
  };
};

/**
 * Soft-delete an existing message (sender only).
 */
const deleteMessage = async ({ messageId, userId, appId }) => {
  const msg = await ChatMessage.findOne({
    where: { id: messageId, app_id: appId },
  });

  if (!msg) {
    throw new AppError('Message not found', 404);
  }
  if (msg.sender_id !== userId) {
    throw new AppError('You can only delete your own messages', 403);
  }

  const { memberUserIds } = await verifyParticipant(msg.conversation_id, userId, appId);

  msg.is_deleted = true;
  msg.deleted_at = new Date();
  msg.content = 'This message was deleted';
  msg.media_url = null;
  await msg.save();

  await ChatConversation.update(
    { last_message_text: '🚫 This message was deleted' },
    { where: { id: msg.conversation_id, last_message_id: msg.id } }
  );

  cache.invalidateConversation(msg.conversation_id, memberUserIds, appId);

  const hydrated = await ChatMessage.findByPk(msg.id, { include: MESSAGE_INCLUDE });
  return {
    message: formatMessage(hydrated || msg),
    memberUserIds,
  };
};

/**
 * Mark all messages in a conversation as read for `userId`.
 */
const markConversationRead = async (conversationId, userId, appId) => {
  const { conversation, memberUserIds } = await verifyParticipant(conversationId, userId, appId);

  await ChatParticipant.update(
    { unread_count: 0, last_read_at: new Date() },
    { where: { conversation_id: conversation.id, user_id: userId } }
  );

  cache.del(`user_convs:${appId}:${userId}`);
  return { conversationId: conversation.id, userId, memberUserIds };
};

/**
 * Update ephemeral typing state for HTTP/serverless polling fallback.
 */
const setTypingStatus = async (conversationId, user, isTyping, appId) => {
  const { conversation } = await verifyParticipant(conversationId, user.id, appId);
  const userName = user.name || user.phone || 'Someone';
  await cache.setTypingAsync(appId, conversation.id, user.id, userName, Boolean(isTyping));
  return { conversationId: conversation.id, userId: user.id, userName, isTyping: Boolean(isTyping) };
};

module.exports = {
  getEligibleContacts,
  getUserConversations,
  getOrCreateDirectConversation,
  createGroupConversation,
  addGroupMembers,
  removeGroupMember,
  verifyParticipant,
  getMessages,
  sendMessage,
  editMessage,
  deleteMessage,
  markConversationRead,
  setTypingStatus,
};
