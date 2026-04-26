const util = require('util');

const MAX_LOG_CHARS = 5000;

function truncate(value) {
  const text = typeof value === 'string' ? value : util.inspect(value, { depth: 6 });
  if (text.length <= MAX_LOG_CHARS) return text;
  return `${text.slice(0, MAX_LOG_CHARS)}... [truncated ${text.length - MAX_LOG_CHARS} chars]`;
}

function sanitizeForLog(value, key) {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item, key));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([entryKey, entryValue]) => [
        entryKey,
        sanitizeForLog(entryValue, entryKey),
      ]),
    );
  }
  if (typeof value === 'string') {
    const lowerKey = String(key || '').toLowerCase();
    if (
      lowerKey.includes('authorization') ||
      lowerKey.includes('api_key') ||
      lowerKey.includes('apikey') ||
      lowerKey.includes('token')
    ) {
      return '<redacted>';
    }
    if (lowerKey.includes('base64') || lowerKey === 'data') {
      return `<base64:${value.length} chars>`;
    }
  }
  return value;
}

function createLogger(scope) {
  return {
    info(message, meta) {
      if (meta === undefined) {
        console.log(`[${scope}] ${message}`);
        return;
      }
      console.log(`[${scope}] ${message} ${truncate(sanitizeForLog(meta))}`);
    },
    error(message, error, meta) {
      if (meta !== undefined) {
        console.error(`[${scope}] ${message} ${truncate(sanitizeForLog(meta))}`);
      }
      console.error(`[${scope}] ${message}`, error?.stack || error?.message || error);
    },
  };
}

module.exports = {
  createLogger,
  sanitizeForLog,
  truncate,
};
