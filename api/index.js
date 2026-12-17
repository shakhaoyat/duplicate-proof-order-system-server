require('dotenv').config();
const { connectDB } = require('../config/db');
const { seedProducts } = require('../config/seed');
const { assertProductionSafeConfig } = require('../config/authConfig');
const { createApp } = require('../app');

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

const app = createApp({
  preRouteMiddleware: async (req, res, next) => {
    try {
      await ensureReady();
      return next();
    } catch (error) {
      console.error('[Serverless Init Error]', error.message);
      return res.status(500).json({
        success: false,
        message: 'Server configuration or database connection error',
      });
    }
  },
});

// Export the Express app directly for Vercel's Node.js Serverless Runtime
module.exports = app;
