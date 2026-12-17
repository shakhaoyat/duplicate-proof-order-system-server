const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

// Configure a strong test AUTH_SECRET and disable demo auth before importing app
process.env.AUTH_SECRET = crypto.randomBytes(48).toString('hex');
process.env.ALLOW_DEMO_AUTH = 'false';

const { createApp } = require('../app');
const { assertProductionSafeConfig } = require('../config/authConfig');
const Product = require('../models/Product');
const Order = require('../models/Order');
const User = require('../models/User');
const { signAuthToken } = require('../middleware/auth');

let mongoServer;
let app;
let sneakers;
let courtLow;

async function registerAgent(name, email, password = 'StrongPassword123!') {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({ name, email, password });
  return { agent, res };
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  await User.syncIndexes();
  await Order.syncIndexes();
  app = createApp();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  await Order.deleteMany({});
  await Product.deleteMany({});
  await User.deleteMany({});

  [sneakers, courtLow] = await Product.insertMany([
    {
      name: 'Premium Sneakers',
      description: 'Hand-finished obsidian calfskin low-top sneakers.',
      price: 1500,
      image: '/images/premium-sneakers.jpg',
      stock: 10,
    },
    {
      name: 'Obsidian Court Low',
      description: 'Minimalist matte nubuck court silhouette.',
      price: 2200,
      image: '/images/obsidian-court.jpg',
      stock: 5,
    },
  ]);
});

describe('Production Authentication & Authorization', () => {
  test('1. Registration works, hashes password with bcrypt, sets HttpOnly cookie, and prevents duplicate emails', async () => {
    const { res } = await registerAgent('Aarav Rahman', 'aarav@example.com');

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.user.email).toBe('aarav@example.com');
    expect(res.body.user.role).toBe('user');
    expect(res.body.user.passwordHash).toBeUndefined();

    const setCookie = res.headers['set-cookie']?.[0] || '';
    expect(setCookie).toContain('auth_token=');
    expect(setCookie).toContain('HttpOnly');

    const storedUser = await User.findById(res.body.user.id).select('+passwordHash');
    expect(storedUser).toBeTruthy();
    expect(storedUser.passwordHash).not.toBe('StrongPassword123!');
    expect(storedUser.passwordHash.startsWith('$2')).toBe(true);

    // Duplicate email rejected with 409
    const dup = await request(app).post('/api/auth/register').send({
      name: 'Aarav Copy',
      email: 'AARAV@example.com',
      password: 'StrongPassword123!',
    });
    expect(dup.status).toBe(409);
  });

  test('2 & 3. Login works with valid credentials and rejects invalid credentials', async () => {
    await registerAgent('Zara Chowdhury', 'zara@example.com', 'ValidPass99!');

    const badPassword = await request(app).post('/api/auth/login').send({
      email: 'zara@example.com',
      password: 'WrongPassword!',
    });
    expect(badPassword.status).toBe(401);

    const unknownEmail = await request(app).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'ValidPass99!',
    });
    expect(unknownEmail.status).toBe(401);

    const agent = request.agent(app);
    const okLogin = await agent.post('/api/auth/login').send({
      email: 'zara@example.com',
      password: 'ValidPass99!',
    });
    expect(okLogin.status).toBe(200);
    expect(okLogin.body.user.email).toBe('zara@example.com');

    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe('zara@example.com');
  });

  test('4. Logout invalidates the session server-side even if the old cookie or JWT is replayed', async () => {
    const { agent, res: regRes } = await registerAgent('Nadia Islam', 'nadia@example.com');
    const capturedCookie = regRes.headers['set-cookie'][0].split(';')[0];

    const user = await User.findById(regRes.body.user.id);
    const capturedBearer = signAuthToken(user);

    const logoutRes = await agent.post('/api/auth/logout');
    expect(logoutRes.status).toBe(200);

    // Agent cookie cleared
    const afterLogoutAgent = await agent.get('/api/auth/me');
    expect(afterLogoutAgent.status).toBe(401);

    // Replaying the old captured cookie fails (tokenVersion incremented on logout)
    const replayCookie = await request(app)
      .get('/api/auth/me')
      .set('Cookie', capturedCookie);
    expect(replayCookie.status).toBe(401);

    // Replaying the old captured Bearer token also fails
    const replayBearer = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${capturedBearer}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ items: [{ productId: sneakers._id.toString(), quantity: 1 }] });
    expect(replayBearer.status).toBe(401);
  });

  test('5. Unauthenticated requests to orders and /auth/me return 401', async () => {
    const createRes = await request(app)
      .post('/api/orders')
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        userId: 'demo-user-1',
        items: [{ productId: sneakers._id.toString(), quantity: 1 }],
      });
    expect(createRes.status).toBe(401);

    const listRes = await request(app).get('/api/orders');
    expect(listRes.status).toBe(401);

    const meRes = await request(app).get('/api/auth/me');
    expect(meRes.status).toBe(401);
  });

  test('7. Users cannot access another user’s orders', async () => {
    const { agent: alice } = await registerAgent('Alice', 'alice@example.com');
    const { agent: bob } = await registerAgent('Bob', 'bob@example.com');

    const checkoutId = crypto.randomUUID();
    const orderRes = await alice
      .post('/api/orders')
      .set('Idempotency-Key', checkoutId)
      .send({ items: [{ productId: sneakers._id.toString(), quantity: 1 }] });
    expect(orderRes.status).toBe(201);

    const aliceOrderId = orderRes.body.order._id;

    const bobById = await bob.get(`/api/orders/${aliceOrderId}`);
    expect(bobById.status).toBe(404);

    const bobByCheckout = await bob.get(`/api/orders/checkout/${checkoutId}`);
    expect(bobByCheckout.status).toBe(404);

    const bobList = await bob.get('/api/orders');
    expect(bobList.status).toBe(200);
    expect(bobList.body.orders).toHaveLength(0);
  });

  test('8. Demo Authentication cannot be used and ALLOW_DEMO_AUTH=true is rejected', async () => {
    const demoEndpointRes = await request(app)
      .post('/api/auth/demo-session')
      .send({ userId: 'demo-user-1' });
    expect(demoEndpointRes.status).toBe(404);

    const prevFlag = process.env.ALLOW_DEMO_AUTH;
    process.env.ALLOW_DEMO_AUTH = 'true';
    expect(() => assertProductionSafeConfig()).toThrow(/ALLOW_DEMO_AUTH=true/);
    process.env.ALLOW_DEMO_AUTH = prevFlag;
  });

  test('11. Expired or invalid tokens are rejected with 401', async () => {
    const { res: regRes } = await registerAgent('Tariq', 'tariq@example.com');
    const expiredToken = jwt.sign(
      { sub: regRes.body.user.id, role: 'user', tokenVersion: 0 },
      process.env.AUTH_SECRET,
      { expiresIn: '-10s' }
    );

    const expiredRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.message).toMatch(/expired/i);

    const tamperedRes = await request(app)
      .get('/api/orders')
      .set('Authorization', 'Bearer invalid.jwt.token');
    expect(tamperedRes.status).toBe(401);
  });
});

describe('Duplicate-Proof Order Management with Authenticated Users', () => {
  test('6. Authenticated user creates an order and backend ignores spoofed userId/price', async () => {
    const { agent, res: regRes } = await registerAgent('Client One', 'client1@example.com');
    const checkoutId = crypto.randomUUID();

    const res = await agent
      .post('/api/orders')
      .set('Idempotency-Key', checkoutId)
      .send({
        userId: 'spoofed-user-id',
        items: [{ productId: sneakers._id.toString(), quantity: 2, unitPrice: 1 }],
      });

    expect(res.status).toBe(201);
    expect(res.body.duplicate).toBe(false);
    expect(res.body.order.totalAmount).toBe(3000);
    expect(res.body.order.userId).toBe(regRes.body.user.id);

    const updated = await Product.findById(sneakers._id);
    expect(updated.stock).toBe(8);
  });

  test('9. Duplicate protection: 5 simultaneous requests & retries create only ONE order and deduct stock once', async () => {
    const { agent } = await registerAgent('Concurrent User', 'concurrent@example.com');
    const checkoutId = crypto.randomUUID();
    const payload = {
      items: [{ productId: sneakers._id.toString(), quantity: 2 }],
    };

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        agent.post('/api/orders').set('Idempotency-Key', checkoutId).send(payload)
      )
    );

    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    expect(responses.filter((r) => r.status === 200)).toHaveLength(4);

    const orderIds = new Set(responses.map((r) => r.body.order._id));
    expect(orderIds.size).toBe(1);
    expect(await Order.countDocuments()).toBe(1);

    // Retry with different payload returns 409 Conflict
    const mismatch = await agent
      .post('/api/orders')
      .set('Idempotency-Key', checkoutId)
      .send({ items: [{ productId: sneakers._id.toString(), quantity: 4 }] });
    expect(mismatch.status).toBe(409);

    const updated = await Product.findById(sneakers._id);
    expect(updated.stock).toBe(8);
  });

  test('10. Different authenticated users can place separate orders using the same idempotency key', async () => {
    const { agent: alice, res: aliceReg } = await registerAgent('Alice', 'alice2@example.com');
    const { agent: bob, res: bobReg } = await registerAgent('Bob', 'bob2@example.com');
    const sharedKey = crypto.randomUUID();

    const [resA, resB] = await Promise.all([
      alice
        .post('/api/orders')
        .set('Idempotency-Key', sharedKey)
        .send({ items: [{ productId: sneakers._id.toString(), quantity: 1 }] }),
      bob
        .post('/api/orders')
        .set('Idempotency-Key', sharedKey)
        .send({ items: [{ productId: sneakers._id.toString(), quantity: 1 }] }),
    ]);

    expect(resA.status).toBe(201);
    expect(resB.status).toBe(201);
    expect(resA.body.order._id).not.toBe(resB.body.order._id);
    expect(resA.body.order.userId).toBe(aliceReg.body.user.id);
    expect(resB.body.order.userId).toBe(bobReg.body.user.id);
    expect(await Order.countDocuments()).toBe(2);
  });

  test('Concurrent last-unit race & multi-item insufficient stock rollback', async () => {
    const { agent: alice } = await registerAgent('Alice', 'alice3@example.com');
    const { agent: bob } = await registerAgent('Bob', 'bob3@example.com');

    // Multi-item failure rolls back earlier reserved stock
    const rollbackRes = await alice
      .post('/api/orders')
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        items: [
          { productId: sneakers._id.toString(), quantity: 2 },
          { productId: courtLow._id.toString(), quantity: 99 },
        ],
      });
    expect(rollbackRes.status).toBe(409);
    expect(await Order.countDocuments()).toBe(0);
    expect((await Product.findById(sneakers._id)).stock).toBe(10);

    // Last-unit race between two real customers
    await Product.updateOne({ _id: sneakers._id }, { $set: { stock: 1 } });

    const [raceA, raceB] = await Promise.all([
      alice
        .post('/api/orders')
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ items: [{ productId: sneakers._id.toString(), quantity: 1 }] }),
      bob
        .post('/api/orders')
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ items: [{ productId: sneakers._id.toString(), quantity: 1 }] }),
    ]);

    expect([raceA.status, raceB.status].sort()).toEqual([201, 409]);
    expect(await Order.countDocuments()).toBe(1);
    expect((await Product.findById(sneakers._id)).stock).toBe(0);
  });
});
