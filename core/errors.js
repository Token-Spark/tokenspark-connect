class ConnectError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ConnectError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function asConnectError(error, fallbackCode = 'INTERNAL_ERROR') {
  if (error instanceof ConnectError) return error;
  return new ConnectError(fallbackCode, error && error.message ? error.message : String(error));
}

function publicError(error) {
  const normalized = asConnectError(error);
  return { code: normalized.code, message: normalized.message, details: normalized.details };
}

module.exports = { ConnectError, asConnectError, publicError };
