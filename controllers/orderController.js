const orderService = require('../services/orderService');
const Order = require('../models/Order');

async function createOrder(req, res, next) {
  try {
    const { items } = req.body || {};
    const { order, duplicate } = await orderService.createOrder({
      userId: req.user.id,
      idempotencyKey: req.idempotencyKey,
      items,
    });

    return res.status(duplicate ? 200 : 201).json({
      success: true,
      message: duplicate ? 'Order already exists' : 'Order placed successfully',
      duplicate,
      order,
    });
  } catch (err) {
    return next(err);
  }
}

async function getOrderByCheckoutId(req, res, next) {
  try {
    const { checkoutId } = req.params;
    const order = await orderService.getOrderByCheckoutId({
      userId: req.user.id,
      checkoutId: String(checkoutId).trim(),
    });

    return res.status(200).json({
      success: true,
      message: 'Order found for checkout ID',
      duplicate: true,
      order,
    });
  } catch (err) {
    return next(err);
  }
}

async function getOrderById(req, res, next) {
  try {
    const order = await orderService.getOrderById({
      userId: req.user.id,
      orderId: req.params.id,
    });

    return res.status(200).json({
      success: true,
      order,
    });
  } catch (err) {
    return next(err);
  }
}

async function getUserOrders(req, res, next) {
  try {
    const orders = await Order.find({
      userId: req.user.id,
      status: { $ne: 'pending' },
    })
      .sort({ createdAt: -1 })
      .limit(20);

    return res.status(200).json({
      success: true,
      orders,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createOrder,
  getOrderByCheckoutId,
  getOrderById,
  getUserOrders,
};
