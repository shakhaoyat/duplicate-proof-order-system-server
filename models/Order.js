const mongoose = require('mongoose');

const orderItemSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
    },
    // Snapshot of product name and price at order creation time
    productName: {
      type: String,
      required: true,
      trim: true,
    },
    quantity: {
      type: Number,
      required: true,
      min: [1, 'Quantity must be at least 1'],
      validate: {
        validator: Number.isInteger,
        message: 'Quantity must be an integer',
      },
    },
    unitPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    subtotal: {
      type: Number,
      required: true,
      min: 0,
    },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: [true, 'Authenticated userId is required'],
      trim: true,
      index: true,
    },
    idempotencyKey: {
      type: String,
      required: [true, 'Idempotency key is required'],
      trim: true,
    },
    // SHA-256 fingerprint of the canonical request payload so reusing an
    // idempotency key with a different cart/quantity is rejected with 409 Conflict.
    requestHash: {
      type: String,
      required: true,
    },
    items: {
      type: [orderItemSchema],
      required: true,
      validate: {
        validator: (items) => Array.isArray(items) && items.length > 0,
        message: 'Order must contain at least one item',
      },
    },
    totalAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    status: {
      type: String,
      enum: ['pending', 'confirmed', 'cancelled'],
      default: 'pending',
    },
  },
  {
    timestamps: true,
  }
);

/**
 * CRITICAL DATABASE-LEVEL PROTECTION:
 * Compound unique index guaranteeing at the MongoDB storage engine level that
 * two concurrent or retried requests for the same (userId, idempotencyKey)
 * can NEVER insert two separate order documents.
 */
orderSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });

module.exports = mongoose.model('Order', orderSchema);
