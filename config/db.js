const mongoose = require('mongoose');

/**
 * Connect to MongoDB Atlas (or configured MONGO_URI).
 * Ensures connection errors fail fast on startup.
 */
async function connectDB(uri) {
  const mongoUri = uri || process.env.MONGO_URI;
  if (!mongoUri) {
    throw new Error('MONGO_URI environment variable is required to connect to MongoDB.');
  }

  mongoose.set('strictQuery', true);

  const conn = await mongoose.connect(mongoUri, {
    autoIndex: true,
  });

  return conn;
}

module.exports = { connectDB };
