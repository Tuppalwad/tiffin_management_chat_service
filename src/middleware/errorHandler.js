/**
 * Centralized Error Handling for Chat Service
 */

class AppError extends Error {
  constructor(message, statusCode = 500) {
    super(message);
    this.statusCode = statusCode;
    this.status = `${statusCode}`.startsWith('4') ? 'fail' : 'error';
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

const notFoundHandler = (req, res, next) => {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
};

const errorHandler = (err, req, res, next) => {
  const statusCode = err.statusCode || 500;
  const status = err.status || 'error';

  if (process.env.NODE_ENV !== 'test') {
    console.error('❌ [Chat Error]:', err.message);
  }

  res.status(statusCode).json({
    success: false,
    status,
    statusCode,
    message: err.message || 'Internal server error',
  });
};

module.exports = {
  AppError,
  notFoundHandler,
  errorHandler,
};
