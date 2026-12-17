require('dotenv').config();
const mongoose = require('mongoose');
const { connectDB } = require('../config/db');
const Order = require('../models/Order');
const User = require('../models/User');

/**
 * Inspects legacy demo-user orders (orders where `userId` is not a 24-hex ObjectId)
 * without deleting or modifying any data unless `--apply --legacy-id=... --target-email=...` is passed.
 *
 * Usage:
 *   node scripts/migrateDemoOrders.js
 *   node scripts/migrateDemoOrders.js --apply --legacy-id=demo-user-1 --target-email=customer@example.com
 */
async function run() {
  await connectDB(process.env.MONGO_URI);

  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const legacyArg = args.find((a) => a.startsWith('--legacy-id='));
  const emailArg = args.find((a) => a.startsWith('--target-email='));

  const legacyOrders = await Order.find({
    userId: { $not: /^[0-9a-fA-F]{24}$/ },
  }).select('_id userId idempotencyKey totalAmount status createdAt');

  console.log(`Found ${legacyOrders.length} legacy (non-ObjectId) order(s).`);
  for (const order of legacyOrders) {
    console.log(
      `- Order ${order._id} | legacy userId=${order.userId} | key=${order.idempotencyKey} | total=${order.totalAmount} | status=${order.status}`
    );
  }

  if (!apply) {
    console.log(
      'Dry-run mode: no orders were modified or deleted. Pass --apply --legacy-id=<id> --target-email=<email> to reassign legacy orders to a real user.'
    );
    await mongoose.disconnect();
    return;
  }

  if (!legacyArg || !emailArg) {
    throw new Error('Both --legacy-id=<id> and --target-email=<email> are required with --apply');
  }

  const legacyUserId = legacyArg.split('=')[1];
  const targetEmail = emailArg.split('=')[1].trim().toLowerCase();

  const targetUser = await User.findOne({ email: targetEmail });
  if (!targetUser) {
    throw new Error(`Target user not found for email: ${targetEmail}`);
  }

  const result = await Order.updateMany(
    { userId: legacyUserId },
    { $set: { userId: String(targetUser._id) } }
  );

  console.log(
    `Migrated ${result.modifiedCount} order(s) from "${legacyUserId}" to user ${targetUser._id} (${targetUser.email}).`
  );
  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error('Migration check failed:', err.message);
  await mongoose.disconnect();
  process.exit(1);
});
