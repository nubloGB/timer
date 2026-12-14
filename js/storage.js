// storage.js - settings persistence (localStorage) with schema validation.
//
// The storage object is injected (anything with getItem/setItem/removeItem), so
// this module runs unchanged under `node --test` with an in-memory fake and in
// browsers where localStorage is blocked (private mode, disabled cookies).

import {
  DEFAULT_ORDER,
  DEFAULT_TARGET_TIME,
  DEFAULT_TOTAL_MIN,
  LEGACY_TARGET_TIME,
  THURSDAY_LEAVE_TIME,
  defaultLeaveTime,
  localDateKey,
  JACKET_FIXED_MIN,
  MAX_STEP_MIN,
  MAX_TOTAL_MIN,
  MIN_STEP_MIN,
  MIN_TOTAL_MIN,
  parseTime,
  splitTotal,
  sumMinutes,
} from './timer.js';

export const STORAGE_KEY = 'poranny-stoper:settings';
/** Reward countdown, so a reload continues it from the wall clock. */
export const SESSION_KEY = 'poranny-stoper:session';
export const SCHEMA_VERSION = 4;

/**
 * Default order shipped in schema 1. `dressing` is the legacy id of `dress`
 * and is aliased before this comparison, so both spellings match.
 * Only schemas older than 2 are rewritten to the schema-2 default; a parent who
 * later chooses that order on purpose keeps it. Schema 3 then inserts `tidy`
 * in front of the last step (see LEGACY_STEP_IDS).
 */
export const PREVIOUS_DEFAULT_ORDER = ['breakfast', 'teeth', 'dress', 'jacket'];
/** The four steps stored before `tidy` existed. */
export const LEGACY_STEP_IDS = ['breakfast', 'teeth', 'dress', 'jacket'];
/** Order that schema 2 shipped as the default, before tidy was inserted. */
export const SCHEMA2_DEFAULT_ORDER = ['dress', 'breakfast', 'teeth', 'jacket'];
const ORDER_MIGRATION_VERSION = 2;
const TIDY_MIGRATION_VERSION = 3;
const JACKET_MIGRATION_VERSION = 4;

/**
 * Factory minutes shipped in schema 3 (jacket was 5). Schema 4 shortens jacket
 * to 4 only when the parent never edited durations and the save still matches
 * this set exactly.
 */
export const SCHEMA3_DEFAULT_MINUTES = { dress: 6, breakfast: 8, teeth: 3, tidy: 8, jacket: 5 };

/**
 * @typedef {Object} Settings
 * @property {number} v                      schema version
 * @property {'target'|'total'} mode         "Do godziny" | "Łączny czas"
 * @property {string} targetTime             "HH:MM" departure time
 * @property {string} targetDay              local YYYY-MM-DD the override applies to
 * @property {boolean} targetOverride        parent changed the leave time for targetDay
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
    targetDay: '',
    targetOverride: false,
    totalMinutes: sumMinutes(minutes, order),
    order,
    minutes,
    manual: false,
  };
}

const isInt = (v) => typeof v === 'number' && Number.isInteger(v);

/** Legacy step id from schema 1. */
const aliasStepId = (id) => (id === 'dressing' ? 'dress' : id);

const sameOrder = (a, b) => Array.isArray(a) && a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * A 4-step save gains `tidy` immediately before the leaving step, so a custom
 * order and the step that ends the morning both stay put.
 */
export function insertTidyBeforeLast(order) {
  if (!Array.isArray(order)) return null;
  const ids = order.map(aliasStepId);
  if (ids.includes('tidy')) return ids;
  const unique = new Set(ids);
  if (ids.length !== 4 || unique.size !== 4 || !LEGACY_STEP_IDS.every((id) => unique.has(id))) return ids;
  const next = ids.slice();
  next.splice(next.length - 1, 0, 'tidy');
  return next;
}

/**
 * Validate an arbitrary parsed value and return clean settings. Every field is
 * checked on its own and falls back to its default, so one bad field never
 * throws away the rest. Never throws.
 *
 * Schema 1 stored the step "Ubieranie się" as `dressing` and shipped the order
 * breakfast → teeth → dress → jacket. Those saves are migrated in place:
 * the id is renamed, and an untouched previous default order becomes the
 * schema-2 default (dress → breakfast → teeth → jacket).
 * Schema 2 (and anything older) then gains the `tidy` step in front of the
 * last step. Custom orders, durations, mode and target time are kept; `tidy`
 * gets its default duration when the save has none.
 * Schema 3's untouched factory minutes (jacket 5, manual false) become jacket 4.
 * A parent who edited a duration, or who picked a different total, is left alone.
 * @returns {Settings}
 */
export function sanitizeSettings(raw) {
  const def = defaultSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return def;

  const storedVersion = isInt(raw.v) ? raw.v : 0;
  let order = Array.isArray(raw.order) ? raw.order.map(aliasStepId) : null;
  if (storedVersion < ORDER_MIGRATION_VERSION && sameOrder(order, PREVIOUS_DEFAULT_ORDER)) {
    order = SCHEMA2_DEFAULT_ORDER.slice();
  }
  if (storedVersion < TIDY_MIGRATION_VERSION) order = insertTidyBeforeLast(order);
  if (
    Array.isArray(order) &&
    order.length === DEFAULT_ORDER.length &&
    DEFAULT_ORDER.every((id) => order.includes(id))
  ) order = order.slice();
  else order = def.order.slice();

  const src = raw.minutes && typeof raw.minutes === 'object' ? raw.minutes : {};
  const minutes = {};
  for (const id of DEFAULT_ORDER) {
    const v = src[id] != null ? src[id] : (id === 'dress' ? src.dressing : undefined);
    minutes[id] = isInt(v) && v >= MIN_STEP_MIN && v <= MAX_STEP_MIN ? v : def.minutes[id];
  }
  const untouchedFactory = raw.manual !== true
    && DEFAULT_ORDER.every((id) => minutes[id] === SCHEMA3_DEFAULT_MINUTES[id]);
  if (storedVersion < JACKET_MIGRATION_VERSION && untouchedFactory) {
    minutes.jacket = JACKET_FIXED_MIN;
  }

  const mode = raw.mode === 'target' || raw.mode === 'total' ? raw.mode : def.mode;
  const targetTime = typeof raw.targetTime === 'string' && parseTime(raw.targetTime) !== null
    ? String(raw.targetTime).padStart(5, '0')
    : def.targetTime;
  const targetDay = typeof raw.targetDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.targetDay) ? raw.targetDay : '';
  const total = sumMinutes(minutes, order);

  return {
    v: SCHEMA_VERSION,
    mode,
    targetTime,
    targetDay,
    targetOverride: raw.targetOverride === true,
    totalMinutes: Math.min(MAX_TOTAL_MIN, Math.max(MIN_TOTAL_MIN, total)),
    order,
    minutes,
    manual: raw.manual === true,
  };
}

const isFactoryLeaveTime = (time) => time === DEFAULT_TARGET_TIME || time === THURSDAY_LEAVE_TIME || time === LEGACY_TARGET_TIME;

/**
 * Leave time for `date`. A parent override applies only on `targetDay`;
 * any other day uses the weekday default (Thursday 07:30, otherwise 08:00).
 * An older save that stored a custom time and no day is honored for `date` once.
 * @param {Settings} settings
 * @param {Date} date
 * @returns {Settings}
 */
export function settleLeaveTime(settings, date) {
  const today = localDateKey(date);
  const weekday = defaultLeaveTime(date);
  const time = settings.targetTime;
  if (settings.targetOverride === true && settings.targetDay === today && parseTime(time) !== null) {
    return { ...settings, targetTime: time, targetDay: today, targetOverride: true };
  }
  const legacyCustom = !settings.targetDay && settings.targetOverride !== true
    && parseTime(time) !== null && !isFactoryLeaveTime(time);
  if (legacyCustom) return { ...settings, targetTime: time, targetDay: today, targetOverride: true };
  return { ...settings, targetTime: weekday, targetDay: today, targetOverride: false };
}

/** Persist the reward countdown. Returns false (never throws) if storage is blocked. */
export function saveRun(storage, run) {
  try {
    storage.setItem(SESSION_KEY, JSON.stringify(run));
    return true;
  } catch {
    return false;
  }
}

/** Restore a reward countdown, or null when there is nothing usable. */
export function loadRun(storage) {
  try {
    const text = storage.getItem(SESSION_KEY);
    if (text == null) return null;
    const raw = JSON.parse(text);
    const s = raw && raw.session;
    const reward = raw && raw.reward;
    if (!s || s.status !== 'reward' || !Array.isArray(s.order) || !Array.isArray(s.base) || !Array.isArray(s.history)) return null;
    if (!reward || typeof reward !== 'object') return null;
    if (reward.paused !== true && typeof reward.until !== 'number') return null;
    return { session: s, reward };
  } catch {
    return null;
  }
}

export function clearRun(storage) {
  try {
    storage.removeItem(SESSION_KEY);
    return true;
  } catch {
    return false;
  }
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
