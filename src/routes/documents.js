const express = require('express');
const { v4: uuidv4 } = require('uuid');
const rateLimit = require('express-rate-limit');
const { getOne, getAll, execute } = require('../database/connection');
const { addDocumentGenerationJob, getJobStatus, getQueueStats } = require('../queue/queueManager');
const { deleteFromS3 } = require('../services/s3Service');
const Joi = require('joi');

const router = express.Router();

// Rate limiter for document generation endpoint - 100 requests per 15 minutes per IP
const generateDocumentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // 100 requests per window
  message: 'Too many document generation requests from this IP, please try again later.',
  standardHeaders: true, // Return rate limit info in `RateLimit-*` headers
  legacyHeaders: false, // Disable `X-RateLimit-*` headers
  skip: (req) => process.env.NODE_ENV === 'development', // Skip rate limiting in development
  keyGenerator: (req) => req.ip, // Use client IP as the rate limit key
});

// Improved validation schema for document creation
const documentSchema = Joi.object({
  templateType: Joi.string()
    .valid('invoice', 'report', 'certificate')
    .required()
    .messages({
      'any.only': 'templateType must be one of: invoice, report, certificate',
      'any.required': 'templateType is required'
    }),
  documentData: Joi.object()
    .required()
    .messages({
      'any.required': 'documentData is required'
    }),
  fileName: Joi.string()
    .max(255)
    .pattern(/^[a-zA-Z0-9._\-]+$/)
    .optional()
    .messages({
      'string.max': 'fileName must not exceed 255 characters',
      'string.pattern.base': 'fileName can only contain alphanumeric characters, dots, hyphens, and underscores'
    })
}).unknown(false) // Reject unknown properties
  .messages({
    'object.unknown': 'Unknown property in request body'
  });

// Validate the size of document data to prevent DoS attacks
const validateDocumentDataSize = (req, res, next) => {
  const jsonString = JSON.stringify(req.body.documentData || {});
  const sizeInKB = Buffer.byteLength(jsonString, 'utf8') / 1024;
  
  // Limit documentData to 500KB
  if (sizeInKB > 500) {
    return res.status(413).json({
      error: 'documentData payload too large',
      message: `Document data exceeds 500KB limit. Current size: ${sizeInKB.toFixed(2)}KB`
    });
  }
  
  next();
};

// Create a new document generation request
// Apply rate limiter and size validation middleware
router.post('/generate', generateDocumentLimiter, validateDocumentDataSize, async (req, res) => {
  try {
    const { error, value } = documentSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ error: error.details[0].message });
    }

    const { templateType, documentData, fileName } = value;
    const documentId = uuidv4();

    // Insert document record
    const query = `
      INSERT INTO public_documents (id, status, template_type, document_data, file_name)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *;
    `;

    const result = await execute(query, [
      documentId,
      'queued',
      templateType,
      JSON.stringify(documentData),
      fileName || `document-${documentId}.pdf`,
    ]);

    const document = result.rows[0];

    // Add job to queue
    await addDocumentGenerationJob(documentId, documentData, templateType);

    // Emit event to connected clients
    req.io.emit('document-created', {
      id: documentId,
      status: 'queued',
      templateType,
      createdAt: new Date().toISOString(),
    });

    res.status(201).json({
      id: documentId,
      status: 'queued',
      message: 'Document generation job queued successfully',
    });
  } catch (error) {
    req.logger.error('Error creating document:', error);
    res.status(500).json({ error: 'Failed to create document generation job' });
  }
});

// Get all documents with filters (MUST come before /:id route)
router.get('/', async (req, res) => {
  try {
    const { status, templateType, limit = 20, offset = 0 } = req.query;

    let query = `
      SELECT id, status, template_type, file_url, error_reason, 
             created_at, updated_at, completed_at, file_name, file_size, generation_time_ms
      FROM public_documents
      WHERE 1=1
    `;
    const params = [];

    if (status) {
      params.push(status);
      query += ` AND status = $${params.length}`;
    }

    if (templateType) {
      params.push(templateType);
      query += ` AND template_type = $${params.length}`;
    }

    query += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2};`;
    params.push(limit, offset);

    const documents = await getAll(query, params);

    // Get total count
    let countQuery = 'SELECT COUNT(*) as total FROM public_documents WHERE 1=1';
    const countParams = [];

    if (status) {
      countParams.push(status);
      countQuery += ` AND status = $${countParams.length}`;
    }

    if (templateType) {
      countParams.push(templateType);
      countQuery += ` AND template_type = $${countParams.length}`;
    }

    const countResult = await getOne(countQuery, countParams);

    res.json({
      total: parseInt(countResult.total),
      limit: parseInt(limit),
      offset: parseInt(offset),
      documents,
    });
  } catch (error) {
    req.logger.error('Error retrieving documents:', error);
    res.status(500).json({ error: 'Failed to retrieve documents' });
  }
});

// Get document by status (for audit/filtering) - MUST come before /:id route
router.get('/status/failed', async (req, res) => {
  try {
    const query = `
      SELECT id, status, template_type, file_url, error_reason, 
             created_at, updated_at, completed_at, file_name
      FROM public_documents
      WHERE status = 'failed'
      ORDER BY created_at DESC;
    `;

    const failedDocuments = await getAll(query, []);

    res.json({
      status: 'failed',
      count: failedDocuments.length,
      documents: failedDocuments,
    });
  } catch (error) {
    req.logger.error('Error retrieving failed documents:', error);
    res.status(500).json({ error: 'Failed to retrieve failed documents' });
  }
});

// Get job status - MUST come before /:id route
router.get('/job/:jobId/status', async (req, res) => {
  try {
    const { jobId } = req.params;

    const jobStatus = await getJobStatus(jobId);

    if (!jobStatus) {
      return res.status(404).json({ error: 'Job not found' });
    }

    res.json(jobStatus);
  } catch (error) {
    req.logger.error('Error retrieving job status:', error);
    res.status(500).json({ error: 'Failed to retrieve job status' });
  }
});

// Get queue statistics - MUST come before /:id route
router.get('/queue/stats', async (req, res) => {
  try {
    const stats = await getQueueStats();
    res.json(stats);
  } catch (error) {
    req.logger.error('Error retrieving queue stats:', error);
    res.status(500).json({ error: 'Failed to retrieve queue statistics' });
  }
});

// Download document - MUST come before /:id route (more specific)
router.get('/:id/download', async (req, res) => {
  try {
    const { id } = req.params;

    const query = `
      SELECT file_url, file_name, status
      FROM public_documents
      WHERE id = $1 AND status = 'completed';
    `;

    const document = await getOne(query, [id]);

    if (!document) {
      return res.status(404).json({ error: 'Document not found or not completed' });
    }

    // In a real implementation, you would stream the file from S3
    // For now, return the download URL
    res.json({
      downloadUrl: document.file_url,
      fileName: document.file_name,
    });
  } catch (error) {
    req.logger.error('Error downloading document:', error);
    res.status(500).json({ error: 'Failed to download document' });
  }
});

// Delete document by ID - MUST come before GET /:id route
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Step 1: Retrieve document from database to get file_url
    const selectQuery = `
      SELECT id, file_url, file_name, status
      FROM public_documents
      WHERE id = $1;
    `;

    const document = await getOne(selectQuery, [id]);

    if (!document) {
      return res.status(404).json({ error: 'Document not found' });
    }

    // Step 2: Extract S3 key from file_url and delete from MinIO
    if (document.file_url) {
      try {
        // Extract the S3 key from the file_url
        // URL format: http://minio:9000/bucket-name/invoice/2024-01-15/uuid.pdf
        // S3 key format: invoice/2024-01-15/uuid.pdf
        const urlParts = document.file_url.split('/');
        const s3Key = urlParts.slice(4).join('/'); // Skip protocol, domain, and bucket name
        
        req.logger.info(`Deleting S3 object with key: ${s3Key}`);
        await deleteFromS3(s3Key);
        req.logger.info(`S3 object deleted successfully: ${s3Key}`);
      } catch (s3Error) {
        req.logger.error(`Failed to delete from S3: ${s3Error.message}`);
        // Continue with database deletion even if S3 deletion fails
        // The file can be cleaned up manually later
      }
    }

    // Step 3: Delete document record from database
    const deleteQuery = `
      DELETE FROM public_documents
      WHERE id = $1
      RETURNING id, file_name;
    `;

    const deleteResult = await execute(deleteQuery, [id]);

    if (deleteResult.rows.length === 0) {
      return res.status(404).json({ error: 'Document not found' });
    }

    // Step 4: Log the deletion in audit log
    const auditQuery = `
      INSERT INTO document_audit_log (document_id, action, old_status, new_status)
      VALUES ($1, $2, $3, $4);
    `;

    try {
      await execute(auditQuery, [id, 'DOCUMENT_DELETED', document.status, null]);
    } catch (auditError) {
      req.logger.warn(`Failed to log deletion to audit log: ${auditError.message}`);
      // Don't fail the deletion if audit logging fails
    }

    // Step 5: Emit socket event to notify all connected clients
    req.io.emit('document:deleted', {
      id: id,
      fileName: document.file_name,
      timestamp: new Date().toISOString(),
    });

    req.logger.info(`Document deleted successfully: ${id}`);

    // Return success response
    res.status(200).json({
      message: 'Document deleted successfully',
      id: id,
      fileName: document.file_name,
    });
  } catch (error) {
    req.logger.error('Error deleting document:', error);
    res.status(500).json({ error: 'Failed to delete document' });
  }
});

// Get document by ID (MUST come LAST, after all specific routes)
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const query = `
      SELECT id, status, template_type, file_url, error_reason, 
             created_at, updated_at, completed_at, file_name, file_size, generation_time_ms
      FROM public_documents
      WHERE id = $1;
    `;

    const document = await getOne(query, [id]);

    if (!document) {
      return res.status(404).json({ error: 'Document not found' });
    }

    res.json(document);
  } catch (error) {
    req.logger.error('Error retrieving document:', error);
    res.status(500).json({ error: 'Failed to retrieve document' });
  }
});

module.exports = router;
