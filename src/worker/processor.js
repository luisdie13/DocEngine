const { Worker } = require('bullmq');
const redis = require('redis');
const dotenv = require('dotenv');
const pino = require('pino');
const os = require('os');
const { execute, getOne } = require('../database/connection');
const { generatePDF } = require('./documentGenerator');
const { uploadToS3, validateS3Config } = require('../services/s3Service');

dotenv.config();

const logger = pino({
  level: process.env.LOG_LEVEL || 'debug',
  transport: {
    target: 'pino-pretty',
    options: {
      colorize: true
    }
  }
});

// Redis connection
const redisConnection = {
  host: process.env.REDIS_HOST || 'localhost',
  port: process.env.REDIS_PORT || 6379,
};

// Calculate dynamic concurrency based on CPU cores
const calculateDynamicConcurrency = () => {
  // Priority 1: Use environment variable if set
  if (process.env.WORKER_CONCURRENCY) {
    const envConcurrency = parseInt(process.env.WORKER_CONCURRENCY, 10);
    if (!isNaN(envConcurrency) && envConcurrency > 0) {
      logger.info(`Worker concurrency set from environment: ${envConcurrency}`);
      return envConcurrency;
    }
  }

  // Priority 2: Calculate dynamically using half of available CPU cores (minimum 2)
  const cpuCount = os.cpus().length;
  const calculatedConcurrency = Math.max(2, Math.floor(cpuCount / 2));
  logger.info(`Worker concurrency calculated dynamically: ${calculatedConcurrency} (CPU cores: ${cpuCount})`);
  
  return calculatedConcurrency;
};

const workerConcurrency = calculateDynamicConcurrency();

// Create worker
const worker = new Worker('document-generation', async (job) => {
  const { documentId, documentData, templateType } = job.data;
  const startTime = Date.now();

  try {
    logger.info(`Processing job ${job.id}: documentId=${documentId}, templateType=${templateType}`);

    // Update status to processing
    await updateDocumentStatus(documentId, 'processing');

    // Generate PDF
    logger.info(`Generating PDF for document ${documentId}`);
    const pdfBuffer = await generatePDF(documentData, templateType);

     // Upload to S3
     logger.info(`Uploading PDF to S3 for document ${documentId}`);
     let fileUrl = await uploadToS3(documentId, pdfBuffer, templateType);

     // Replace internal endpoint with public endpoint if configured
     // This ensures the URL stored in DB is accessible from external clients (browsers)
     if (process.env.S3_PUBLIC_ENDPOINT && process.env.AWS_ENDPOINT) {
       const internalEndpoint = process.env.AWS_ENDPOINT;
       const publicEndpoint = process.env.S3_PUBLIC_ENDPOINT;
       
       if (fileUrl.includes(internalEndpoint)) {
         fileUrl = fileUrl.replace(internalEndpoint, publicEndpoint);
         logger.info(`File URL endpoint replaced for database storage: ${internalEndpoint} → ${publicEndpoint}`);
       }
     }

     // Update document with completion details
     const generationTimeMs = Date.now() - startTime;
     const updateQuery = `
       UPDATE public_documents
       SET status = 'completed',
           file_url = $1,
           completed_at = CURRENT_TIMESTAMP,
           file_size = $2,
           generation_time_ms = $3
       WHERE id = $4
       RETURNING *;
     `;

     const result = await execute(updateQuery, [
       fileUrl,
       pdfBuffer.length,
       generationTimeMs,
       documentId,
     ]);

    logger.info(`Document ${documentId} generated successfully in ${generationTimeMs}ms`);

    return {
      success: true,
      documentId,
      fileUrl,
      generationTimeMs,
    };
  } catch (error) {
    logger.error(`Error processing document ${documentId}:`, error);

    // Update status to failed with error reason
    const errorReason = error.message || 'Unknown error occurred';
    await updateDocumentStatus(documentId, 'failed', errorReason);

    throw error;
  }
}, {
  connection: redisConnection,
  concurrency: workerConcurrency, // Dynamic concurrency based on CPU cores
});

// Worker event listeners
worker.on('ready', () => {
  logger.info('Worker ready and listening for jobs');
});

worker.on('completed', (job) => {
  logger.info(`Job ${job.id} completed`);
});

worker.on('failed', (job, err) => {
  logger.error(`Job ${job.id} failed: ${err.message}`);
});

worker.on('error', (err) => {
  logger.error('Worker error:', err);
});

// Helper function to update document status
async function updateDocumentStatus(documentId, status, errorReason = null) {
  try {
    let query;
    let params;

    if (errorReason) {
      query = `
        UPDATE public_documents
        SET status = $1, error_reason = $2
        WHERE id = $3
        RETURNING *;
      `;
      params = [status, errorReason, documentId];
    } else {
      query = `
        UPDATE public_documents
        SET status = $1
        WHERE id = $2
        RETURNING *;
      `;
      params = [status, documentId];
    }

    await execute(query, params);
    logger.info(`Document ${documentId} status updated to ${status}`);
  } catch (error) {
    logger.error(`Failed to update document status for ${documentId}:`, error);
  }
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down worker gracefully');
  await worker.close();
  process.exit(0);
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, shutting down worker gracefully');
  await worker.close();
  process.exit(0);
});

/**
 * Initialize worker with S3 validation
 * Implements fail-fast pattern: if S3 is misconfigured in production,
 * the worker exits immediately instead of silently failing
 */
async function initializeWorker() {
  try {
    logger.info('🚀 Initializing Document Generation Worker...');
    
    // Validate S3 configuration at startup
    logger.info('Step 1: Validating AWS S3 configuration...');
    try {
      const s3Valid = await validateS3Config();
      if (!s3Valid) {
        logger.warn('⚠️  S3 not configured - documents will not be persisted to S3');
        logger.warn('To enable S3 storage, set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and AWS_S3_BUCKET');
      }
    } catch (s3Error) {
       // In development, allow the worker to continue without S3
       if (process.env.NODE_ENV === 'development') {
         logger.warn('⚠️ AWS S3 connection failed, but continuing because NODE_ENV is development');
         logger.warn(`Details: ${s3Error.message}`);
         logger.warn('S3 features will not be available until proper credentials are configured');
       } else {
         // In production: Fail fast - if S3 credentials are invalid, exit immediately
         logger.error('❌ CRITICAL: S3 validation failed during startup');
         logger.error('The worker cannot continue without valid S3 configuration');
         logger.error(`Details: ${s3Error.message}`);
         logger.error('Exiting worker process with status code 1...');
         process.exit(1);
       }
     }
    
    logger.info('✅ Worker initialization complete');
    logger.info('📊 Document generation worker started and ready to process jobs');
    logger.info(`Worker listening on Redis: ${process.env.REDIS_HOST || 'localhost'}:${process.env.REDIS_PORT || 6379}`);
    
  } catch (error) {
    logger.error('❌ CRITICAL: Worker initialization failed');
    logger.error(`Details: ${error.message}`);
    logger.error('Exiting worker process with status code 1...');
    process.exit(1);
  }
}

// Start the worker initialization
initializeWorker();

module.exports = { worker };
