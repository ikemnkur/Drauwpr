/** Converts mysql2 row values into JSON that is safe and compact for the browser. */

const MAX_TEXT_CHARS = 4000;
const MAX_BINARY_PREVIEW_BYTES = 64;

function serializeValue(value) {
  if (value === null || value === undefined) return null;
  switch (typeof value) {
    case 'string':
      return value.length > MAX_TEXT_CHARS
        ? { $type: 'text', value: value.slice(0, MAX_TEXT_CHARS), length: value.length }
        : value;
    case 'number':
      return Number.isFinite(value) ? value : String(value);
    case 'boolean':
      return value;
    case 'bigint':
      return value.toString();
    case 'object':
      break;
    default:
      return String(value);
  }
  if (Buffer.isBuffer(value)) {
    return {
      $type: 'binary',
      length: value.length,
      hex: value.subarray(0, MAX_BINARY_PREVIEW_BYTES).toString('hex'),
    };
  }
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  // JSON columns and anything else: render as JSON text so the UI never has to guess.
  let text;
  try {
    text = JSON.stringify(value, (_key, v) => {
      if (typeof v === 'bigint') return v.toString();
      if (Buffer.isBuffer(v)) return `0x${v.subarray(0, MAX_BINARY_PREVIEW_BYTES).toString('hex')}`;
      return v;
    });
  } catch {
    text = String(value);
  }
  return serializeValue(text);
}

function serializeRow(row) {
  const out = {};
  for (const [key, value] of Object.entries(row || {})) out[key] = serializeValue(value);
  return out;
}

module.exports = { serializeValue, serializeRow, MAX_TEXT_CHARS };
