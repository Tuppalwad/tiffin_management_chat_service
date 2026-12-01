/**
 * Chat Push Notification Service (FCM)
 * Sends push notifications to recipient devices when new chat messages arrive.
 */

const { Op } = require('sequelize');
const { admin, firebaseApp } = require('../config/firebase');
const { User } = require('../models');

/**
 * Send push notifications to all recipients (excluding sender) of a chat message.
 */
const sendChatPushNotifications = async ({
  appId,
  conversation,
  message,
  senderName,
  recipientUserIds,
}) => {
  if (!firebaseApp || !Array.isArray(recipientUserIds) || recipientUserIds.length === 0) {
    return { sent: 0, skipped: true };
  }

  try {
    const recipients = await User.findAll({
      where: {
        id: { [Op.in]: recipientUserIds },
        fcm_token: { [Op.ne]: null },
      },
      attributes: ['id', 'fcm_token'],
    });

    if (!recipients || recipients.length === 0) {
      return { sent: 0 };
    }

    const title =
      conversation.type === 'group'
        ? `${conversation.name || 'Group Chat'}`
        : `${senderName || 'New Message'}`;

    const preview =
      message.message_type === 'image'
        ? '📷 Sent a photo'
        : String(message.content || '').slice(0, 120);

    const body =
      conversation.type === 'group' ? `${senderName || 'Someone'}: ${preview}` : preview;

    let sentCount = 0;

    await Promise.all(
      recipients.map(async (recipient) => {
        if (!recipient.fcm_token) return;
        try {
          await admin.messaging().send({
            token: recipient.fcm_token,
            notification: {
              title,
              body,
            },
            data: {
              type: 'chat',
              action: 'NEW_CHAT_MESSAGE',
              appId: String(appId || ''),
              conversationId: String(conversation.id),
              conversationType: String(conversation.type),
              messageId: String(message.id),
              senderId: String(message.sender_id),
              senderName: String(senderName || ''),
            },
            android: {
              priority: 'high',
              notification: {
                channelId: 'tiffin_notifications',
                sound: 'default',
                priority: 'high',
              },
            },
            apns: {
              headers: {
                'apns-priority': '10',
              },
              payload: {
                aps: {
                  sound: 'default',
                  'content-available': 1,
                },
              },
            },
          });
          sentCount += 1;
        } catch (err) {
          if (
            err.code === 'messaging/invalid-registration-token' ||
            err.code === 'messaging/registration-token-not-registered'
          ) {
            await User.update({ fcm_token: null }, { where: { id: recipient.id } }).catch(() => null);
          }
        }
      })
    );

    return { sent: sentCount };
  } catch (error) {
    console.error('❌ [Chat FCM] Error sending push:', error.message);
    return { sent: 0, error: error.message };
  }
};

module.exports = {
  sendChatPushNotifications,
};
