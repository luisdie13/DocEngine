const aws = require('aws-sdk');
const dotenv = require('dotenv');
const pino = require('pino');

dotenv.config();

const logger = pino();

// Configure AWS SDK with optional MinIO support
const awsConfig = {
  accessKeyId: process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  region: process.env.AWS_REGION || 'us-east-1'
};

// Add MinIO endpoint configuration if provided
// This allows seamless switching between AWS S3 and MinIO without code changes
if (process.env.AWS_ENDPOINT) {
  awsConfig.endpoint = process.env.AWS_ENDPOINT;
  awsConfig.s3ForcePathStyle = process.env.AWS_S3_FORCE_PATH_STYLE === 'true';
  logger.info(`📦 MinIO endpoint configured: ${process.env.AWS_ENDPOINT}`);
}

aws.config.update(awsConfig);

const s3 = new aws.S3();
const BUCKET_NAME = process.env.AWS_S3_BUCKET || 'docengine-x-documents';

/**
 * Apply public read policy to S3 bucket
 * Allows anonymous users to read objects (GetObject action)
 * This is automatically applied on every server startup for development environments
 * @returns {Promise<void>}
 */
async function applyPublicReadPolicy() {
  try {
    const bucketPolicy = {
      Version: '2012-10-17',
      Statement: [
        {
          Sid: 'PublicRead',
          Effect: 'Allow',
          Principal: '*',
          Action: ['s3:GetObject'],
          Resource: [`arn:aws:s3:::${BUCKET_NAME}/*`]
        }
      ]
    };

    logger.info(`📋 Applying public read policy to bucket: ${BUCKET_NAME}`);
    logger.debug(`   Policy allows anonymous GetObject access to all objects in the bucket`);
    
    await s3.putBucketPolicy({
      Bucket: BUCKET_NAME,
      Policy: JSON.stringify(bucketPolicy)
    }).promise();

    logger.info(`✅ Public read policy applied successfully to: ${BUCKET_NAME}`);
    logger.info(`   ✓ Anonymous users can now directly download files from the bucket`);
    logger.info(`   ✓ Download links will work without authentication`);
  } catch (error) {
    const errorMessage = error?.message || error?.toString() || 'Unknown error';
    logger.warn(`⚠️  Could not apply public read policy: ${errorMessage}`);
    logger.warn('   Continuing anyway - the policy may already be set or the bucket may be restricted');
    // Don't throw error - policy application is not critical for functionality
  }
}

/**
 * Validate AWS S3 configuration and connectivity
 * Called during worker startup to ensure S3 is accessible
 * @returns {Promise<boolean>} - true if S3 is configured and accessible, false otherwise
 * @throws {Error} - If S3 credentials are invalid or bucket is inaccessible
 */
async function validateS3Config() {
  try {
    // Check if AWS credentials are provided
    if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
      logger.warn('⚠️  AWS_ACCESS_KEY_ID or AWS_SECRET_ACCESS_KEY not configured');
      logger.warn('S3 storage is disabled. Documents will not be persisted.');
      return false;
    }

    // Check if bucket name is configured
    if (!BUCKET_NAME || BUCKET_NAME === 'docengine-x-documents') {
      logger.warn('⚠️  AWS_S3_BUCKET not properly configured');
      logger.warn('Using default bucket name, may cause issues in production');
    }

    // Log configuration details for debugging
    logger.debug(`🔧 AWS Configuration Details:`);
    logger.debug(`  - Endpoint: ${process.env.AWS_ENDPOINT || 'AWS S3 (default)'}`);
    logger.debug(`  - Region: ${process.env.AWS_REGION || 'us-east-1'}`);
    logger.debug(`  - Bucket: ${BUCKET_NAME}`);
    logger.debug(`  - Force Path Style: ${process.env.AWS_S3_FORCE_PATH_STYLE}`);
    logger.debug(`  - Access Key ID: ${process.env.AWS_ACCESS_KEY_ID ? '***' + process.env.AWS_ACCESS_KEY_ID.slice(-4) : 'NOT SET'}`);
    logger.debug(`  - Secret Access Key: ${process.env.AWS_SECRET_ACCESS_KEY ? '***' : 'NOT SET'}`);

    // Test connectivity to S3 bucket using headBucket
    logger.info(`🔍 Validating S3 bucket connectivity: ${BUCKET_NAME}`);
    
    await s3.headBucket({ Bucket: BUCKET_NAME }).promise();
    
    logger.info(`✅ S3 bucket validation successful: ${BUCKET_NAME}`);
    logger.info(`✅ AWS S3 is properly configured and accessible`);
    
    // Apply public read policy to bucket for anonymous access
    // This is done AUTOMATICALLY on every startup to ensure downloads work without authentication
    logger.info('🔐 Applying public read policy automatically...');
    await applyPublicReadPolicy();
    
    return true;
  } catch (error) {
    const errorMessage = error?.message || error?.toString() || 'Unknown error';
    const errorCode = error?.code || 'Unknown';
    
    logger.error(`❌ S3 validation failed: ${errorMessage}`);
    logger.error(`Error Code: ${errorCode}`);
    
    // Provide detailed error information
    if (error?.code === 'NoSuchBucket') {
      logger.error('Error: The specified S3 bucket does not exist.');
      logger.error(`Please create the bucket "${BUCKET_NAME}" in MinIO or AWS S3.`);
    } else if (error?.code === 'Forbidden' || error?.code === 'AccessDenied') {
      logger.error('Error: Access denied to the S3 bucket. Check AWS credentials and permissions.');
    } else if (error?.code === 'InvalidAccessKeyId') {
      logger.error('Error: Invalid AWS Access Key ID.');
    } else if (error?.code === 'SignatureDoesNotMatch') {
      logger.error('Error: Invalid AWS Secret Access Key.');
    } else if (error?.code === 'NetworkingError' || error?.code === 'ECONNREFUSED') {
      logger.error(`Error: Cannot connect to S3/MinIO endpoint. Make sure ${process.env.AWS_ENDPOINT} is accessible.`);
    }
    
    logger.debug(`Full error object:`, error);
    
    throw new Error(`S3 configuration validation failed: ${errorMessage}`);
  }
}

/**
 * Upload file to AWS S3
 * @param {string} documentId - Document ID for file naming
 * @param {Buffer} fileBuffer - File buffer to upload
 * @param {string} templateType - Template type for folder organization
 * @returns {Promise<string>} - S3 file URL
 */
async function uploadToS3(documentId, fileBuffer, templateType) {
  try {
    // Create file name with timestamp
    const timestamp = new Date().toISOString().split('T')[0];
    const fileName = `${templateType}/${timestamp}/${documentId}.pdf`;

    // Build params object - exclude encryption settings for MinIO
    const params = {
      Bucket: BUCKET_NAME,
      Key: fileName,
      Body: fileBuffer,
      ContentType: 'application/pdf',
      Metadata: {
        'document-id': documentId,
        'template-type': templateType,
        'upload-timestamp': new Date().toISOString()
      }
    };

    // Only add encryption parameters if NOT using MinIO (i.e., using real AWS S3)
    // MinIO does not support KMS encryption, so we skip these parameters
    if (!process.env.AWS_ENDPOINT) {
      // These parameters are only for AWS S3, not for MinIO
      // params.ServerSideEncryption = 'AES256'; // Uncomment for AWS S3 encryption
      // params.SSEKMSKeyId = process.env.AWS_KMS_KEY_ID; // Uncomment for KMS encryption
    } else {
      logger.debug('MinIO detected - skipping encryption parameters');
    }

    logger.info(`Uploading file to S3: ${fileName}`);

    const result = await s3.upload(params).promise();

    logger.info(`File uploaded successfully: ${result.Location}`);

    return result.Location;
  } catch (error) {
    logger.error('Failed to upload file to S3:', error);
    throw new Error(`S3 upload failed: ${error.message}`);
  }
}

/**
 * Download file from S3
 * @param {string} fileName - S3 file key
 * @returns {Promise<Buffer>} - File buffer
 */
async function downloadFromS3(fileName) {
  try {
    logger.info(`Downloading file from S3: ${fileName}`);

    const params = {
      Bucket: BUCKET_NAME,
      Key: fileName
    };

    const result = await s3.getObject(params).promise();

    logger.info(`File downloaded successfully`);

    return result.Body;
  } catch (error) {
    logger.error('Failed to download file from S3:', error);
    throw new Error(`S3 download failed: ${error.message}`);
  }
}

/**
 * Delete file from S3
 * @param {string} fileName - S3 file key
 * @returns {Promise<void>}
 */
async function deleteFromS3(fileName) {
  try {
    logger.info(`Deleting file from S3: ${fileName}`);

    const params = {
      Bucket: BUCKET_NAME,
      Key: fileName
    };

    await s3.deleteObject(params).promise();

    logger.info(`File deleted successfully`);
  } catch (error) {
    logger.error('Failed to delete file from S3:', error);
    throw new Error(`S3 delete failed: ${error.message}`);
  }
}

/**
 * Generate signed URL for downloading a file
 * @param {string} fileName - S3 file key
 * @param {number} expirationSeconds - URL expiration time in seconds (default: 3600)
 * @returns {string} - Signed URL
 */
function generateSignedUrl(fileName, expirationSeconds = 3600) {
  try {
    logger.info(`Generating signed URL for: ${fileName}`);

    const params = {
      Bucket: BUCKET_NAME,
      Key: fileName,
      Expires: expirationSeconds
    };

    let url = s3.getSignedUrl('getObject', params);

    // Replace internal endpoint with public endpoint if configured
    // This allows the signed URL to be accessible from the browser/external clients
    if (process.env.S3_PUBLIC_ENDPOINT && process.env.AWS_ENDPOINT) {
      const internalEndpoint = process.env.AWS_ENDPOINT;
      const publicEndpoint = process.env.S3_PUBLIC_ENDPOINT;
      
      if (url.includes(internalEndpoint)) {
        url = url.replace(internalEndpoint, publicEndpoint);
        logger.info(`URL endpoint replaced: ${internalEndpoint} → ${publicEndpoint}`);
      }
    }

    logger.info(`Signed URL generated`);

    return url;
  } catch (error) {
    logger.error('Failed to generate signed URL:', error);
    throw new Error(`Failed to generate signed URL: ${error.message}`);
  }
}

/**
 * List files in S3 bucket with optional prefix
 * @param {string} prefix - S3 prefix/folder
 * @returns {Promise<Array>} - List of files
 */
async function listFiles(prefix = '') {
  try {
    logger.info(`Listing files with prefix: ${prefix}`);

    const params = {
      Bucket: BUCKET_NAME,
      Prefix: prefix
    };

    const result = await s3.listObjectsV2(params).promise();

    const files = result.Contents ? result.Contents.map(obj => ({
      key: obj.Key,
      size: obj.Size,
      lastModified: obj.LastModified
    })) : [];

    logger.info(`Found ${files.length} files`);

    return files;
  } catch (error) {
    logger.error('Failed to list files from S3:', error);
    throw new Error(`S3 list failed: ${error.message}`);
  }
}

module.exports = {
  uploadToS3,
  downloadFromS3,
  deleteFromS3,
  generateSignedUrl,
  listFiles,
  validateS3Config
};
