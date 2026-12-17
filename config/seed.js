const Product = require('../models/Product');

const DEFAULT_PRODUCTS = [
  {
    name: 'Premium Sneakers',
    description:
      'Hand-finished obsidian calfskin low-top sneakers with brushed champagne-gold eyelets and full-grain leather lining.',
    price: 1500,
    image: '/images/premium-sneakers.jpg',
    stock: 25,
  },
  {
    name: 'Obsidian Court Low',
    description:
      'Minimalist matte nubuck court silhouette featuring tonal waxed laces and sculpted rubber cupsole.',
    price: 2200,
    image: '/images/obsidian-court.jpg',
    stock: 15,
  },
  {
    name: 'Atelier Runner Suede',
    description:
      'Architectural suede and ballistic mesh runner with cushioned leather footbed and brass heel clip.',
    price: 2800,
    image: '/images/atelier-runner.jpg',
    stock: 12,
  },
];

/**
 * Seeds initial boutique footwear products if the collection is empty.
 */
async function seedProducts() {
  const count = await Product.countDocuments();
  if (count === 0) {
    await Product.insertMany(DEFAULT_PRODUCTS);
  }
}

module.exports = { seedProducts, DEFAULT_PRODUCTS };
