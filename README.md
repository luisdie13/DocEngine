# DocEngine-X

A professional, production-ready document generation service for creating PDF and DOCX files from structured JSON data. DocEngine-X implements a scalable, queue-based architecture with real-time processing capabilities and cloud storage integration.

## Overview

DocEngine-X is an enterprise-grade full-stack application designed to process document generation requests asynchronously. It provides a RESTful API for submitting document generation jobs, a real-time WebSocket interface for status updates, and comprehensive audit logging for compliance and troubleshooting.

### Key Features

- **Asynchronous Job Processing**: Queue-based architecture using BullMQ and Redis for reliable job processing
- **Real-time Status Updates**: WebSocket integration via Socket.io for live client notifications
- **Template-Based Generation**: Handlebars template engine with PDF generation via Puppeteer
- **Cloud Storage Integration**: AWS S3 compatible storage (MinIO or AWS S3) for document persistence
- **Audit Trail**: Complete database logging of all document operations
- **High Availability**: Docker containerized multi-service architecture with health checks
- **Production-Grade Security**: CORS validation, rate limiting, input validation, and SQL injection prevention

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    Frontend Browser                         │
│               (React Dashboard / Web UI)                    │
└────────────────────────┬────────────────────────────────────┘
                         │ HTTP + WebSocket
                         ▼
┌─────────────────────────────────────────────────────────────┐
│                   Express.js API Server                      │
│  ├── Request Validation & Rate Limiting                     │
│  ├── Database Operations & Audit Logging                    │
│  └── Real-time Notifications (Socket.io)                   │
└────────────────────────┬────────────────────────────────────┘
                         │ BullMQ Job Queue
                         ▼
┌──────────────┬──────────────────────┬──────────────────────┐
│   Redis      │   PostgreSQL         │   S3 Compatible      │
│   (Queue)    │   (Metadata Store)   │   (File Storage)     │
└──────────────┴──────────────────────┴──────────────────────┘
       ▲                                           ▲
       │         Job Processing Worker Process    │
       └─────────────────────┬─────────────────────┘
                             │
        ┌────────────────────┴────────────────────┐
        │  ├── Template Rendering (Handlebars)    │
        │  ├── PDF Generation (Puppeteer)         │
        │  ├── File Upload to S3                  │
        │  └── Status Updates via Socket.io       │
        └─────────────────────────────────────────┘
```

## Technology Stack

### Backend Services
- **Node.js 18+**: Runtime environment
- **Express.js**: HTTP API framework
- **PostgreSQL 15**: Relational database for metadata and audit logs
- **Redis 7**: In-memory cache and message broker for job queues

### Document Processing
- **Handlebars**: Template engine for dynamic content rendering
- **Puppeteer**: Headless Chrome/Chromium for PDF generation
- **AWS SDK**: S3-compatible object storage client

### Infrastructure & Deployment
- **Docker**: Container runtime and isolation
- **Docker Compose**: Multi-container orchestration
- **MinIO** (included): S3-compatible local object storage for development
- **Socket.io**: Real-time WebSocket communication

## Project Structure

```
docengine-x/
├── src/
│   ├── index.js                      # API server entry point
│   ├── database/
│   │   └── connection.js             # PostgreSQL connection pool
│   ├── routes/
│   │   └── documents.js              # API endpoints
│   ├── services/
│   │   └── s3Service.js              # S3/MinIO integration
│   ├── queue/
│   │   └── queueManager.js           # BullMQ queue configuration
│   ├── worker/
│   │   ├── processor.js              # Job processing worker
│   │   └── documentGenerator.js      # PDF generation logic
│   ├── frontend/
│   │   ├── index.html                # Frontend HTML structure
│   │   ├── app.js                    # Frontend application logic
│   │   └── styles.css                # Frontend styling
│   └── templates/
│       ├── invoice.hbs               # Invoice template
│       ├── report.hbs                # Report template
│       └── certificate.hbs           # Certificate template
├── database.sql                      # Database schema
├── docker-compose.yml                # Multi-container orchestration
├── Dockerfile.api                    # API server container definition
├── Dockerfile.frontend               # Frontend server container definition
├── Dockerfile.worker                 # Document processor container definition
├── frontend-server.js                # Frontend Express server
├── package.json                      # Node.js dependencies
├── .env.example                      # Environment configuration template
└── README.md                         # This file
```

## Getting Started

### Prerequisites

For Docker-based deployment (recommended):
- Docker 20.10+
- Docker Compose 2.0+
- 4GB RAM minimum
- 10GB disk space available

For local development (without Docker):
- Node.js 18+
- PostgreSQL 15+
- Redis 7+
- Puppeteer system dependencies (libatk1.0-0, libatk-bridge2.0-0, etc.)

### Quick Start with Docker Compose

1. **Clone and Navigate to Project**
```bash
git clone <repository-url>
cd docengine-x
```

2. **Configure Environment**
```bash
cp .env.example .env
# Edit .env with your configuration (see Configuration section below)
```

3. **Start All Services**
```bash
docker compose up -d
```

Services will be available at:
- **Frontend**: http://localhost:3000
- **API**: http://localhost:3001
- **MinIO Console**: http://localhost:9001
- **PostgreSQL**: localhost:5432
- **Redis**: localhost:6379

4. **Verify Services Are Running**
```bash
docker compose ps
```

All containers should show status "Up". Check health:
```bash
docker compose logs api
docker compose logs worker
```

5. **Stop Services**
```bash
docker compose down
```

To stop and remove all data:
```bash
docker compose down -v
```

## Configuration

### Environment Variables (.env)

```bash
# Node Environment
NODE_ENV=production                    # production or development

# Server Configuration
SERVER_PORT=3001                       # API server port
FRONTEND_URL=http://localhost:3000     # Frontend URL for CORS

# Database Configuration
DB_HOST=postgres                       # PostgreSQL service name (Docker) or hostname
DB_PORT=5432                          # PostgreSQL port
DB_NAME=docengine_x                   # Database name
DB_USER=postgres                      # Database user
DB_PASSWORD=YOUR_DB_PASSWORD           # Database password (change in production)

# Redis Configuration
REDIS_HOST=redis                       # Redis service name (Docker) or hostname
REDIS_PORT=6379                       # Redis port

# S3/MinIO Configuration
AWS_ACCESS_KEY_ID=YOUR_ACCESS_KEY      # Access key ID
AWS_SECRET_ACCESS_KEY=YOUR_SECRET_KEY  # Secret access key
AWS_REGION=us-east-1                  # AWS region (optional)
AWS_S3_BUCKET=docengine-x-documents   # Bucket name
AWS_ENDPOINT=http://minio:9000        # MinIO endpoint (Docker) or AWS S3 endpoint
AWS_S3_FORCE_PATH_STYLE=true           # Use path-style URLs for MinIO
S3_PUBLIC_ENDPOINT=http://localhost:9000  # Public endpoint for browser access

# Logging
LOG_LEVEL=info                         # Log level: debug, info, warn, error

# Worker Configuration
WORKER_CONCURRENCY=3                   # Number of concurrent document generation jobs
```

### Default Credentials (Development Only)

MinIO Console:
- **URL**: http://localhost:9001
- **Username**: minioadmin
- **Password**: minioadmin

PostgreSQL:
- **Host**: localhost:5432
- **Username**: postgres
- **Password**: postgres (change in production)

**WARNING**: Change all default credentials before deploying to production.

## API Documentation

### Base URL
```
http://localhost:3001/api
```

### Endpoints

#### Generate Document
```http
POST /documents/generate
Content-Type: application/json

{
  "templateType": "invoice",
  "documentData": {
    "invoiceNumber": "INV-001",
    "customerName": "John Doe",
    "customerEmail": "john@example.com",
    "items": [
      {
        "description": "Service A",
        "quantity": 1,
        "unitPrice": 100,
        "total": 100
      }
    ],
    "subtotal": 100,
    "tax": 10,
    "total": 110
  }
}
```

**Response:**
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "status": "queued",
  "message": "Document generation job queued successfully"
}
```

#### Get Document Status
```http
GET /documents/{id}
```

**Response:**
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "status": "completed",
  "template_type": "invoice",
  "file_url": "http://s3-endpoint/docengine-x-documents/invoice/2024-01-15/550e8400-e29b-41d4-a716-446655440000.pdf",
  "file_name": "invoice.pdf",
  "file_size": 45230,
  "generation_time_ms": 2345,
  "created_at": "2024-01-15T13:30:00Z",
  "completed_at": "2024-01-15T13:30:02Z"
}
```

#### List Documents
```http
GET /documents?status=completed&templateType=invoice&limit=20&offset=0
```

**Query Parameters:**
- `status`: Filter by status (queued, processing, completed, failed)
- `templateType`: Filter by template type (invoice, report, certificate)
- `limit`: Number of documents to return (default: 20)
- `offset`: Pagination offset (default: 0)

#### Get Queue Statistics
```http
GET /documents/queue/stats
```

**Response:**
```json
{
  "waiting": 5,
  "active": 2,
  "completed": 145,
  "failed": 3,
  "delayed": 0
}
```

#### Download Document
```http
GET /documents/{id}/download
```

#### Delete Document
```http
DELETE /documents/{id}
```

**Response:**
```json
{
  "message": "Document deleted successfully",
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "fileName": "invoice.pdf"
}
```

### WebSocket Events

#### Subscribe to Document Updates
```javascript
const socket = io('http://localhost:3001');

// Subscribe to specific document
socket.emit('subscribe-document', 'document-id');

// Listen for status updates
socket.on('document-status-change', (data) => {
  console.log(`Document ${data.documentId} status: ${data.status}`);
});

// Listen for deletion
socket.on('document:deleted', (data) => {
  console.log(`Document ${data.fileName} was deleted`);
});
```

## Template Variables

### Invoice Template
- `invoiceNumber` (string): Invoice identifier
- `customerName` (string): Customer full name
- `customerEmail` (string): Customer email address
- `customerPhone` (string): Customer phone number
- `customerAddress` (string): Customer billing address
- `items` (array): Line items with `description`, `quantity`, `unitPrice`, `total`
- `subtotal` (number): Subtotal before tax
- `tax` (number): Tax amount
- `taxRate` (number): Tax percentage
- `discount` (number, optional): Discount amount
- `notes` (string, optional): Additional notes
- `dueDate` (string, optional): Payment due date

### Report Template
Custom data structure as defined in the template

### Certificate Template
Custom data structure as defined in the template

### Available Handlebars Helpers
- `formatDate(date)`: Format date to locale-specific format
- `formatCurrency(amount)`: Format number as currency
- `eq(a, b)`: Equality comparison for conditionals

## Database Schema

### public_documents Table
```sql
CREATE TABLE public_documents (
  id UUID PRIMARY KEY,
  status ENUM ('queued', 'processing', 'completed', 'failed'),
  template_type ENUM ('invoice', 'report', 'certificate'),
  file_url VARCHAR(500),
  error_reason TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP,
  document_data JSONB,
  file_name VARCHAR(255),
  file_size INTEGER,
  generation_time_ms INTEGER
);

CREATE INDEX idx_status ON public_documents(status);
CREATE INDEX idx_created_at ON public_documents(created_at);
```

### document_audit_log Table
```sql
CREATE TABLE document_audit_log (
  id SERIAL PRIMARY KEY,
  document_id UUID,
  action VARCHAR(50),
  old_status VARCHAR(50),
  new_status VARCHAR(50),
  timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

## Monitoring and Logging

### View Logs
```bash
# All services
docker compose logs -f

# Specific service
docker compose logs -f api
docker compose logs -f worker
docker compose logs -f postgres
docker compose logs -f redis
```

### Log Levels
The application uses structured logging with Pino:
- `debug`: Detailed diagnostic information
- `info`: General informational messages
- `warn`: Warning messages for recoverable issues
- `error`: Error messages for failures

Configure via `LOG_LEVEL` environment variable.

## Troubleshooting

### Services Not Starting
Check service health:
```bash
docker compose logs postgres
docker compose logs redis
docker compose logs api
```

Verify Docker daemon is running and sufficient resources are available.

### Database Connection Issues
Test PostgreSQL connectivity:
```bash
docker compose exec postgres psql -U postgres -d docengine_x -c "SELECT 1;"
```

### Redis Connection Issues
Test Redis connectivity:
```bash
docker compose exec redis redis-cli ping
```

### Worker Not Processing Jobs
1. Verify Redis is running: `docker compose logs redis`
2. Check worker logs: `docker compose logs worker`
3. Verify S3/MinIO is accessible if using cloud storage
4. Confirm database connectivity for status updates

### PDF Generation Failures
1. Ensure template file exists in `src/templates/{templateType}.hbs`
2. Verify JSON data matches template variables
3. Check Puppeteer logs in worker output
4. Confirm system has sufficient memory for Chrome/Chromium

### S3/MinIO Connectivity Issues
1. Verify MinIO container is running: `docker compose logs minio`
2. Check MinIO console: http://localhost:9001
3. Verify credentials match `.env` configuration
4. Test with MinIO client: `docker compose exec init-minio mc ls docengine`

## Production Deployment

### Security Checklist
- [ ] Change all default credentials (.env)
- [ ] Configure HTTPS/TLS certificates
- [ ] Enable CORS for production domain only
- [ ] Configure rate limiting appropriately
- [ ] Set `NODE_ENV=production`
- [ ] Use AWS S3 instead of MinIO for production
- [ ] Implement database backups
- [ ] Configure monitoring and alerting
- [ ] Enable database encryption
- [ ] Use strong, randomly generated passwords

### Performance Optimization
1. **Database**: Indexes are pre-configured on `status` and `created_at`
2. **Connection Pooling**: PostgreSQL pool size set to 20 connections
3. **Worker Concurrency**: Dynamically calculated from CPU cores
4. **Caching**: Redis caches frequently accessed data
5. **S3 Organization**: Files organized by date for efficient storage

### Scaling Considerations
- Increase `WORKER_CONCURRENCY` for more parallel document processing
- Adjust PostgreSQL `max_connections` for expected load
- Use external PostgreSQL and Redis services for multi-node deployments
- Consider S3 bucket lifecycle policies for cost optimization

## Development

### Local Setup Without Docker
```bash
# Install dependencies
npm install

# Start PostgreSQL and Redis manually
# Edit .env with localhost values

# Start API server
npm run dev

# Start worker (in separate terminal)
npm run worker:dev

# Start frontend (in separate terminal)
npm run frontend:dev
```

### Running Tests
```bash
npm run test
```

### Code Standards
- Code follows clean code principles
- All endpoints include input validation with Joi
- Error handling is comprehensive and logged
- Database queries use parameterized statements to prevent SQL injection
