const Product = require('../models/Product');

async function getProducts(req, res, next) {
  try {
    const products = await Product.find().sort({ createdAt: 1 });
    return res.status(200).json({
      success: true,
      products,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getProducts };
