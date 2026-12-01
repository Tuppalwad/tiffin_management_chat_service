/**
 * Standalone Multi-App Real-Time Chat Service Entry Point
 * Shares the MySQL database while operating independently with Express + Socket.IO.
 */

const http = require('http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const config = require('./src/config');
const { sequelize, syncChatTables } = require('./src/models');
const chatRoutes = require('./src/routes/chat.routes');
const { initializeChatSocket } = require('./src/socket/chatSocket');
const { notFoundHandler, errorHandler } = require('./src/middleware/errorHandler');
const cache = require('./src/services/cache.service');

const app = express();
app.set('trust proxy', 1);

app.use(helmet());
app.use(
  cors({
    origin: config.cors.allowedOrigins === '*' ? '*' : config.cors.allowedOrigins.split(','),
  })
);
app.use(express.json({ limit: '8mb' }));
app.use(express.urlencoded({ extended: true, limit: '8mb' }));

if (config.nodeEnv === 'development') {
  app.use(morgan('dev'));
}

app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    service: 'universal-realtime-chat-service',
    defaultAppId: config.defaultAppId,
    health: '/health',
  });
});

app.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    service: 'universal-realtime-chat-service',
    environment: config.nodeEnv,
    cache: cache.stats(),
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/chat', chatRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

const server = http.createServer(app);
const io = initializeChatSocket(server);
app.set('io', io);

const startServer = async () => {
  try {
    await sequelize.authenticate();
    console.log('✅ [Chat] Connected to shared MySQL database.');

    await syncChatTables();
    console.log('✅ [Chat] Chat tables synced successfully.');

    server.listen(config.port, () => {
      console.log(`\n💬 Real-Time Chat Microservice running on http://localhost:${config.port}`);
      console.log(`🔌 Socket.IO WebSocket ready (default app: ${config.defaultAppId})\n`);
    });
  } catch (err) {
    console.error('❌ [Chat] Startup failed:', err.message);
    process.exit(1);
  }
};

// Only start standalone HTTP + Socket.IO server when NOT on Vercel and NOT during tests.
// On Vercel, requests are handled serverlessly by exporting the Express app directly.
if (!process.env.VERCEL && process.env.NODE_ENV !== 'test') {
  startServer();
}

// Attach server & io on app so both `const app = require('./index')` (Vercel)
// and `const { app, server, io } = require('./index')` (tests/standalone) work seamlessly.
app.app = app;
app.server = server;
app.io = io;

module.exports = app;
