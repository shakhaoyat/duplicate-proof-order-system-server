const AUTH_COOKIE_NAME = 'auth_token';

function getAuthSecret() {
  const secret = process.env.AUTH_SECRET;
  if (!secret || typeof secret !== 'string' || secret.trim().length < 32) {
    throw new Error(
      'AUTH_SECRET environment variable must be set to a strong secret (at least 32 characters).'
    );
  }
  return secret;
}

function assertProductionSafeConfig() {
  if (process.env.ALLOW_DEMO_AUTH === 'true') {
    throw new Error(
      'ALLOW_DEMO_AUTH=true is prohibited. Demo authentication has been removed; set ALLOW_DEMO_AUTH=false.'
    );
  }

  getAuthSecret();

  if (process.env.NODE_ENV === 'production' && !process.env.CLIENT_URL) {
    throw new Error(
      'CLIENT_URL environment variable must be set in production for CORS protection.'
    );
  }
}

function getAuthCookieOptions() {
  const isProd = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: process.env.COOKIE_SAMESITE || (isProd ? 'none' : 'lax'),
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
}

function getClearCookieOptions() {
  const isProd = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: process.env.COOKIE_SAMESITE || (isProd ? 'none' : 'lax'),
    path: '/',
  };
}

module.exports = {
  AUTH_COOKIE_NAME,
  getAuthSecret,
  assertProductionSafeConfig,
  getAuthCookieOptions,
  getClearCookieOptions,
};
