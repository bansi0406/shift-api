const AppError = require('../utils/AppError');

// Every error in the app ends up here and returns the same JSON shape:
// { success: false, message: "...", details?: [...] }
function errorHandler(err, req, res, next) {
  let status = err.statusCode || 500;
  let message = err.message || 'Internal Server Error';
  let details = err.details;

  if (err.name === 'ValidationError') {
    status = 400;
    message = 'Validation failed';
    details = Object.values(err.errors).map((e) => e.message);
  } else if (err.name === 'CastError') {
    status = 400;
    message = `Invalid value for ${err.path}`;
  } else if (err.code === 11000) {
    status = 409;
    message = 'Duplicate value: this record already exists';
  } else if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    status = 401;
    message = 'Invalid or expired token';
  } else if (err.type === 'entity.parse.failed') {
    status = 400;
    message = 'Malformed JSON body';
  } else if (!(err instanceof AppError)) {
    status = 500;
    message = 'Internal Server Error';
    console.error(err);
  }

  const body = { success: false, message };
  if (details) body.details = details;

  res.status(status).json(body);
}

module.exports = errorHandler;