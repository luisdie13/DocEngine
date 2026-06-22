const { Pool } = require('pg');
const dotenv = require('dotenv');
const pino = require('pino');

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

// Create connection pool
const pool = new Pool({
  host: process.env.DB_HOST || 'postgres', // Default to Docker service name
  port: process.env.DB_PORT || 5432,
  database: process.env.DB_NAME || 'docengine_x',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  query_timeout: 30000,
  statement_timeout: 30000,
});

// Handle pool events
pool.on('error', (err) => {
  console.error('Unexpected error on idle client', err);
});

// Monitor pool health every 30 seconds
const poolMonitoringInterval = setInterval(() => {
  try {
    const totalConnections = pool.totalCount;
    const idleConnections = pool.idleCount;
    const waitingRequests = pool.waitingCount;
    const activeConnections = totalConnections - idleConnections;

    // Calculate utilization percentage
    const utilizationPercent = totalConnections > 0 
      ? (activeConnections / totalConnections) * 100 
      : 0;

    // Log metrics
    logger.info({
      msg: 'PostgreSQL Pool Metrics',
      totalConnections,
      idleConnections,
      activeConnections,
      waitingRequests,
      utilizationPercent: utilizationPercent.toFixed(2)
    });

    // Alert if utilization exceeds 80% or if there are waiting requests
    if (utilizationPercent > 80) {
      logger.warn({
        msg: '⚠️ ALERT: PostgreSQL Pool Utilization High',
        utilizationPercent: utilizationPercent.toFixed(2),
        activeConnections,
        maxConnections: totalConnections,
        severity: 'HIGH'
      });
    }

    if (waitingRequests > 0) {
      logger.warn({
        msg: '⚠️ ALERT: Requests Waiting for Connection',
        waitingRequests,
        activeConnections,
        idleConnections,
        severity: 'CRITICAL'
      });
    }
  } catch (error) {
    logger.error('Error monitoring pool metrics:', error.message);
  }
}, 30000); // 30 seconds interval

// Cleanup monitoring interval on pool close
const originalClosePool = closePool;
closePool = async function() {
  clearInterval(poolMonitoringInterval);
  return originalClosePool();
};

// Initialize database and test connection
async function initializeDatabase() {
  try {
    const client = await pool.connect();
    const result = await client.query('SELECT NOW()');
    console.log('Database connected at:', result.rows[0].now);
    client.release();
    return true;
  } catch (error) {
    console.error('Database connection error:', error.message);
    throw error;
  }
}

// Query function
async function query(text, params) {
  try {
    const result = await pool.query(text, params);
    return result;
  } catch (error) {
    console.error('Query error:', error);
    throw error;
  }
}

// Get a single row
async function getOne(text, params) {
  const result = await query(text, params);
  return result.rows[0];
}

// Get multiple rows
async function getAll(text, params) {
  const result = await query(text, params);
  return result.rows;
}

// Execute insert/update/delete
async function execute(text, params) {
  const result = await query(text, params);
  return result;
}

// Close pool
async function closePool() {
  await pool.end();
}

module.exports = {
  pool,
  query,
  getOne,
  getAll,
  execute,
  initializeDatabase,
  closePool
};
