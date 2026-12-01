/**
 * Hybrid Redis + In-Memory LRU Cache Service for Chat Microservice
 * - Uses Redis (`ioredis`) when `REDIS_URL` is configured (shared across serverless instances).
 * - Falls back seamlessly to in-memory LRU+TTL cache when `REDIS_URL` is unset or in tests.
 * - Tracks online presence per appId + userId.
 */

const Redis = require('ioredis');
const config = require('../config');

class CacheService {
  constructor({
    redisUrl = process.env.REDIS_URL || null,
    ttlSeconds = config.cache.ttlSeconds,
    maxItems = config.cache.maxItems,
    keyPrefix = 'tiffin_chat:',
  } = {}) {
    this.ttlSeconds = ttlSeconds;
    this.ttlMs = ttlSeconds * 1000;
    this.maxItems = maxItems;
    this.keyPrefix = keyPrefix;
    this.store = new Map();
    this.onlineSockets = new Map(); // key: `${appId}:${userId}` -> Set<socketId>
    this.typingUsers = new Map(); // key: `${appId}:${conversationId}` -> Map<userId, { userName, expiresAt }>
    this.redis = null;
    this.redisReady = false;

    const shouldUseRedis = Boolean(redisUrl) && process.env.NODE_ENV !== 'test';
    if (shouldUseRedis) {
      try {
        const isTls = /^rediss:\/\//i.test(redisUrl);
        this.redis = new Redis(redisUrl, {
          keyPrefix: this.keyPrefix,
          maxRetriesPerRequest: 1,
          enableReadyCheck: true,
          connectTimeout: 3000,
          lazyConnect: true,
          ...(isTls ? { tls: { rejectUnauthorized: false } } : {}),
        });

        this.redis.on('ready', () => {
          this.redisReady = true;
        });
        this.redis.on('close', () => {
          this.redisReady = false;
        });
        this.redis.on('error', () => {
          this.redisReady = false;
        });
      } catch {
        this.redis = null;
      }
    }
  }

  async _ensureRedisConnected() {
    if (!this.redis) return false;
    if (this.redis.status === 'ready') return true;
    if (this.redis.status === 'wait') {
      try {
        await this.redis.connect();
        return this.redis.status === 'ready';
      } catch {
        return false;
      }
    }
    return this.redisReady;
  }

  // --- Synchronous L1 In-Memory Methods (preserved for Socket.IO & unit tests) ---
  get(key) {
    const entry = this.store.get(key);
    if (!entry) return null;

    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }

    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key, value, customTtlSeconds = null) {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxItems) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }

    const ttlMs = customTtlSeconds ? customTtlSeconds * 1000 : this.ttlMs;
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  del(key) {
    this.store.delete(key);
  }

  delByPrefix(prefix) {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
  }

  clear() {
    this.store.clear();
    this.onlineSockets.clear();
    this.typingUsers.clear();
  }

  invalidateConversation(conversationId, participantUserIds = [], appId = null) {
    this.del(`conv_members:${conversationId}`);
    this.delByPrefix(`conv_msgs:${conversationId}:`);
    if (appId && Array.isArray(participantUserIds)) {
      participantUserIds.forEach((uid) => {
        this.del(`user_convs:${appId}:${uid}`);
      });
    }
  }

  // --- Async Redis-Backed Methods (with L1 memory fallback) ---
  async getAsync(key) {
    if (await this._ensureRedisConnected()) {
      try {
        const raw = await this.redis.get(key);
        if (raw !== null) {
          return JSON.parse(raw);
        }
        return null;
      } catch {
        // Fallback to L1
      }
    }
    return this.get(key);
  }

  async setAsync(key, value, customTtlSeconds = null) {
    const ttl = customTtlSeconds || this.ttlSeconds;
    this.set(key, value, ttl);

    if (await this._ensureRedisConnected()) {
      try {
        await this.redis.set(key, JSON.stringify(value), 'EX', ttl);
      } catch {
        // Fail open
      }
    }
  }

  async delByPrefixAsync(prefix) {
    this.delByPrefix(prefix);
    if (await this._ensureRedisConnected()) {
      try {
        const fullPrefix = `${this.keyPrefix}${prefix}*`;
        let cursor = '0';
        do {
          const [nextCursor, keys] = await this.redis.scan(cursor, 'MATCH', fullPrefix, 'COUNT', 100);
          cursor = nextCursor;
          if (keys.length > 0) {
            const unprefixed = keys.map((k) =>
              k.startsWith(this.keyPrefix) ? k.slice(this.keyPrefix.length) : k
            );
            await this.redis.del(...unprefixed);
          }
        } while (cursor !== '0');
      } catch {
        // Fail open
      }
    }
  }

  async invalidateConversationAsync(conversationId, participantUserIds = [], appId = null) {
    this.invalidateConversation(conversationId, participantUserIds, appId);
    if (await this._ensureRedisConnected()) {
      try {
        const keys = [`conv_members:${conversationId}`];
        if (appId && Array.isArray(participantUserIds)) {
          participantUserIds.forEach((uid) => {
            keys.push(`user_convs:${appId}:${uid}`);
          });
        }
        await Promise.all([
          keys.length > 0 ? this.redis.del(...keys) : Promise.resolve(),
          this.delByPrefixAsync(`conv_msgs:${conversationId}:`),
        ]);
      } catch {
        // Fail open
      }
    }
  }

  // --- Real-Time Presence Tracking ---
  addUserSocket(appId, userId, socketId) {
    const key = `${appId}:${userId}`;
    if (!this.onlineSockets.has(key)) {
      this.onlineSockets.set(key, new Set());
    }
    this.onlineSockets.get(key).add(socketId);
    return this.onlineSockets.get(key).size;
  }

  removeUserSocket(appId, userId, socketId) {
    const key = `${appId}:${userId}`;
    const set = this.onlineSockets.get(key);
    if (!set) return 0;
    set.delete(socketId);
    if (set.size === 0) {
      this.onlineSockets.delete(key);
      return 0;
    }
    return set.size;
  }

  isUserOnline(appId, userId) {
    const key = `${appId}:${userId}`;
    const set = this.onlineSockets.get(key);
    return Boolean(set && set.size > 0);
  }

  getOnlineUserIds(appId) {
    const prefix = `${appId}:`;
    const ids = [];
    for (const [key, set] of this.onlineSockets.entries()) {
      if (key.startsWith(prefix) && set.size > 0) {
        ids.push(parseInt(key.slice(prefix.length), 10));
      }
    }
    return ids;
  }

  // --- Ephemeral Typing Indicator Tracking (Redis + Memory fallback) ---
  setTyping(appId, conversationId, userId, userName, isTyping, ttlMs = 4000) {
    const key = `${appId}:${conversationId}`;
    if (!this.typingUsers.has(key)) {
      this.typingUsers.set(key, new Map());
    }
    const convTyping = this.typingUsers.get(key);
    if (isTyping) {
      convTyping.set(userId, {
        userName: userName || 'Someone',
        expiresAt: Date.now() + ttlMs,
      });
    } else {
      convTyping.delete(userId);
    }
  }

  getTypingUsers(appId, conversationId, excludeUserId = null) {
    const key = `${appId}:${conversationId}`;
    const convTyping = this.typingUsers.get(key);
    if (!convTyping) return [];

    const now = Date.now();
    const active = [];
    for (const [uid, info] of convTyping.entries()) {
      if (now > info.expiresAt) {
        convTyping.delete(uid);
      } else if (uid !== excludeUserId) {
        active.push({ userId: uid, userName: info.userName });
      }
    }
    return active;
  }

  async setTypingAsync(appId, conversationId, userId, userName, isTyping, ttlSeconds = 5) {
    this.setTyping(appId, conversationId, userId, userName, isTyping, ttlSeconds * 1000);
    if (await this._ensureRedisConnected()) {
      try {
        const redisKey = `typing:${appId}:${conversationId}:${userId}`;
        if (isTyping) {
          await this.redis.set(redisKey, JSON.stringify({ userId, userName: userName || 'Someone' }), 'EX', ttlSeconds);
        } else {
          await this.redis.del(redisKey);
        }
      } catch {
        // Fail open
      }
    }
  }

  async getTypingUsersAsync(appId, conversationId, excludeUserId = null) {
    if (await this._ensureRedisConnected()) {
      try {
        const pattern = `${this.keyPrefix}typing:${appId}:${conversationId}:*`;
        const [, keys] = await this.redis.scan('0', 'MATCH', pattern, 'COUNT', 50);
        if (keys.length === 0) return [];
        const unprefixed = keys.map((k) =>
          k.startsWith(this.keyPrefix) ? k.slice(this.keyPrefix.length) : k
        );
        const values = await this.redis.mget(...unprefixed);
        const active = [];
        for (const raw of values) {
          if (!raw) continue;
          const parsed = JSON.parse(raw);
          if (parsed && parsed.userId !== excludeUserId) {
            active.push(parsed);
          }
        }
        return active;
      } catch {
        // Fallback to memory
      }
    }
    return this.getTypingUsers(appId, conversationId, excludeUserId);
  }

  stats() {
    return {
      driver: this.redis ? 'redis' : 'memory',
      connected: this.redis ? this.redis.status === 'ready' || this.redisReady : true,
      cachedKeys: this.store.size,
      onlineUsersCount: this.onlineSockets.size,
    };
  }
}

module.exports = new CacheService();
module.exports.CacheService = CacheService;
