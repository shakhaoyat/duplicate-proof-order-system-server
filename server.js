require('dotenv').config();
const mongoose = require('mongoose');
const { connectDB } = require('./config/db');
const { seedProducts } = require('./config/seed');
const { assertProductionSafeConfig } = require('./config/authConfig');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT) || 5000;

async function startServer() {
  try {
    // Fail fast if AUTH_SECRET is missing/weak, ALLOW_DEMO_AUTH=true, or prod CLIENT_URL is missing
    assertProductionSafeConfig();

    await connectDB(process.env.MONGO_URI);
    console.log('Connected to MongoDB');

    await seedProducts();
    console.log('Product catalog verified');

    const app = createApp();
    const server = app.listen(PORT, () => {
      console.log(`Server listening on http://localhost:${PORT}`);
    });

    const shutdown = async (signal) => {
      console.log(`Received ${signal}. Closing server gracefully...`);
      server.close(async () => {
        await mongoose.disconnect();
        process.exit(0);
      });
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  } catch (error) {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  }
}

startServer();
