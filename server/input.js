import { LIMIT } from '../public/config.js';

// One UTF-16 code unit can take six bytes in a JSON Unicode escape.
export const MAX_BYTES = LIMIT * 6 + 100;

export function parseText(json) {
  const { text } = JSON.parse(json);
  if (typeof text !== 'string' || !text.trim()) throw new TypeError();
  if (text.length > LIMIT) throw new RangeError();
  return text.trim();
}
