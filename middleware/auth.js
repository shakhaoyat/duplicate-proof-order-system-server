const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { AUTH_COOKIE_NAME, getAuthSecret } = require('../config/authConfig');

/**
 * Signs a short-lived JWT containing the user's MongoDB ID, role, and tokenVersion.
 */
function signAuthToken(user) {
  return jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      tokenVersion: user.tokenVersion || 0,
    },
    getAuthSecret(),
    {
      expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    }
  );
}

/**
 * Extracts a JWT from either the HttpOnly cookie (preferred for browsers)
 * or an Authorization: Bearer <token> header (for API clients).
 */
function extractTokenFromRequest(req) {
  if (req.cookies && typeof req.cookies[AUTH_COOKIE_NAME] === 'string') {
    const cookieToken = req.cookies[AUTH_COOKIE_NAME].trim();
    if (cookieToken) return cookieToken;
  }

  const authHeader = req.get('Authorization');
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match && match[1]) {
      return match[1].trim();
    }
  }

  return null;
}

/**
 * Production authentication middleware.
 * Rejects all unauthenticated, expired, tampered, or logged-out requests with 401.
 * Never falls back to any demo user and never trusts req.body.userId.
 */
async function authenticateUser(req, res, next) {
  try {
    const authHeader = req.get('Authorization');
    if (authHeader && !/^Bearer\s+.+$/i.test(authHeader)) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized: Invalid Authorization header format',
      });
    }

    const token = extractTokenFromRequest(req);
    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized: Authentication required',
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, getAuthSecret());
    } catch (err) {
      const message =
        err.name === 'TokenExpiredError'
          ? 'Unauthorized: Session expired, please sign in again'
          : 'Unauthorized: Invalid authentication token';
      return res.status(401).json({
        success: false,
        message,
      });
    }

    if (!decoded || typeof decoded.sub !== 'string') {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized: Malformed token payload',
      });
    }

    const user = await User.findById(decoded.sub).select(
      'name email role tokenVersion'
    );

    if (!user || user.tokenVersion !== decoded.tokenVersion) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized: Session is no longer valid, please sign in again',
      });
    }

    req.user = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
    };

    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  authenticateUser,
  signAuthToken,
  extractTokenFromRequest,
};
