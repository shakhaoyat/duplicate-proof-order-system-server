require('dotenv').config();
const { connectDB } = require('../config/db');
const { seedProducts } = require('../config/seed');
const { assertProductionSafeConfig } = require('../config/authConfig');
const { createApp } = require('../app');

const app = createApp();

let seedPromise = null;

async function ensureReady() {
  assertProductionSafeConfig();
  await connectDB(process.env.MONGO_URI);

  if (!seedPromise) {
    seedPromise = seedProducts().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  await seedPromise;
}

/**
 * Vercel Serverless Function entry point.
 * Ensures config validation, cached MongoDB connection, and initial catalog seed
 * before handing the request to the Express app.
 */
module.exports = async function handler(req, res) {
  try {
    await ensureReady();
    return app(req, res);
  } catch (error) {
    console.error('[Serverless Init Error]', error.message);
    return res.status(500).json({
      success: false,
      message: 'Server initialization error',
    });
  }
};
