const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const dotenv = require('dotenv');
const http = require('http');
const socketIO = require('socket.io');
const pino = require('pino');

// Load environment variables
dotenv.config();

// Initialize logger
const logger = pino({
  level: process.env.LOG_LEVEL || 'debug',
  transport: {
    target: 'pino-pretty',
    options: {
      colorize: true
    }
  }
});

// Import routes and database
const documentRoutes = require('./routes/documents');
const { initializeDatabase } = require('./database/connection');
const { initializeQueue, setSocketIOInstance } = require('./queue/queueManager');
const { validateS3Config } = require('./services/s3Service');

// Define allowed CORS origins
const ALLOWED_ORIGINS = [
  'http://localhost:3000',        // Development frontend
  'http://localhost:3001',        // Development API (self-reference)
  process.env.FRONTEND_URL || 'http://localhost:3000', // Environment-configured frontend
  'https://app.docengine-x.com',  // Production frontend (example)
].filter((url, index, self) => self.indexOf(url) === index); // Remove duplicates

// CORS validation function - strict whitelist mode
const validateCORSOrigin = (origin, callback) => {
  // Allow requests with no origin (same-server requests or preflight)
  if (!origin) {
    return callback(null, true);
  }

  // Check if origin is in whitelist
  if (ALLOWED_ORIGINS.includes(origin)) {
    callback(null, true);
  } else {
    callback(new Error(`Origin ${origin} is not allowed by CORS policy`));
  }
};

// Initialize Express app
const app = express();
const server = http.createServer(app);
const io = socketIO(server, {
  cors: {
    origin: validateCORSOrigin,
    methods: ['GET', 'POST'],
    credentials: true
  }
});

// Middleware
app.use(helmet());
app.use(cors({
  origin: validateCORSOrigin,
  credentials: true,
  optionsSuccessStatus: 200
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// Attach logger to request
app.use((req, res, next) => {
  req.logger = logger;
  req.io = io;
  next();
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// API Routes
app.use('/api/documents', documentRoutes);

// Socket.io connection handling
io.on('connection', (socket) => {
  logger.info(`Client connected: ${socket.id}`);

  socket.on('disconnect', () => {
    logger.info(`Client disconnected: ${socket.id}`);
  });

  // Listen for document status updates
  socket.on('subscribe-document', (documentId) => {
    socket.join(`document-${documentId}`);
    logger.debug(`Client ${socket.id} subscribed to document ${documentId}`);
  });

  socket.on('unsubscribe-document', (documentId) => {
    socket.leave(`document-${documentId}`);
    logger.debug(`Client ${socket.id} unsubscribed from document ${documentId}`);
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  const statusCode = err.status || 500;
  
  // Log detailed error information internally
  logger.error({
    message: err.message,
    stack: err.stack,
    path: req.path,
    method: req.method,
    statusCode: statusCode
  });
  
  // Prepare response based on environment
  const errorResponse = {
    status: statusCode,
    timestamp: new Date().toISOString()
  };
  
  // In development, expose detailed error information
  if (process.env.NODE_ENV === 'development') {
    errorResponse.error = err.message || 'Internal Server Error';
    errorResponse.stack = err.stack;
  } else {
    // In production and other environments, return generic secure message
    if (statusCode === 500) {
      errorResponse.message = 'An internal error occurred. Please try again later.';
    } else {
      errorResponse.message = err.message || 'Internal Server Error';
    }
  }
  
  res.status(statusCode).json(errorResponse);
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    error: 'Route not found',
    path: req.path
  });
});

// Initialize and start server
async function start() {
  try {
    // Initialize database
    await initializeDatabase();
    logger.info('Database connected');

    // Validate and initialize S3/MinIO configuration
    try {
      logger.info('🔍 Validating S3/MinIO configuration and applying bucket policies...');
      const s3Valid = await validateS3Config();
      if (s3Valid) {
        logger.info('✅ S3/MinIO is properly configured');
      } else {
        logger.warn('⚠️  S3/MinIO not configured - documents will not be persisted');
      }
    } catch (s3Error) {
      // In development, allow the server to continue without S3
      if (process.env.NODE_ENV === 'development') {
        logger.warn('⚠️  S3/MinIO validation failed in development mode - continuing without S3');
        logger.warn(`Details: ${s3Error.message}`);
      } else {
        // In production: Fail fast - if S3 credentials are invalid, exit immediately
        logger.error('❌ CRITICAL: S3/MinIO validation failed');
        logger.error('The server cannot continue without valid S3 configuration');
        logger.error(`Details: ${s3Error.message}`);
        process.exit(1);
      }
    }

    // Initialize queue
    try {
      await initializeQueue();
      logger.info('Queue initialized');
      
      // Register Socket.io instance with queue for real-time notifications
      setSocketIOInstance(io);
      logger.info('Socket.io instance registered with queue manager');
    } catch (queueError) {
      logger.error('Queue initialization error:', queueError.message);
      logger.error('Queue error stack:', queueError.stack);
      throw queueError;
    }

    // Start server
    const port = process.env.SERVER_PORT || 3001;
    server.listen(port, '0.0.0.0', () => {
      logger.info(`Server running on port ${port}`);
      console.log(`
╔════════════════════════════════╗
║     DocEngine-X API Started    ║
║        Port: ${port}           ║
╚════════════════════════════════╝
      `);
    });
  } catch (error) {
    logger.error('Failed to start server:', error.message);
    logger.error('Error stack:', error.stack);
    process.exit(1);
  }
}

// Handle graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down gracefully');
  server.close(() => {
    logger.info('Server closed');
    process.exit(0);
  });
});

start();

module.exports = { app, io };
