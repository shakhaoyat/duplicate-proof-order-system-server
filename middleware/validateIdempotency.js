const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * Validates the `Idempotency-Key` request header for order creation.
 */
function validateIdempotencyKey(req, res, next) {
  const rawKey = req.get('Idempotency-Key');

  if (!rawKey || typeof rawKey !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'Idempotency-Key header is required',
    });
  }

  const key = rawKey.trim();
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    return res.status(400).json({
      success: false,
      message:
        'Invalid Idempotency-Key format. Expected 8-128 alphanumeric, hyphen, or underscore characters.',
    });
  }

  req.idempotencyKey = key;
  return next();
}

module.exports = { validateIdempotencyKey };
