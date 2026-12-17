const express = require('express');
const {
  createOrder,
  getOrderByCheckoutId,
  getOrderById,
  getUserOrders,
} = require('../controllers/orderController');
const { authenticateUser } = require('../middleware/auth');
const { validateIdempotencyKey } = require('../middleware/validateIdempotency');

const router = express.Router();

router.use(authenticateUser);

router.get('/', getUserOrders);
router.post('/', validateIdempotencyKey, createOrder);
router.get('/checkout/:checkoutId', getOrderByCheckoutId);
router.get('/:id', getOrderById);

module.exports = router;
