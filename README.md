# Maison Obsidian — Backend API (`server/`)

Express.js + MongoDB REST API powering the **Duplicate-Proof Order Management System** with real JWT/bcrypt user authentication, database-enforced idempotency, and atomic stock reservation.

---

## Tech Stack

- **Runtime & Framework:** Node.js, Express.js
- **Database & ODM:** MongoDB Atlas, Mongoose
- **Authentication & Security:** `bcryptjs`, `jsonwebtoken`, `cookie-parser`, `cors`, `dotenv`
- **Testing:** Jest, Supertest, `mongodb-memory-server`

---

## Folder Structure

```text
server/
├── api/
│   └── index.js           # Vercel Serverless Function entry point (cached DB + seed + Express app)
├── config/
│   ├── authConfig.js      # Production config guards, AUTH_SECRET validation, HttpOnly cookie options
│   ├── db.js              # Cached Mongoose connection (reused across warm serverless invocations)
│   └── seed.js            # Initial boutique sneaker catalog seeding
├── controllers/
│   ├── authController.js  # Register, login, logout (tokenVersion revocation), /me
│   ├── orderController.js # Order creation, checkout lookup, order history
│   └── productController.js
├── middleware/
│   ├── auth.js            # Strict JWT verification (cookie + Bearer) & session check
│   ├── errorHandler.js    # Operational AppError & Mongoose error formatting
│   └── validateIdempotency.js
├── models/
│   ├── Order.js           # Compound unique index { userId: 1, idempotencyKey: 1 }
│   ├── Product.js         # Non-negative integer stock constraints
│   └── User.js            # Unique email, select:false passwordHash, tokenVersion
├── routes/
│   ├── authRoutes.js      # /api/auth/*
│   ├── orderRoutes.js     # /api/orders/* (all protected)
│   └── productRoutes.js   # /api/products
├── scripts/
│   └── migrateDemoOrders.js # Non-destructive inspection/reassignment of legacy demo orders
├── services/
│   └── orderService.js    # Idempotency lock, E11000 handling, requestHash check, atomic stock & rollback
├── tests/
│   └── order.test.js      # Auth, ownership, concurrency, and stock integration tests
├── .env.example
├── .gitignore
├── app.js
└── server.js
```

---

## Environment Variables

Copy `.env.example` to `.env` (never commit `.env`):

```env
NODE_ENV=production
PORT=5000
MONGO_URI=
CLIENT_URL=
AUTH_SECRET=
ALLOW_DEMO_AUTH=false
JWT_EXPIRES_IN=7d
COOKIE_SAMESITE=none
```

| Variable | Required | Description |
| :--- | :--- | :--- |
| `NODE_ENV` | Yes | `development` locally; `production` in deployed environments (`trust proxy` + `Secure` cookies). |
| `PORT` | No | HTTP port (default `5000`). |
| `MONGO_URI` | Yes | MongoDB Atlas connection URI. |
| `CLIENT_URL` | Yes (in prod) | Comma-separated allowed frontend origin(s) for CORS with `credentials: true` (e.g. `http://localhost:3000` locally). |
| `AUTH_SECRET` | Yes | JWT signing secret (minimum 32 characters). Generate with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. |
| `ALLOW_DEMO_AUTH` | Yes | Must be `false`. Startup aborts if set to `true`. |
| `JWT_EXPIRES_IN` | No | Token lifetime (default `7d`). |
| `COOKIE_SAMESITE` | No | `lax` for local/same-site HTTP dev, `none` for cross-origin HTTPS deployments. |

---

## Scripts & Local Development

```bash
# Install dependencies
npm install

# Start with watch mode (requires server/.env)
npm run dev

# Start production server
npm start

# Run Jest + Supertest integration suite (uses mongodb-memory-server)
npm test
```

---

## API Reference

### Authentication (`/api/auth`)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Public | Validates `name`, `email`, `password` (≥8 chars), hashes with bcrypt (cost 12), creates `User`, sets `HttpOnly` cookie, returns `201`. |
| `POST` | `/api/auth/login` | Public | Validates credentials, sets `HttpOnly` cookie, returns `200`. |
| `POST` | `/api/auth/logout` | Optional | Increments `user.tokenVersion` to invalidate active tokens/cookies immediately and clears cookie. |
| `GET` | `/api/auth/me` | Required (`401`) | Returns the authenticated user (`id`, `name`, `email`, `role`). |

### Products & Orders (`/api/products`, `/api/orders`)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Health check (`{ success: true, status: 'ok' }`). |
| `GET` | `/api/products` | Public | Lists available sneakers and stock counts. |
| `POST` | `/api/orders` | Required (`401`) | Requires `Idempotency-Key` header. Creates a new order (`201`) or returns the existing order (`200`, `duplicate: true`). |
| `GET` | `/api/orders/checkout/:checkoutId` | Required (`401`) | Checks whether an order exists for the authenticated user's `checkoutId`. |
| `GET` | `/api/orders/:id` | Required (`401`) | Fetches an order owned by `req.user.id` (`404` otherwise). |
| `GET` | `/api/orders` | Required (`401`) | Lists up to 20 recent confirmed orders for `req.user.id`. |

---

## Idempotency & Stock Safety Guarantees

1. **Compound Unique Index (`{ userId: 1, idempotencyKey: 1 }`):** Enforced at the MongoDB storage level in [`models/Order.js`](./models/Order.js).
2. **Claim Before Stock Deduction:** [`services/orderService.js`](./services/orderService.js) inserts a `pending` order claim before decrementing inventory. Concurrent requests hitting error `11000` wait briefly for the winning request to confirm and return `200 OK` with `duplicate: true`.
3. **Payload Fingerprinting:** Computes a deterministic SHA-256 `requestHash` over sorted `{ productId, quantity }`; reusing the same `Idempotency-Key` with different items/quantities returns `409 Conflict`.
4. **Atomic Stock & Rollback:** Reserves stock with `Product.findOneAndUpdate({ _id, stock: { $gte: quantity } }, { $inc: { stock: -quantity } })`. If any item lacks stock, earlier reservations are restored and the `pending` claim is deleted.
5. **Server-Side Pricing & Ownership:** Ignores any `userId` or price fields sent from the client.

---

## Deploying `server/` to Vercel (Separate Repository)

This repository includes [`vercel.json`](./vercel.json) and [`api/index.js`](./api/index.js) so Express runs as a Vercel Serverless Function with cached MongoDB Atlas connections.

Set these Environment Variables in the **Backend Vercel Project**:
- `NODE_ENV=production`
- `MONGO_URI=<your-mongodb-atlas-uri>`
- `AUTH_SECRET=<32+-char-random-hex-secret>`
- `ALLOW_DEMO_AUTH=false`
- `CLIENT_URL=https://your-frontend.vercel.app` (exact frontend origin, no trailing slash)
- `COOKIE_SAMESITE=none` (or `lax` if using the Next.js `/api/*` rewrite proxy on the frontend)
- `JWT_EXPIRES_IN=7d`

> **MongoDB Atlas Network Access:** Whitelist `0.0.0.0/0` (or Vercel IP ranges) in MongoDB Atlas Network Access so Vercel Serverless Functions can connect.

---

## Legacy Demo Order Migration

To inspect legacy non-ObjectId orders without modifying data:

```bash
node scripts/migrateDemoOrders.js
```

To reassign legacy orders to a real registered account:

```bash
node scripts/migrateDemoOrders.js --apply --legacy-id=demo-user-1 --target-email=customer@example.com
```
