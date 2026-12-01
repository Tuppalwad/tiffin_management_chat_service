/**
 * Cache & Presence Service Unit Tests
 */

const { CacheService } = require('../src/services/cache.service');

describe('CacheService & Presence Tracking', () => {
  test('should store, retrieve, and expire cached items by TTL', async () => {
    const cache = new CacheService({ ttlSeconds: 1, maxItems: 5 });
    cache.set('k1', { msg: 'hello' });
    expect(cache.get('k1')).toEqual({ msg: 'hello' });

    await new Promise((r) => setTimeout(r, 1100));
    expect(cache.get('k1')).toBeNull();
  });

  test('should evict oldest entry when maxItems is exceeded (LRU)', () => {
    const cache = new CacheService({ ttlSeconds: 60, maxItems: 2 });
    cache.set('a', 1);
    cache.set('b', 2);
    // Access 'a' to make 'b' the least recently used
    expect(cache.get('a')).toBe(1);
    cache.set('c', 3);

    expect(cache.get('a')).toBe(1);
    expect(cache.get('b')).toBeNull();
    expect(cache.get('c')).toBe(3);
  });

  test('should invalidate conversation caches by prefix and member keys', () => {
    const cache = new CacheService();
    cache.set('conv_members:10', { id: 10 });
    cache.set('conv_msgs:10:p:1:s:50', { items: [] });
    cache.set('user_convs:homemade_tiffin:1', [{ id: 10 }]);
    cache.set('user_convs:homemade_tiffin:2', [{ id: 10 }]);

    cache.invalidateConversation(10, [1, 2], 'homemade_tiffin');

    expect(cache.get('conv_members:10')).toBeNull();
    expect(cache.get('conv_msgs:10:p:1:s:50')).toBeNull();
    expect(cache.get('user_convs:homemade_tiffin:1')).toBeNull();
    expect(cache.get('user_convs:homemade_tiffin:2')).toBeNull();
  });

  test('should track multi-socket online presence per app and user', () => {
    const cache = new CacheService();
    cache.addUserSocket('homemade_tiffin', 5, 'sock-1');
    cache.addUserSocket('homemade_tiffin', 5, 'sock-2');
    expect(cache.isUserOnline('homemade_tiffin', 5)).toBe(true);

    cache.removeUserSocket('homemade_tiffin', 5, 'sock-1');
    expect(cache.isUserOnline('homemade_tiffin', 5)).toBe(true);

    cache.removeUserSocket('homemade_tiffin', 5, 'sock-2');
    expect(cache.isUserOnline('homemade_tiffin', 5)).toBe(false);
  });
});
