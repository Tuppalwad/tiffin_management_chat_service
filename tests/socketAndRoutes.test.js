/**
 * Chat Service Routes & Socket Auth Middleware Tests
 */

const jwt = require('jsonwebtoken');
const config = require('../src/config');
const { app } = require('../index');
const { authenticate, authenticateSocket, resolveAppId } = require('../src/middleware/auth');

describe('Chat Service Security, Multi-App Isolation & Health Tests', () => {
  test('resolveAppId sanitizes custom app identifiers and falls back cleanly', () => {
    expect(resolveAppId('my_other_app-2')).toBe('my_other_app-2');
    expect(resolveAppId('bad!@#app')).toBe('badapp');
    expect(resolveAppId('')).toBe('homemade_tiffin');
  });

  test('GET /health returns service info and cache metrics', (done) => {
    const req = {
      method: 'GET',
      url: '/health',
      headers: {},
      socket: { remoteAddress: '127.0.0.1' },
      connection: { remoteAddress: '127.0.0.1' },
    };
    const res = {
      statusCode: null,
      headers: {},
      headersSent: false,
      locals: {},
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        expect(this.statusCode).toBe(200);
        expect(data.success).toBe(true);
        expect(data.service).toBe('universal-realtime-chat-service');
        expect(data.cache).toEqual(
          expect.objectContaining({
            cachedKeys: expect.any(Number),
            onlineUsersCount: expect.any(Number),
          })
        );
        done();
      },
      setHeader(k, v) {
        this.headers[k.toLowerCase()] = v;
      },
      getHeader(k) {
        return this.headers[k.toLowerCase()];
      },
      getHeaders() {
        return this.headers;
      },
      removeHeader(k) {
        delete this.headers[k.toLowerCase()];
      },
    };

    app.handle(req, res);
  });

  test('authenticate middleware validates JWT and extracts multi-app X-App-Id header', () => {
    const token = jwt.sign({ id: 7, role: 'customer' }, config.jwt.secret);
    const req = {
      headers: {
        authorization: `Bearer ${token}`,
        'x-app-id': 'ecommerce_app',
      },
      query: {},
    };
    const res = {};
    const next = jest.fn();

    authenticate(req, res, next);

    expect(next).toHaveBeenCalledWith();
    expect(req.user.id).toBe(7);
    expect(req.appId).toBe('ecommerce_app');
  });

  test('authenticateSocket rejects connections without valid JWT token', () => {
    const socket = {
      handshake: { auth: {}, headers: {}, query: {} },
    };
    const next = jest.fn();

    authenticateSocket(socket, next);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });

  test('authenticateSocket attaches user and appId for valid JWT token', () => {
    const token = jwt.sign({ id: 3, role: 'owner' }, config.jwt.secret);
    const socket = {
      handshake: {
        auth: { token, appId: 'homemade_tiffin' },
        headers: {},
        query: {},
      },
    };
    const next = jest.fn();

    authenticateSocket(socket, next);
    expect(next).toHaveBeenCalledWith();
    expect(socket.user.id).toBe(3);
    expect(socket.appId).toBe('homemade_tiffin');
  });
});
