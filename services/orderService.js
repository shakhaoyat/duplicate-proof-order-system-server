const crypto = require('crypto');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Product = require('../models/Product');
const { AppError } = require('../middleware/errorHandler');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Normalizes and validates incoming checkout items.
 * Aggregates duplicate productId entries and sorts deterministically
 * so payload hashing is order-independent and lock acquisition is deadlock-free.
 */
function normalizeAndValidateItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new AppError(400, 'Order must contain a non-empty items array');
  }

  const merged = new Map();

  for (const item of rawItems) {
    if (!item || typeof item !== 'object') {
      throw new AppError(400, 'Each order item must be an object');
    }

    const { productId, quantity } = item;

    if (!productId || !mongoose.Types.ObjectId.isValid(String(productId))) {
      throw new AppError(400, `Invalid productId: ${productId}`);
    }

    if (
      typeof quantity !== 'number' ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 100
    ) {
      throw new AppError(400, 'Quantity must be an integer between 1 and 100');
    }

    const idStr = String(productId);
    merged.set(idStr, (merged.get(idStr) || 0) + quantity);
  }

  return Array.from(merged.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([productId, quantity]) => ({ productId, quantity }));
}

/**
 * Generates a deterministic SHA-256 fingerprint of the canonical order items.
 * Only productId and quantity are hashed; backend never trusts client prices or userId.
 */
function computeRequestHash(normalizedItems) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(normalizedItems))
    .digest('hex');
}

/**
 * Restores previously reserved stock in case a later item fails or order confirmation fails.
 */
async function rollbackReservedStock(reservedItems) {
  for (const reserved of reservedItems) {
    await Product.updateOne(
      { _id: reserved.productId },
      { $inc: { stock: reserved.quantity } }
    );
  }
}

/**
 * Waits briefly for a concurrent winning request (which owns the `pending` order)
 * to finish reserving stock and transition the order to `confirmed`.
 */
async function waitForInFlightOrder(userId, idempotencyKey) {
  const maxAttempts = 60;
  for (let i = 0; i < maxAttempts; i += 1) {
    const order = await Order.findOne({ userId, idempotencyKey });
    if (!order) {
      return null;
    }
    if (order.status !== 'pending') {
      return order;
    }
    await sleep(25);
  }
  return Order.findOne({ userId, idempotencyKey });
}

/**
 * Creates a duplicate-proof order using:
 * 1. Payload fingerprinting (409 Conflict if same key is reused with different items/qty).
 * 2. MongoDB unique index { userId: 1, idempotencyKey: 1 } as an atomic claim lock.
 * 3. Graceful handling of MongoDB E11000 duplicate key errors for concurrent requests.
 * 4. Atomic stock decrement (`stock: { $gte: quantity }`) with rollback on failure.
 */
async function createOrder({ userId, idempotencyKey, items }) {
  const normalizedItems = normalizeAndValidateItems(items);
  const requestHash = computeRequestHash(normalizedItems);

  // Fast-path check for an already completed (or currently in-flight) checkout
  const existing = await Order.findOne({ userId, idempotencyKey });
  if (existing) {
    const resolved =
      existing.status === 'pending'
        ? await waitForInFlightOrder(userId, idempotencyKey)
        : existing;

    if (resolved) {
      if (resolved.requestHash !== requestHash) {
        throw new AppError(
          409,
          'Idempotency-Key has already been used with a different checkout payload'
        );
      }
      if (resolved.status === 'pending') {
        throw new AppError(
          409,
          'Previous checkout attempt with this key is still processing; please retry status check'
        );
      }
      return { order: resolved, duplicate: true };
    }
  }

  // Fetch authoritative product records & pricing from MongoDB (never trust client prices)
  const productIds = normalizedItems.map((i) => i.productId);
  const products = await Product.find({ _id: { $in: productIds } });
  const productMap = new Map(products.map((p) => [String(p._id), p]));

  const orderItems = [];
  let totalAmount = 0;

  for (const item of normalizedItems) {
    const product = productMap.get(item.productId);
    if (!product) {
      throw new AppError(404, `Product not found: ${item.productId}`);
    }
    const unitPrice = product.price;
    const subtotal = unitPrice * item.quantity;
    totalAmount += subtotal;

    orderItems.push({
      productId: product._id,
      productName: product.name,
      quantity: item.quantity,
      unitPrice,
      subtotal,
    });
  }

  // Claim the (userId, idempotencyKey) slot atomically BEFORE decrementing stock.
  // If two simultaneous requests reach here, MongoDB's unique index guarantees only
  // ONE request succeeds; the loser receives error code 11000 and never touches stock.
  let pendingOrder;
  try {
    pendingOrder = await Order.create({
      userId,
      idempotencyKey,
      requestHash,
      items: orderItems,
      totalAmount,
      status: 'pending',
    });
  } catch (err) {
    if (err.code === 11000) {
      const winner = await waitForInFlightOrder(userId, idempotencyKey);
      if (winner) {
        if (winner.requestHash !== requestHash) {
          throw new AppError(
            409,
            'Idempotency-Key has already been used with a different checkout payload'
          );
        }
        if (winner.status === 'pending') {
          throw new AppError(
            409,
            'Concurrent checkout is still finalizing; check checkout status'
          );
        }
        return { order: winner, duplicate: true };
      }

      // Winner failed (e.g. insufficient stock) and cleaned up its pending claim
      throw new AppError(409, 'Insufficient stock or checkout conflict; please retry');
    }
    throw err;
  }

  // Winner exclusively reserves stock using atomic conditional updates
  const reservedItems = [];
  try {
    for (const item of orderItems) {
      const updated = await Product.findOneAndUpdate(
        {
          _id: item.productId,
          stock: { $gte: item.quantity },
        },
        {
          $inc: { stock: -item.quantity },
        },
        { new: true }
      );

      if (!updated) {
        await rollbackReservedStock(reservedItems);
        await Order.deleteOne({ _id: pendingOrder._id, status: 'pending' });
        throw new AppError(409, `Insufficient stock for ${item.productName}`);
      }

      reservedItems.push({
        productId: item.productId,
        quantity: item.quantity,
      });
    }

    const confirmedOrder = await Order.findOneAndUpdate(
      { _id: pendingOrder._id, status: 'pending' },
      { $set: { status: 'confirmed' } },
      { new: true }
    );

    if (!confirmedOrder) {
      await rollbackReservedStock(reservedItems);
      await Order.deleteOne({ _id: pendingOrder._id });
      throw new AppError(500, 'Failed to confirm order after stock reservation');
    }

    return { order: confirmedOrder, duplicate: false };
  } catch (err) {
    if (!err.isOperational) {
      // Unexpected failure after reservation: safely roll back stock & pending claim
      await rollbackReservedStock(reservedItems);
      await Order.deleteOne({ _id: pendingOrder._id, status: 'pending' });
    }
    throw err;
  }
}

async function getOrderByCheckoutId({ userId, checkoutId }) {
  const order = await Order.findOne({ userId, idempotencyKey: checkoutId });
  if (!order) {
    throw new AppError(404, 'No order found for this checkout ID');
  }
  return order;
}

async function getOrderById({ userId, orderId }) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new AppError(400, 'Invalid order ID');
  }
  const order = await Order.findOne({ _id: orderId, userId });
  if (!order) {
    throw new AppError(404, 'Order not found');
  }
  return order;
}

module.exports = {
  createOrder,
  getOrderByCheckoutId,
  getOrderById,
  computeRequestHash,
  normalizeAndValidateItems,
};
