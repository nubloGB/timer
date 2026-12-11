// timer.js - pure, framework-free state/math module for the morning timer.
//
// Nothing here touches the DOM, timers, or storage. Every function receives
// the current time (`now`, epoch milliseconds, i.e. Date.now()) as an argument
// and returns a NEW state object, so it is trivially unit-testable with a fake
// clock (see tests/timer.test.mjs).
//
// ---------------------------------------------------------------------------
// WALL-CLOCK ACCURACY
// ---------------------------------------------------------------------------
// The countdown is NEVER decremented on an interval. A session stores
//   - elapsedMs      : time already accumulated while the step was running
//   - runningSince   : timestamp of the last resume, or null when paused
// and the elapsed time at any moment is `elapsedMs + (now - runningSince)`.
// The UI may re-render as often (or as rarely) as it likes - throttled
// background tabs and sleeping phones cannot cause drift.
//
// ---------------------------------------------------------------------------
// ROLLOVER / "SAVED TIME" RULE (no double counting)
// ---------------------------------------------------------------------------
// Steps are indexed by POSITION in the current order (0..n-1); the last
// position is the "last step" (by default "Kurtka i czapka").
//
// Every position i has
//   base[i]    : its configured duration in seconds (from settings)
//   bonusIn[i] : seconds carried in from position i-1 (always 0 for i = 0)
// and therefore total[i] = base[i] + bonusIn[i].
//
// When a step i < last is finished with `remaining` seconds left on the clock
//   remaining = max(0, total[i] - elapsed[i])      (whole seconds, rounded up
//                                                   exactly like the display)
// then  bonusIn[i+1] = remaining.
//
// The carried bonus is PART OF the next step's total, so the next step spends
// it first. Hence the "pool of saved seconds" is NOT the sum of per-step
// leftovers (that would count the same minutes twice: 3 min saved on step 1
// are inside step 2's 6 min, so step 2's own leftover already includes them).
// The pool after step i is simply  pool_i = remaining_i.
// Worked example: step 1 = 10 min, finished after 7 min -> 3 min carried.
// Step 2 = 3 + 3 = 6 min, finished after 4 min -> 2 min left, pool = 2 min.
// Net check: sum(base 1..2) - sum(elapsed 1..2) = 13 - 11 = 2 min. Equal.
//
// In closed form (Lindley recursion) with s_k = base[k] - elapsed[k]:
//   pool_i = max(0, max over j <= i of  sum_{k=j..i} s_k )
// which equals max(0, sum(base) - sum(elapsed)) whenever no step ran out of
// time. When a step goes overtime it stays at 00:00, carries 0 and "resets"
// the pool - overtime is never a debt on the following steps.
//
// The LAST step only counts down. It earns nothing: when it is finished the
// reward screen shows  saved = bonusIn[last] = pool after the last carrying
// step, i.e. the time saved on the steps BEFORE it.

export const STEP_DEFS = {
  breakfast: { id: 'breakfast', name: 'Śniadanie', short: 'Śniadanie', icon: 'mug', weight: 10 },
  teeth: { id: 'teeth', name: 'Mycie zębów', short: 'Zęby', icon: 'brush', weight: 3 },
  dressing: { id: 'dressing', name: 'Ubieranie się', short: 'Ubieranie', icon: 'shirt', weight: 7 },
  jacket: { id: 'jacket', name: 'Kurtka i czapka', short: 'Kurtka', icon: 'hat', weight: 5 },
};

export const DEFAULT_ORDER = ['breakfast', 'teeth', 'dressing', 'jacket'];
export const MIN_STEP_MIN = 1;
export const MAX_STEP_MIN = 60;
export const MIN_TOTAL_MIN = DEFAULT_ORDER.length * MIN_STEP_MIN; // 4
export const MAX_TOTAL_MIN = DEFAULT_ORDER.length * MAX_STEP_MIN; // 240
export const QUICK_TOTALS = [20, 25, 30, 35];
export const DEFAULT_TARGET_TIME = '07:45';
export const DEFAULT_TOTAL_MIN = 25;

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

const pad2 = (n) => String(n).padStart(2, '0');

/** 320 -> "05:20" (minutes are not capped, 4500 -> "75:00"). */
export function formatClock(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
}

/** 420 -> "7:00" (used in "z 7:00"). */
export function formatShort(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
}

/**
 * Subtitle for the main button: "+5 min bonusu", "+0:45 bonusu" (< 1 min) or
 * "" when nothing is left. Whole minutes are floored so we never overpromise.
 */
export function bonusAmountLabel(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  if (s <= 0) return '';
  if (s < 60) return `+0:${pad2(s)}`;
  return `+${Math.floor(s / 60)} min`;
}

/** Polish day names indexed by Date#getDay() (0 = Sunday). */
export const POLISH_DAYS = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];

/** Full capitalized Polish weekday for a Date, from its LOCAL day (getDay). */
export function dayName(date) {
  return POLISH_DAYS[date.getDay()];
}

/**
 * Step names in the locative case ("na ..."), used by the reward pill.
 * "na jedzeniu, zębach i ubieraniu".
 */
export const STEP_LOCATIVE = { breakfast: 'jedzeniu', teeth: 'zębach', dressing: 'ubieraniu', jacket: 'kurtce' };

/** Join Polish list items: "A", "A i B", "A, B i C". */
export function joinPolish(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} i ${items[items.length - 1]}`;
}

/**
 * Text of the yellow reward pill.
 * Names the steps BEFORE the last one, in the current order, e.g.
 * "Zaoszczędziliście 13:49 na jedzeniu, zębach i ubieraniu!" - or, with nothing
 * saved, the unchanged "Wszystko gotowe na czas — super poranek!".
 */
export function savedTimeText(savedSeconds, order = DEFAULT_ORDER) {
  if (!(savedSeconds > 0)) return 'Wszystko gotowe na czas — super poranek!';
  const names = order.slice(0, -1).map((id) => STEP_LOCATIVE[id]);
  return `Zaoszczędziliście ${formatClock(savedSeconds)} na ${joinPolish(names)}!`;
}

/** Minutes -> "HH:MM". */
export function formatTime(minutesOfDay) {
  const m = ((Math.round(minutesOfDay) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
}

/** "07:45" -> 465, or null when invalid. */
export function parseTime(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Shift an "HH:MM" time by `delta` minutes, wrapping around midnight. */
export function shiftTime(text, delta) {
  const base = parseTime(text);
  return formatTime((base ?? parseTime(DEFAULT_TARGET_TIME)) + delta);
}

// ---------------------------------------------------------------------------
// Duration split helpers (settings math)
// ---------------------------------------------------------------------------

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Split `total` minutes across the steps proportionally to their default
 * weights (largest remainder method). Every step gets 1..60 whole minutes and
 * the parts always sum to the (clamped) total. Weights follow the step id, so
 * reordering the steps never changes how much each step gets.
 *
 * @returns {Record<string, number>} minutes by step id
 */
export function splitTotal(total, order = DEFAULT_ORDER) {
  const T = clamp(Math.round(total), order.length * MIN_STEP_MIN, order.length * MAX_STEP_MIN);
  const weights = order.map((id) => STEP_DEFS[id].weight);
  const W = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => (T * w) / W);
  const parts = raw.map((r) => clamp(Math.floor(r), MIN_STEP_MIN, MAX_STEP_MIN));
  let sum = parts.reduce((a, b) => a + b, 0);
  while (sum < T) {
    let best = -1;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] >= MAX_STEP_MIN) continue;
      if (best < 0 || raw[i] - parts[i] > raw[best] - parts[best]) best = i;
    }
    parts[best] += 1;
    sum += 1;
  }
  while (sum > T) {
    let best = -1;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] <= MIN_STEP_MIN) continue;
      if (best < 0 || raw[i] - parts[i] < raw[best] - parts[best]) best = i;
    }
    parts[best] -= 1;
    sum -= 1;
  }
  const out = {};
  order.forEach((id, i) => {
    out[id] = parts[i];
  });
  return out;
}

/**
 * "Do godziny" maths: how many minutes are left until `targetTime`, and what
 * total we should actually use.
 *
 * @param {string} targetTime "HH:MM"
 * @param {number} nowSecOfDay seconds since local midnight (only whole minutes count)
 * @returns {{status:'ok'|'tooShort'|'past'|'tooLong', rawMinutes:number, total:number}}
 *   `rawMinutes` is the real distance in whole minutes (<= 0 when the target is
 *   already past today), `total` the clamped value used for the split.
 */
export function targetTotal(targetTime, nowSecOfDay) {
  const target = parseTime(targetTime) ?? parseTime(DEFAULT_TARGET_TIME);
  // Whole minutes on the clock face: at 07:20:40 "Teraz 07:20" -> 25 min to 07:45
  // (seconds are ignored so the banner always agrees with the clock the child sees).
  const rawMinutes = target - Math.floor(nowSecOfDay / 60);
  if (rawMinutes <= 0) return { status: 'past', rawMinutes, total: MIN_TOTAL_MIN };
  if (rawMinutes < MIN_TOTAL_MIN) return { status: 'tooShort', rawMinutes, total: MIN_TOTAL_MIN };
  if (rawMinutes > MAX_TOTAL_MIN) return { status: 'tooLong', rawMinutes, total: MAX_TOTAL_MIN };
  return { status: 'ok', rawMinutes, total: rawMinutes };
}

/** Seconds since local midnight for a Date. */
export function secOfDay(date) {
  return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
}

/**
 * Durations (minutes by id) to use when a session starts.
 * - "Łączny czas" and manually edited durations: use the stored values.
 * - "Do godziny" (not edited by hand): re-split the time that is left NOW.
 */
export function resolveMinutes(settings, date) {
  if (settings.mode === 'target' && !settings.manual) {
    const t = targetTotal(settings.targetTime, secOfDay(date));
    return { minutes: splitTotal(t.total, settings.order), info: t };
  }
  return { minutes: { ...settings.minutes }, info: null };
}

// -- immutable draft edits used by the settings sheet ------------------------

export const sumMinutes = (minutes, order = DEFAULT_ORDER) =>
  order.reduce((acc, id) => acc + (minutes[id] ?? 0), 0);

/** Change one step by `delta` minutes (clamped to 1..60). */
export function adjustStep(draft, id, delta) {
  const next = clamp((draft.minutes[id] ?? MIN_STEP_MIN) + delta, MIN_STEP_MIN, MAX_STEP_MIN);
  const minutes = { ...draft.minutes, [id]: next };
  return { ...draft, minutes, totalMinutes: sumMinutes(minutes, draft.order), manual: true };
}

/** Move a step one position up (-1) or down (+1). Out-of-range is a no-op. */
export function moveStep(draft, id, dir) {
  const i = draft.order.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= draft.order.length) return draft;
  const order = draft.order.slice();
  [order[i], order[j]] = [order[j], order[i]];
  return { ...draft, order };
}

/** "Łączny czas" chip: set the total and re-split proportionally. */
export function applyQuickTotal(draft, total) {
  const minutes = splitTotal(total, draft.order);
  return { ...draft, mode: 'total', minutes, totalMinutes: sumMinutes(minutes, draft.order), manual: false };
}

/** "Do godziny": set the target time and re-split what is left until then. */
export function applyTarget(draft, targetTime, nowSec) {
  const t = targetTotal(targetTime, nowSec);
  const minutes = splitTotal(t.total, draft.order);
  return { ...draft, mode: 'target', targetTime, minutes, totalMinutes: sumMinutes(minutes, draft.order), manual: false };
}

// ---------------------------------------------------------------------------
// Session state machine
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} Session
 * @property {string[]} order           step ids in the current order
 * @property {number[]} base            configured seconds per position
 * @property {number[]} bonusIn         carried-in seconds per position
 * @property {number}   index           active position
 * @property {number}   elapsedMs       accumulated running time of the active step
 * @property {number|null} runningSince epoch ms of last resume, null if paused
 * @property {'active'|'done'} status
 * @property {{elapsedMs:number, carried:number}[]} history  completed positions
 * @property {number} savedSeconds      final saved time (only meaningful when done)
 */

/**
 * Start a new session at position 0.
 * @param {{order:string[], minutes:Record<string,number>}} config
 * @param {number} now epoch ms
 * @param {{running?:boolean}} [opts] running=false -> "ready" (paused, waiting for Start)
 */
export function createSession(config, now, opts = {}) {
  const order = config.order.slice();
  const base = order.map((id) => Math.round(clamp(config.minutes[id], MIN_STEP_MIN, MAX_STEP_MIN) * 60));
  return {
    order,
    base,
    bonusIn: order.map(() => 0),
    index: 0,
    elapsedMs: 0,
    runningSince: opts.running ? now : null,
    status: 'active',
    history: [],
    savedSeconds: 0,
  };
}

export const isDone = (s) => s.status === 'done';
export const isLastIndex = (s, i = s.index) => i === s.order.length - 1;
export const isRunning = (s) => s.status === 'active' && s.runningSince !== null;
/** Paused before any time has elapsed on the very first step. */
export const isReady = (s) => s.status === 'active' && s.index === 0 && s.runningSince === null && s.elapsedMs === 0 && s.history.length === 0;

/** Total seconds available on position `i` (base + carried bonus). */
export const totalSecondsAt = (s, i = s.index) => s.base[i] + s.bonusIn[i];

/** Elapsed ms of the active step at `now`. */
export function elapsedMsAt(s, now) {
  return s.elapsedMs + (s.runningSince === null ? 0 : Math.max(0, now - s.runningSince));
}

/** Whole seconds left on the active step, rounded UP (so 00:00 means really out of time). */
export function remainingSecondsAt(s, now) {
  if (s.status === 'done') return 0;
  const leftMs = totalSecondsAt(s) * 1000 - elapsedMsAt(s, now);
  return Math.max(0, Math.ceil(leftMs / 1000));
}

/** True once the active step has used up all its time (it stays at 00:00). */
export const isOvertime = (s, now) => s.status === 'active' && remainingSecondsAt(s, now) === 0;

/** 0..1 progress of the active step. */
export function progressFraction(s, now) {
  const total = totalSecondsAt(s) * 1000;
  return total <= 0 ? 1 : clamp(elapsedMsAt(s, now) / total, 0, 1);
}

/** Share (0..1) of the active step's bar occupied by the carried-in bonus. */
export function bonusFraction(s) {
  const total = totalSecondsAt(s);
  return total <= 0 ? 0 : s.bonusIn[s.index] / total;
}

export function pause(s, now) {
  if (s.status !== 'active' || s.runningSince === null) return s;
  return { ...s, elapsedMs: elapsedMsAt(s, now), runningSince: null };
}

export function resume(s, now) {
  if (s.status !== 'active' || s.runningSince !== null) return s;
  return { ...s, runningSince: now };
}

export const togglePause = (s, now) => (isRunning(s) ? pause(s, now) : resume(s, now));

/**
 * Finish the active step.
 * - Steps before the last: the unused whole seconds become `bonusIn` of the
 *   next step (see the rollover rule at the top of this file).
 * - Last step: nothing is earned; the session becomes 'done' and
 *   `savedSeconds` = time saved on the steps before it.
 * The next step starts running immediately.
 */
export function completeStep(s, now) {
  if (s.status === 'done') return s;
  const remaining = remainingSecondsAt(s, now);
  const done = { elapsedMs: elapsedMsAt(s, now), carried: isLastIndex(s) ? 0 : remaining };
  const history = [...s.history, done];
  if (isLastIndex(s)) {
    return {
      ...s,
      status: 'done',
      history,
      elapsedMs: done.elapsedMs,
      runningSince: null,
      savedSeconds: s.bonusIn[s.index],
    };
  }
  const bonusIn = s.bonusIn.slice();
  bonusIn[s.index + 1] = remaining;
  return { ...s, bonusIn, history, index: s.index + 1, elapsedMs: 0, runningSince: now };
}

/**
 * Go back one step (the parent tapped "‹" or an earlier station). The previous
 * step is restored with the time it had left; the carry into the step we leave
 * is discarded and will be recomputed on the next completion.
 */
export function goBack(s, now) {
  if (s.status === 'done' || s.index === 0) return s;
  const history = s.history.slice();
  const prev = history.pop();
  const bonusIn = s.bonusIn.slice();
  bonusIn[s.index] = 0;
  return { ...s, bonusIn, history, index: s.index - 1, elapsedMs: prev.elapsedMs, runningSince: now };
}

/** Go back until `target` is the active position. */
export function goBackTo(s, target, now) {
  let cur = s;
  while (cur.index > target && cur.status === 'active') cur = goBack(cur, now);
  return cur;
}

/** Visual state of station i: 'done' | 'active' | 'next'. */
export function stationState(s, i) {
  if (s.status === 'done' || i < s.index) return 'done';
  return i === s.index ? 'active' : 'next';
}

/**
 * What a tap on station i does:
 *  - the active or the next station -> 'complete' (finish the current step)
 *  - an earlier station              -> 'back'
 *  - anything further ahead          -> 'none' (can't skip steps)
 */
export function stationAction(s, i) {
  if (s.status === 'done') return 'none';
  if (i === s.index || i === s.index + 1) return 'complete';
  if (i < s.index) return 'back';
  return 'none';
}

/** Apply a station tap and return the new state. */
export function tapStation(s, i, now) {
  const action = stationAction(s, i);
  if (action === 'complete') return completeStep(s, now);
  if (action === 'back') return goBackTo(s, i, now);
  return s;
}

/**
 * Reference formula for the saved time: sum(base) - sum(elapsed) over the
 * steps BEFORE the last one, clamped at 0. It equals `savedSeconds` whenever no
 * step ran out of time (used by the tests to prove there is no double counting).
 * @param {number[]} baseSeconds   base durations of the non-last steps
 * @param {number[]} elapsedSeconds actual elapsed seconds of the same steps
 */
export function netSavedSeconds(baseSeconds, elapsedSeconds) {
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  return Math.max(0, sum(baseSeconds) - sum(elapsedSeconds));
}

/**
 * Everything the view needs to know about a session, derived in one place so
 * the DOM code stays dumb. `now` is epoch ms.
 */
export function describe(s, now) {
  const n = s.order.length;
  const done = s.status === 'done';
  const i = done ? n - 1 : s.index;
  const def = STEP_DEFS[s.order[i]];
  const last = isLastIndex(s, i);
  const remaining = remainingSecondsAt(s, now);
  const nextDef = !last ? STEP_DEFS[s.order[i + 1]] : null;
  const bonusIn = s.bonusIn[i];
  return {
    done,
    index: i,
    stepNumber: i + 1,
    stepCount: n,
    def,
    isLast: last,
    ready: isReady(s),
    running: isRunning(s),
    overtime: isOvertime(s, now),
    remaining,
    total: totalSecondsAt(s, i),
    base: s.base[i],
    bonusIn,
    bonusFrom: i > 0 ? STEP_DEFS[s.order[i - 1]] : null,
    fraction: progressFraction(s, now),
    bonusFraction: bonusFraction(s),
    elapsedSeconds: Math.floor(elapsedMsAt(s, now) / 1000),
    // Only steps before the last carry the rest on - the last step earns nothing.
    carryOn: last ? 0 : remaining,
    nextStepNumber: last ? null : i + 2,
    nextDef,
    savedSeconds: done ? s.savedSeconds : s.bonusIn[i],
    stations: s.order.map((id, k) => ({ id, def: STEP_DEFS[id], state: stationState(s, k), action: stationAction(s, k) })),
  };
}
