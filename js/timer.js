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
// PLAY TIME ("Czas na zabawę")
// ---------------------------------------------------------------------------
// Each step counts down only its own planned duration (`base`). Unused time is
// NOT carried into the next step.
//
// Finishing a step with `remaining` whole seconds left (rounded up, the same
// number the clock shows) adds those seconds to a cumulative play-time bank.
// The bank is the sum of `earned` on the completed-step history, so going back
// removes that step's contribution and the next completion records it again.
//
// Overtime does not change the bank: a step that reaches 00:00 earns 0, and
// nothing already saved is subtracted. The bank therefore never goes below 0.
//
// Every step earns, including the leaving step. Finishing the step before the
// last opens the reward celebration. The bank counts down there on the wall
// clock (pause freezes it; at zero the last step starts). Time still on that
// clock is not carried into the last step. Finishing the last step opens the
// final celebration with the bank including that step's leftover.

/**
 * Visible name of the combined tidy step (bed, hair, backpack).
 * Station pill, title, settings row and reward list all read this one constant.
 */
export const TIDY_LABEL = 'Łóżko, włosy, plecak';

export const STEP_DEFS = {
  breakfast: { id: 'breakfast', name: 'Śniadanie', short: 'Śniadanie', icon: 'mug', weight: 8 },
  teeth: { id: 'teeth', name: 'Mycie zębów', short: 'Zęby', icon: 'brush', weight: 3 },
  dress: { id: 'dress', name: 'Ubieranie się', short: 'Ubieranie', icon: 'shirt', weight: 6 },
  tidy: { id: 'tidy', name: TIDY_LABEL, short: 'Plecak', icon: 'tidy', weight: 8 },
  jacket: { id: 'jacket', name: 'Kurtka i czapka', short: 'Kurtka', icon: 'hat', weight: 4 },
};

/** One countdown, three bear scenes. Drop-in SVG keys in art.js SCENES. */
export const TIDY_SCENES = ['tidy_bed', 'tidy_hair', 'tidy_backpack'];

export const DEFAULT_ORDER = ['dress', 'breakfast', 'teeth', 'tidy', 'jacket'];
export const MIN_STEP_MIN = 1;
export const MAX_STEP_MIN = 60;
/** Auto-split keeps the leaving step at this many minutes. */
export const JACKET_FIXED_MIN = 4;
/** Lowest / highest sum a hand-edited plan can store (1..60 per step). */
export const MIN_TOTAL_MIN = DEFAULT_ORDER.length * MIN_STEP_MIN; // 5
export const MAX_TOTAL_MIN = DEFAULT_ORDER.length * MAX_STEP_MIN; // 300
export const QUICK_TOTALS = [25, 30, 35, 40];
export const DEFAULT_TARGET_TIME = '08:00';
/** Thursday leaves earlier. Date#getDay() is 4 for Thursday. */
export const THURSDAY_LEAVE_TIME = '07:30';
/** Factory departure time from before weekday defaults. Not treated as a parent override. */
export const LEGACY_TARGET_TIME = '07:45';
/** How long "Gratuluję!" stays up when the play-time bank is empty. */
export const REWARD_HOLD_MS = 3000;

/** Default departure time for a local date: 07:30 on Thursday, 08:00 otherwise. */
export function defaultLeaveTime(date) {
  return date.getDay() === 4 ? THURSDAY_LEAVE_TIME : DEFAULT_TARGET_TIME;
}

/** Local calendar day as YYYY-MM-DD (not UTC). */
export function localDateKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}
/** 6 + 8 + 3 + 8 + 4. Jacket stays at JACKET_FIXED_MIN; the rest matches the weights. */
export const DEFAULT_TOTAL_MIN = 29;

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

/** "+04:00 na zabawę", or "" when this finish would add nothing. */
export function playEarnLabel(seconds) {
  const s = Math.max(0, Math.round(seconds));
  if (s <= 0) return '';
  return `+${formatClock(s)} na zabawę`;
}

/** Yellow badge: "Czas na zabawę: +04:00". */
export function playBankLabel(seconds) {
  return `Czas na zabawę: +${formatClock(Math.max(0, seconds))}`;
}

/** Polish day names indexed by Date#getDay() (0 = Sunday). */
export const POLISH_DAYS = ['Niedziela', 'Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota'];

/** Full capitalized Polish weekday for a Date, from its LOCAL day (getDay). */
export function dayName(date) {
  return POLISH_DAYS[date.getDay()];
}

/** Prominent line on both celebration screens. `Zarobiliście 04:00 na zabawę!` */
export function playTimeText(seconds) {
  return `Zarobiliście ${formatClock(Math.max(0, seconds))} na zabawę!`;
}

/**
 * Line under the mid-morning celebration: the last step's own planned time.
 * The step name is quoted so it stays a label in any order.
 * `Na „Kurtka i czapka” zostało 04:00`
 */
export function rewardBudgetText(totalSeconds, stepName) {
  return `Na „${stepName}” zostało ${formatClock(totalSeconds)}`;
}

const POLISH_COUNT = [null, 'Jeden', 'Dwa', 'Trzy', 'Cztery', 'Pięć', 'Sześć', 'Siedem', 'Osiem', 'Dziewięć', 'Dziesięć'];

/** "Brawo! Cztery kroki zrobione!" — count is how many steps are already done. */
export function rewardTitle(count) {
  const n = POLISH_COUNT[count] || String(count);
  if (count === 1) return `Brawo! ${n} krok zrobiony!`;
  return `Brawo! ${n} kroki zrobione!`;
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
 * Min/max minutes an automatic split can produce. Jacket, when present, is
 * fixed at JACKET_FIXED_MIN, so the range is tighter than 1..60 on every step.
 */
export function splitBounds(order = DEFAULT_ORDER) {
  if (!order.includes('jacket')) {
    return { min: order.length * MIN_STEP_MIN, max: order.length * MAX_STEP_MIN };
  }
  const others = order.length - 1;
  return { min: JACKET_FIXED_MIN + others * MIN_STEP_MIN, max: JACKET_FIXED_MIN + others * MAX_STEP_MIN };
}

/**
 * Split `total` minutes across `order` by weight (largest remainder). Every
 * part is a whole minute in 1..60 and the parts sum to the clamped total.
 */
function splitProportional(total, order) {
  const T = clamp(Math.round(total), order.length * MIN_STEP_MIN, order.length * MAX_STEP_MIN);
  const weights = order.map((id) => STEP_DEFS[id].weight);
  const W = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => (T * w) / W);
  const parts = raw.map((r) => clamp(Math.floor(r), MIN_STEP_MIN, MAX_STEP_MIN));
  let sum = parts.reduce((a, b) => a + b, 0);
  const prefer = (i, best, sign) => {
    const di = raw[i] - parts[i];
    const db = raw[best] - parts[best];
    if (sign * di > sign * db + 1e-12) return true;
    // Same remainder: the step id decides, so a reorder never moves a minute.
    if (Math.abs(di - db) <= 1e-12 && order[i] < order[best]) return true;
    return false;
  };
  while (sum < T) {
    let best = -1;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] >= MAX_STEP_MIN) continue;
      if (best < 0 || prefer(i, best, 1)) best = i;
    }
    parts[best] += 1;
    sum += 1;
  }
  while (sum > T) {
    let best = -1;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] <= MIN_STEP_MIN) continue;
      if (best < 0 || prefer(i, best, -1)) best = i;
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
 * Automatic split. Jacket stays at 4 minutes; the rest of the total is shared
 * by the other steps in proportion to their weights. Reordering never changes
 * how many minutes each step gets. Totals outside the auto-split range are
 * clamped (jacket still 4, every other step 1..60).
 *
 * @returns {Record<string, number>} minutes by step id
 */
export function splitTotal(total, order = DEFAULT_ORDER) {
  if (!order.includes('jacket')) return splitProportional(total, order);
  const others = order.filter((id) => id !== 'jacket');
  const { min, max } = splitBounds(order);
  const T = clamp(Math.round(total), min, max);
  return { ...splitProportional(T - JACKET_FIXED_MIN, others), jacket: JACKET_FIXED_MIN };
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
export function targetTotal(targetTime, nowSecOfDay, order = DEFAULT_ORDER) {
  const target = parseTime(targetTime) ?? parseTime(DEFAULT_TARGET_TIME);
  const { min, max } = splitBounds(order);
  // Whole minutes on the clock face: at 07:20:40 "Teraz 07:20" -> 25 min to 07:45
  // (seconds are ignored so the banner always agrees with the clock the child sees).
  const rawMinutes = target - Math.floor(nowSecOfDay / 60);
  if (rawMinutes <= 0) return { status: 'past', rawMinutes, total: min };
  if (rawMinutes < min) return { status: 'tooShort', rawMinutes, total: min };
  if (rawMinutes > max) return { status: 'tooLong', rawMinutes, total: max };
  return { status: 'ok', rawMinutes, total: rawMinutes };
}

/** Seconds since local midnight for a Date. */
export function secOfDay(date) {
  return date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
}

/** Device-local wall clock, 24h "HH:MM" (seconds ignored). */
export function formatWallClock(date) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Which tidy illustration to show. The step's own planned time is split
 * into three equal parts:
 *   [0, 1/3) tidy_bed, [1/3, 2/3) tidy_hair, [2/3, …] tidy_backpack.
 * Overtime stays on the last scene. `plannedMs <= 0` also stays on the last.
 */
export function tidySubsceneIndex(elapsedMs, plannedMs) {
  const last = TIDY_SCENES.length - 1;
  if (!(plannedMs > 0) || elapsedMs >= plannedMs) return last;
  if (elapsedMs <= 0) return 0;
  return Math.min(last, Math.floor((elapsedMs / plannedMs) * TIDY_SCENES.length));
}

/** Scene id for the tidy step at `now`, or null when `s` is not on tidy. */
export function tidySceneFor(s, now) {
  if (s.status !== 'active' || STEP_DEFS[s.order[s.index]]?.id !== 'tidy') return null;
  return TIDY_SCENES[tidySubsceneIndex(elapsedMsAt(s, now), totalSecondsAt(s) * 1000)];
}

/**
 * Durations (minutes by id) to use when a session starts.
 * - "Łączny czas" and manually edited durations: use the stored values.
 * - "Do godziny" (not edited by hand): re-split the time that is left NOW.
 */
export function resolveMinutes(settings, date) {
  if (settings.mode === 'target' && !settings.manual) {
    const t = targetTotal(settings.targetTime, secOfDay(date), settings.order);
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

/**
 * Move a step one position up (-1) or down (+1). Out-of-range is a no-op.
 * `locked` is how many leading steps are frozen (already done, plus the one
 * in progress). A frozen step cannot move, and nothing can swap into that prefix.
 */
export function moveStep(draft, id, dir, locked = 0) {
  const i = draft.order.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= draft.order.length) return draft;
  if (i < locked || j < locked) return draft;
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
  const t = targetTotal(targetTime, nowSec, draft.order);
  const minutes = splitTotal(t.total, draft.order);
  return { ...draft, mode: 'target', targetTime, minutes, totalMinutes: sumMinutes(minutes, draft.order), manual: false };
}

// ---------------------------------------------------------------------------
// Session state machine
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} Session
 * @property {string[]} order           step ids in the current order
 * @property {number[]} base            configured seconds per position (the only clock)
 * @property {number}   index           active position
 * @property {number}   elapsedMs       accumulated running time of the active step
 * @property {number|null} runningSince epoch ms of last resume, null if paused
 * @property {'active'|'reward'|'done'} status
 *   active: a step is running or paused
 *   reward: celebration after the step before last; the last step is armed but not started
 *   done:   final celebration after the last step
 * @property {{elapsedMs:number, earned:number}[]} history  completed positions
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
    index: 0,
    elapsedMs: 0,
    runningSince: opts.running ? now : null,
    status: 'active',
    history: [],
  };
}

export const isDone = (s) => s.status === 'done';
export const isLastIndex = (s, i = s.index) => i === s.order.length - 1;
export const isRunning = (s) => s.status === 'active' && s.runningSince !== null;
/** Paused before any time has elapsed on the very first step. */
export const isReady = (s) => s.status === 'active' && s.index === 0 && s.runningSince === null && s.elapsedMs === 0 && s.history.length === 0;

/** Planned seconds on position `i` — the step's own duration, nothing carried in. */
export const totalSecondsAt = (s, i = s.index) => s.base[i];

/** Play-time bank: sum of seconds earned by finishing steps early. Never negative. */
export function bankSeconds(s) {
  return s.history.reduce((acc, h) => acc + Math.max(0, h.earned || 0), 0);
}

/**
 * Countdown for the mid celebration. Wall-clock: `until` is the epoch ms it
 * hits zero, or null while paused. `left` is the play seconds still to show
 * when paused. An empty bank keeps `left` at 0 and uses `holdLeft` (ms) for
 * the short celebration before the last step starts on its own.
 * @typedef {{until:number|null, left:number, holdLeft:number, paused:boolean, bank:number}} RewardClock
 */

/** Open the celebration countdown at `now`. */
export function startRewardClock(session, now) {
  const bank = Math.max(0, Math.round(bankSeconds(session)));
  if (bank <= 0) return { until: now + REWARD_HOLD_MS, left: 0, holdLeft: 0, paused: false, bank: 0 };
  return { until: now + bank * 1000, left: bank, holdLeft: 0, paused: false, bank };
}

/** Play seconds still on the celebration clock (0 when the bank was empty). */
export function rewardPlayLeft(clock, now) {
  if (!clock) return 0;
  if (clock.paused || clock.until == null) return Math.max(0, Math.round(clock.left || 0));
  if ((clock.bank || 0) <= 0) return 0;
  return Math.max(0, Math.ceil((clock.until - now) / 1000));
}

/** True when a running celebration has reached its deadline. */
export function rewardExpired(clock, now) {
  if (!clock || clock.paused || clock.until == null) return false;
  return now >= clock.until;
}

export function pauseRewardClock(clock, now) {
  if (!clock || clock.paused) return clock;
  if ((clock.bank || 0) <= 0) {
    return { ...clock, paused: true, until: null, holdLeft: Math.max(0, (clock.until ?? now) - now), left: 0 };
  }
  return { ...clock, paused: true, until: null, left: rewardPlayLeft(clock, now), holdLeft: 0 };
}

export function resumeRewardClock(clock, now) {
  if (!clock || !clock.paused) return clock;
  if ((clock.bank || 0) <= 0) {
    return { ...clock, paused: false, until: now + Math.max(0, clock.holdLeft || 0), holdLeft: 0 };
  }
  return { ...clock, paused: false, until: now + Math.max(0, clock.left) * 1000 };
}

export function toggleRewardClock(clock, now) {
  return clock && clock.paused ? resumeRewardClock(clock, now) : pauseRewardClock(clock, now);
}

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
 * Finish the active step. Unused whole seconds (0 when the step ran out) are
 * added to the play-time bank via `history[].earned`. The next step, if any,
 * starts with only its own planned duration.
 * - The step before the last: status becomes 'reward'; the last step waits
 *   for continueFromReward().
 * - The last step: status becomes 'done' (final celebration). Its leftover
 *   is included in the bank.
 */
export function completeStep(s, now) {
  if (s.status !== 'active') return s;
  const remaining = remainingSecondsAt(s, now);
  const done = { elapsedMs: elapsedMsAt(s, now), earned: remaining };
  const history = [...s.history, done];
  if (isLastIndex(s)) {
    return { ...s, status: 'done', history, elapsedMs: done.elapsedMs, runningSince: null };
  }
  const nextIndex = s.index + 1;
  const enteringReward = nextIndex === s.order.length - 1;
  return {
    ...s,
    history,
    index: nextIndex,
    elapsedMs: 0,
    runningSince: enteringReward ? null : now,
    status: enteringReward ? 'reward' : 'active',
  };
}

/**
 * Leave the celebration and start the last step. The clock starts now and
 * does not include time spent on the reward screen. The step's duration is
 * its own plan — nothing was carried in.
 */
export function continueFromReward(s, now) {
  if (s.status !== 'reward') return s;
  return { ...s, status: 'active', elapsedMs: 0, runningSince: now };
}

/**
 * Go back one step. The previous step resumes with the time it had left.
 * Dropping it from history removes the play time it had earned.
 */
export function goBack(s, now) {
  if (s.status === 'done' || s.index === 0) return s;
  const history = s.history.slice();
  const prev = history.pop();
  if (!prev) return s;
  return {
    ...s,
    status: 'active',
    history,
    index: s.index - 1,
    elapsedMs: prev.elapsedMs,
    runningSince: now,
  };
}

/** Go back until `target` is the active position. Works from the reward screen too. */
export function goBackTo(s, target, now) {
  let cur = s;
  while (cur.index > target && cur.status !== 'done') cur = goBack(cur, now);
  return cur;
}

/**
 * How many leading steps cannot be reordered.
 * Ready (not started): 0. In progress: completed + the current step.
 * Reward: every finished step; the last one is armed but not started, so it
 * stays movable (it is the only upcoming step). Done: all of them.
 */
export function lockedStepCount(s) {
  if (!s) return 0;
  if (s.status === 'done') return s.order.length;
  if (s.status === 'reward') return s.history.length;
  if (isReady(s)) return 0;
  return s.index + 1;
}

/**
 * Reorder steps that have not happened yet, without touching the running clock.
 * `order` must keep the locked prefix and be a permutation of the current ids.
 * Locked positions keep their base seconds. Unlocked positions keep their own
 * base (durations travel with the step id) unless `minutes` gives a new
 * whole-minute value. Elapsed time, the play-time bank, history, index and
 * status are unchanged. An illegal order returns `s` itself.
 */
export function applyUpcoming(s, order, minutes) {
  const locked = lockedStepCount(s);
  if (!Array.isArray(order) || order.length !== s.order.length) return s;
  for (let i = 0; i < locked; i++) if (order[i] !== s.order[i]) return s;
  const seen = new Set(order);
  if (seen.size !== s.order.length || s.order.some((id) => !seen.has(id))) return s;
  const baseById = {};
  s.order.forEach((id, i) => { baseById[id] = s.base[i]; });
  const base = order.map((id, i) => {
    if (i < locked) return s.base[i];
    const v = minutes ? minutes[id] : undefined;
    if (typeof v === 'number' && Number.isInteger(v)) return Math.round(clamp(v, MIN_STEP_MIN, MAX_STEP_MIN) * 60);
    return baseById[id];
  });
  const sameOrder = order.every((id, i) => id === s.order[i]);
  const sameBase = base.every((b, i) => b === s.base[i]);
  if (sameOrder && sameBase) return s;
  return { ...s, order: order.slice(), base };
}

/** Whole seconds a completed step actually ran (pauses excluded). */
export function elapsedSecondsOf(ms) {
  return Math.max(0, Math.round(ms / 1000));
}

/**
 * Completed steps in order, with the time they took and their own planned
 * time. `under` is a star: finished on time or faster than that plan.
 * `earned` is the play time that step added to the bank (0 on overtime).
 */
export function completedSteps(s) {
  return s.history.map((h, i) => {
    const id = s.order[i];
    const planned = s.base[i];
    const elapsed = elapsedSecondsOf(h.elapsedMs);
    const earned = Math.max(0, h.earned || 0);
    return { id, def: STEP_DEFS[id], elapsed, planned, earned, under: elapsed <= planned };
  });
}

/** Visual state of station i: 'done' | 'active' | 'next'. */
export function stationState(s, i) {
  if (s.status === 'done') return 'done';
  if (s.status === 'reward') return i < s.order.length - 1 ? 'done' : 'next';
  if (i < s.index) return 'done';
  return i === s.index ? 'active' : 'next';
}

/**
 * What a tap on station i does:
 *  - reward screen: the last station continues into the last step; any earlier one goes back
 *  - the active or the next station -> 'complete' (finish the current step)
 *  - an earlier station              -> 'back'
 *  - anything further ahead          -> 'none' (can't skip steps)
 */
export function stationAction(s, i) {
  if (s.status === 'done') return 'none';
  if (s.status === 'reward') return i === s.order.length - 1 ? 'continue' : 'back';
  if (i === s.index || i === s.index + 1) return 'complete';
  if (i < s.index) return 'back';
  return 'none';
}

/** Apply a station tap and return the new state. */
export function tapStation(s, i, now) {
  const action = stationAction(s, i);
  if (action === 'complete') return completeStep(s, now);
  if (action === 'continue') return continueFromReward(s, now);
  if (action === 'back') return goBackTo(s, i, now);
  return s;
}

/**
 * Everything the view needs to know about a session, derived in one place so
 * the DOM code stays dumb. `now` is epoch ms.
 */
export function describe(s, now) {
  const n = s.order.length;
  const reward = s.status === 'reward';
  const done = s.status === 'done';
  const i = done || reward ? n - 1 : s.index;
  const def = STEP_DEFS[s.order[i]];
  const last = isLastIndex(s, i);
  const onLastStep = s.status === 'active' && last;
  const remaining = remainingSecondsAt(s, now);
  const nextDef = last ? null : STEP_DEFS[s.order[i + 1]];
  const lastId = s.order[n - 1];
  const completed = completedSteps(s);
  const playSeconds = bankSeconds(s);
  return {
    done,
    reward,
    phase: done ? 'final' : reward ? 'reward' : 'step',
    index: i,
    stepNumber: i + 1,
    stepCount: n,
    def,
    sceneId: done || reward ? 'reward' : (def.id === 'tidy' ? tidySceneFor(s, now) : def.id),
    isLast: onLastStep,
    ready: isReady(s),
    running: isRunning(s),
    overtime: isOvertime(s, now),
    remaining,
    total: totalSecondsAt(s, i),
    base: s.base[i],
    fraction: progressFraction(s, now),
    elapsedSeconds: Math.floor(elapsedMsAt(s, now) / 1000),
    /** Seconds finishing the active step right now would add to the bank. */
    earnNow: s.status === 'active' ? remaining : 0,
    nextStepNumber: last ? null : i + 2,
    nextDef,
    playSeconds,
    leavingSeconds: s.base[n - 1],
    lastDef: STEP_DEFS[lastId],
    completed,
    totalElapsed: completed.reduce((acc, step) => acc + step.elapsed, 0),
    stations: s.order.map((id, k) => {
      const elapsedSeconds = k < s.history.length ? elapsedSecondsOf(s.history[k].elapsedMs) : null;
      const planned = s.base[k];
      return {
        id,
        def: STEP_DEFS[id],
        state: stationState(s, k),
        action: stationAction(s, k),
        elapsedSeconds,
        planned,
        /** Same rule as a celebration star: on time or faster. */
        under: elapsedSeconds != null && elapsedSeconds <= planned,
      };
    }),
  };
}
