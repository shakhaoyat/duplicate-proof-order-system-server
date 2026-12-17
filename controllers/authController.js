const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { AppError } = require('../middleware/errorHandler');
const {
  AUTH_COOKIE_NAME,
  getAuthCookieOptions,
  getClearCookieOptions,
  getAuthSecret,
} = require('../config/authConfig');
const {
  extractTokenFromRequest,
  signAuthToken,
} = require('../middleware/auth');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BCRYPT_ROUNDS = 12;

function sanitizeUser(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}

async function register(req, res, next) {
  try {
    const { name, email, password } = req.body || {};

    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
      throw new AppError(400, 'Name must be between 2 and 80 characters');
    }

    if (typeof email !== 'string' || !EMAIL_REGEX.test(email.trim().toLowerCase())) {
      throw new AppError(400, 'Please provide a valid email address');
    }

    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      throw new AppError(400, 'Password must be between 8 and 128 characters');
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      throw new AppError(409, 'An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    let user;
    try {
      user = await User.create({
        name: name.trim(),
        email: normalizedEmail,
        passwordHash,
        role: 'user',
      });
    } catch (err) {
      if (err.code === 11000) {
        throw new AppError(409, 'An account with this email already exists');
      }
      throw err;
    }

    const token = signAuthToken(user);
    res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());

    return res.status(201).json({
      success: true,
      message: 'Account created successfully',
      user: sanitizeUser(user),
    });
  } catch (err) {
    return next(err);
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body || {};

    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !email.trim() ||
      !password
    ) {
      throw new AppError(400, 'Email and password are required');
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail }).select(
      '+passwordHash'
    );

    if (!user) {
      throw new AppError(401, 'Invalid email or password');
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      throw new AppError(401, 'Invalid email or password');
    }

    const token = signAuthToken(user);
    res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());

    return res.status(200).json({
      success: true,
      message: 'Signed in successfully',
      user: sanitizeUser(user),
    });
  } catch (err) {
    return next(err);
  }
}

async function logout(req, res, next) {
  try {
    const token = extractTokenFromRequest(req);
    if (token) {
      try {
        const decoded = jwt.verify(token, getAuthSecret());
        if (decoded?.sub) {
          // Invalidate existing tokens/cookies server-side immediately
          await User.updateOne(
            { _id: decoded.sub },
            { $inc: { tokenVersion: 1 } }
          );
        }
      } catch {
        // Token already invalid/expired; still clear cookie cleanly
      }
    }

    res.clearCookie(AUTH_COOKIE_NAME, getClearCookieOptions());

    return res.status(200).json({
      success: true,
      message: 'Signed out successfully',
    });
  } catch (err) {
    return next(err);
  }
}

function getMe(req, res) {
  return res.status(200).json({
    success: true,
    user: req.user,
  });
}

module.exports = {
  register,
  login,
  logout,
  getMe,
};
