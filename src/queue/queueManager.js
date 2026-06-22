const { Queue, Worker } = require('bullmq');
const redis = require('redis');
const dotenv = require('dotenv');
const pino = require('pino');

dotenv.config();

const logger = pino();

// Create Redis connection
const redisHost = process.env.REDIS_HOST;
const redisPort = parseInt(process.env.REDIS_PORT || '6379', 10);

console.log('Redis configuration:', { redisHost, redisPort });

const redisConnection = {
  host: redisHost || 'redis',
  port: redisPort,
};

// Create document queue
const documentQueue = new Queue('document-generation', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    removeOnComplete: {
      age: 3600, // Keep completed jobs for 1 hour
    },
    removeOnFail: {
      age: 86400, // Keep failed jobs for 24 hours
    },
  },
});

// Store Socket.io instance for real-time notifications
let ioInstance = null;

/**
 * Set Socket.io instance for real-time notifications
 * @param {Object} io - Socket.io instance from the main server
 */
function setSocketIOInstance(io) {
  ioInstance = io;
  logger.info('Socket.io instance registered for queue notifications');
}

// Queue event listeners
documentQueue.on('waiting', (job) => {
  logger.info(`Job ${job.id} is waiting to be processed`);
});

documentQueue.on('active', (job) => {
  logger.info(`Job ${job.id} is now active`);
});

documentQueue.on('completed', (job) => {
  logger.info(`Job ${job.id} completed successfully`);
});

documentQueue.on('failed', async (job, err) => {
  logger.error(`Job ${job.id} failed with error: ${err.message}`);

  // Check if this is a final failure (exceeded maximum attempts)
  if (job.attemptsMade >= job.opts.attempts) {
    logger.error(`🔴 FINAL FAILURE: Job ${job.id} has exceeded maximum retry attempts (${job.opts.attempts})`);
    
    // Notify frontend via WebSocket if Socket.io instance is available
    if (ioInstance) {
      try {
        const documentId = job.data.documentId;
        const failureNotification = {
          documentId,
          error: err.message,
          failedAt: new Date().toISOString(),
          attempts: job.attemptsMade,
          maxAttempts: job.opts.attempts
        };

        // Emit to the specific document room
        ioInstance.to(`document-${documentId}`).emit('document-failed', failureNotification);
        
        logger.info({
          msg: 'WebSocket notification sent for final document failure',
          documentId,
          errorMessage: err.message,
          timestamp: failureNotification.failedAt
        });
      } catch (notificationError) {
        logger.error('Failed to send failure notification via WebSocket:', notificationError.message);
      }
    } else {
      logger.warn('Socket.io instance not available - WebSocket notification skipped');
    }
  }
});

documentQueue.on('error', (err) => {
  logger.error('Queue error:', err.message, err.stack);
});

// Initialize queue
async function initializeQueue() {
  try {
    // Test Redis connection with explicit socket configuration
    const client = redis.createClient({
      socket: {
        host: redisHost || 'redis',
        port: redisPort,
        family: 4, // Force IPv4
      }
    });
    await client.connect();
    const pong = await client.ping();
    logger.info(`Redis connected: ${pong}`);
    await client.disconnect();

    logger.info('Document queue initialized');
    return documentQueue;
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    const errorStack = error instanceof Error ? error.stack : '';
    console.error('Queue initialization failed:', errorMsg);
    console.error('Stack:', errorStack);
    logger.error({ msg: 'Failed to initialize queue', error: errorMsg, stack: errorStack });
    throw error;
  }
}

// Add document generation job
async function addDocumentGenerationJob(documentId, documentData, templateType) {
  try {
    const job = await documentQueue.add(
      'generate-document',
      {
        documentId,
        documentData,
        templateType,
        timestamp: new Date().toISOString(),
      },
      {
        jobId: documentId,
        priority: 5,
      }
    );

    logger.info(`Document generation job added: ${job.id}`);
    return job;
  } catch (error) {
    logger.error('Failed to add job to queue:', error.message);
    throw error;
  }
}

// Get job status
async function getJobStatus(jobId) {
  try {
    const job = await documentQueue.getJob(jobId);
    if (!job) {
      return null;
    }

    return {
      id: job.id,
      state: await job.getState(),
      progress: job.progress(),
      data: job.data,
      attempts: job.attemptsMade,
    };
  } catch (error) {
    logger.error('Failed to get job status:', error.message);
    throw error;
  }
}

// Get queue stats
async function getQueueStats() {
  try {
    const counts = await documentQueue.getJobCounts(
      'wait',
      'active',
      'completed',
      'failed',
      'delayed'
    );

    return {
      waiting: counts.wait,
      active: counts.active,
      completed: counts.completed,
      failed: counts.failed,
      delayed: counts.delayed,
    };
  } catch (error) {
    logger.error('Failed to get queue stats:', error.message);
    throw error;
  }
}

// Close queue connection
async function closeQueue() {
  await documentQueue.close();
  logger.info('Queue connection closed');
}

module.exports = {
  documentQueue,
  initializeQueue,
  addDocumentGenerationJob,
  getJobStatus,
  getQueueStats,
  closeQueue,
  setSocketIOInstance,
};
