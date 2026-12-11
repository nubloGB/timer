// storage.js - settings persistence (localStorage) with schema validation.
//
// The storage object is injected (anything with getItem/setItem/removeItem), so
// this module runs unchanged under `node --test` with an in-memory fake and in
// browsers where localStorage is blocked (private mode, disabled cookies).

import {
  DEFAULT_ORDER,
  DEFAULT_TARGET_TIME,
  DEFAULT_TOTAL_MIN,
  MAX_STEP_MIN,
  MAX_TOTAL_MIN,
  MIN_STEP_MIN,
  MIN_TOTAL_MIN,
  parseTime,
  splitTotal,
  sumMinutes,
} from './timer.js';

export const STORAGE_KEY = 'poranny-stoper:settings';
export const SCHEMA_VERSION = 1;

/**
 * @typedef {Object} Settings
 * @property {number} v                      schema version
 * @property {'target'|'total'} mode         "Do godziny" | "Łączny czas"
 * @property {string} targetTime             "HH:MM" departure time
 * @property {number} totalMinutes           sum of `minutes` (kept for convenience)
 * @property {string[]} order                step ids in order
 * @property {Record<string, number>} minutes minutes by step id (1..60)
 * @property {boolean} manual                durations were edited by hand (in "target" mode
 *                                           this stops the automatic re-split on start)
 */

/** @returns {Settings} */
export function defaultSettings() {
  const order = DEFAULT_ORDER.slice();
  const minutes = splitTotal(DEFAULT_TOTAL_MIN, order);
  return {
    v: SCHEMA_VERSION,
    mode: 'total',
    targetTime: DEFAULT_TARGET_TIME,
    totalMinutes: sumMinutes(minutes, order),
    order,
    minutes,
    manual: false,
  };
}

const isInt = (v) => typeof v === 'number' && Number.isInteger(v);

/**
 * Validate an arbitrary parsed value and return clean settings. Every field is
 * checked on its own and falls back to its default, so one bad field never
 * throws away the rest. Never throws.
 * @returns {Settings}
 */
export function sanitizeSettings(raw) {
  const def = defaultSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return def;

  const order =
    Array.isArray(raw.order) &&
    raw.order.length === DEFAULT_ORDER.length &&
    DEFAULT_ORDER.every((id) => raw.order.includes(id))
      ? raw.order.slice()
      : def.order;

  const minutes = {};
  for (const id of DEFAULT_ORDER) {
    const v = raw.minutes && typeof raw.minutes === 'object' ? raw.minutes[id] : undefined;
    minutes[id] = isInt(v) && v >= MIN_STEP_MIN && v <= MAX_STEP_MIN ? v : def.minutes[id];
  }

  const mode = raw.mode === 'target' || raw.mode === 'total' ? raw.mode : def.mode;
  const targetTime = typeof raw.targetTime === 'string' && parseTime(raw.targetTime) !== null
    ? String(raw.targetTime).padStart(5, '0')
    : def.targetTime;
  const total = sumMinutes(minutes, order);

  return {
    v: SCHEMA_VERSION,
    mode,
    targetTime,
    totalMinutes: Math.min(MAX_TOTAL_MIN, Math.max(MIN_TOTAL_MIN, total)),
    order,
    minutes,
    manual: raw.manual === true,
  };
}

/** Load settings; any problem (missing, corrupt JSON, blocked storage) -> defaults. */
export function loadSettings(storage) {
  try {
    const text = storage.getItem(STORAGE_KEY);
    if (text == null) return defaultSettings();
    return sanitizeSettings(JSON.parse(text));
  } catch {
    return defaultSettings();
  }
}

/** Save settings. Returns false (never throws) if storage is unavailable. */
export function saveSettings(storage, settings) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(sanitizeSettings(settings)));
    return true;
  } catch {
    return false;
  }
}

/** Safe accessor for window.localStorage (it can throw just by being read). */
export function getBrowserStorage() {
  try {
    const s = globalThis.localStorage;
    const probe = `${STORAGE_KEY}:probe`;
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}
