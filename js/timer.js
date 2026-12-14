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
// Steps are indexed by POSITION in the current order (0..n-1). The last
// position is the leaving step (by default "Kurtka i czapka").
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
// Finishing the step BEFORE the last (index n-2, whatever the step count) does
// not start the last step. Status becomes 'reward': the celebration shows
// savedSeconds = remaining of that step (the pool saved on every earlier
// position) and leavingSeconds = base[last] + that pool. continueFromReward()
// then starts the last step. The last step only counts down — it earns nothing.
// Finishing it sets status 'done': the final celebration (confetti, per-step
// times, total morning time). savedSeconds stays the pool from before the last
// step; leftover time on the last step is not added to that pool.

/**
 * Visible name of the combined tidy step (bed, hair, backpack).
 * Station pill, title, settings row and reward list all read this one constant.
 */
export const TIDY_LABEL = 'Łóżko, włosy, plecak';

export const STEP_DEFS = {
  breakfast: { id: 'breakfast', name: 'Śniadanie', short: 'Śniadanie', icon: 'mug', weight: 8 },
  teeth: { id: 'teeth', name: 'Mycie zębów', short: 'Zęby', icon: 'brush', weight: 3 },
  dress: { id: 'dress', name: 'Ubieranie się', short: 'Ubieranie', icon: 'shirt', weight: 6 },
  tidy: { id: 'tidy', name: TIDY_LABEL, short: TIDY_LABEL, icon: 'tidy', weight: 8 },
  jacket: { id: 'jacket', name: 'Kurtka i czapka', short: 'Kurtka', icon: 'hat', weight: 5 },
};

/** One countdown, three bear scenes. Drop-in SVG keys in art.js SCENES. */
export const TIDY_SCENES = ['tidy_bed', 'tidy_hair', 'tidy_backpack'];

export const DEFAULT_ORDER = ['dress', 'breakfast', 'teeth', 'tidy', 'jacket'];
export const MIN_STEP_MIN = 1;
export const MAX_STEP_MIN = 60;
export const MIN_TOTAL_MIN = DEFAULT_ORDER.length * MIN_STEP_MIN; // 5
export const MAX_TOTAL_MIN = DEFAULT_ORDER.length * MAX_STEP_MIN; // 300
export const QUICK_TOTALS = [25, 30, 35, 40];
export const DEFAULT_TARGET_TIME = '07:45';
export const DEFAULT_TOTAL_MIN = 30;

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
 * "na ubieraniu, jedzeniu i zębach".
 */
export const STEP_LOCATIVE = {
  breakfast: 'jedzeniu',
  teeth: 'zębach',
  dress: 'ubieraniu',
  tidy: 'łóżku, włosach i plecaku',
  jacket: 'kurtce',
};

/** Join Polish list items: "A", "A i B", "A, B i C". */
export function joinPolish(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} i ${items[items.length - 1]}`;
}

/**
 * Text of the yellow reward pill.
 * Names every step BEFORE the last one, in the current order, e.g.
 * "Zaoszczędziliście 13:49 na ubieraniu, jedzeniu, zębach i łóżku, włosach i plecaku!"
 * - or, with nothing saved, "Wszystko gotowe na czas — super poranek!".
 */
export function savedTimeText(savedSeconds, order = DEFAULT_ORDER) {
  if (!(savedSeconds > 0)) return 'Wszystko gotowe na czas — super poranek!';
  const names = order.slice(0, -1).map((id) => STEP_LOCATIVE[id]);
  return `Zaoszczędziliście ${formatClock(savedSeconds)} na ${joinPolish(names)}!`;
}

/**
 * Line under the celebration: total time now available for the last step
 * (its base duration plus every bonus second carried from the earlier steps).
 * The step name is quoted so it stays a label in any order.
 * `Na „Kurtka i czapka” zostało 12:05`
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

/** Device-local wall clock, 24h "HH:MM" (seconds ignored). */
export function formatWallClock(date) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Which tidy illustration to show. The step's planned time (base + bonus
 * already on the clock) is split into three equal parts:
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
 * @property {'active'|'reward'|'done'} status
 *   active: a step is running or paused
 *   reward: celebration after the step before last; the last step is armed but not started
 *   done:   final celebration after the last step
 * @property {{elapsedMs:number, carried:number}[]} history  completed positions
 * @property {number} savedSeconds      pool saved on the steps before the last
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
 * - Steps before the last-but-one: unused whole seconds become `bonusIn` of
 *   the next step, which starts running immediately.
 * - The step before the last: same carry, but status becomes 'reward' and the
 *   last step does NOT start until continueFromReward(). savedSeconds is that
 *   carry (time saved on every step before the last).
 * - Last step: nothing is earned. Status becomes 'done' (final celebration).
 *   savedSeconds stays the pool already stored on the way in.
 */
export function completeStep(s, now) {
  if (s.status !== 'active') return s;
  const remaining = remainingSecondsAt(s, now);
  const last = isLastIndex(s);
  const done = { elapsedMs: elapsedMsAt(s, now), carried: last ? 0 : remaining };
  const history = [...s.history, done];
  if (last) {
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
  const nextIndex = s.index + 1;
  const enteringReward = nextIndex === s.order.length - 1;
  return {
    ...s,
    bonusIn,
    history,
    index: nextIndex,
    elapsedMs: 0,
    runningSince: enteringReward ? null : now,
    status: enteringReward ? 'reward' : 'active',
    savedSeconds: enteringReward ? remaining : 0,
  };
}

/**
 * Leave the celebration and start the last step. Its carried bonus is already
 * in bonusIn; the clock starts now and does not include time spent on the
 * reward screen.
 */
export function continueFromReward(s, now) {
  if (s.status !== 'reward') return s;
  return { ...s, status: 'active', elapsedMs: 0, runningSince: now };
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
  if (!prev) return s;
  const bonusIn = s.bonusIn.slice();
  bonusIn[s.index] = 0;
  return {
    ...s,
    status: 'active',
    bonusIn,
    history,
    index: s.index - 1,
    elapsedMs: prev.elapsedMs,
    runningSince: now,
    savedSeconds: 0,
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
 * Locked positions keep their base seconds and their carried bonus. Unlocked
 * positions keep their own base (durations travel with the step id) unless
 * `minutes` gives a new whole-minute value. bonusIn stays positional: the
 * carry already armed for the current/next slot is not wiped, and future
 * slots stay 0. Elapsed, history, index, runningSince, status and savedSeconds
 * are unchanged. An illegal order returns `s` itself.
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
  return { ...s, order: order.slice(), base, bonusIn: s.bonusIn.slice() };
}

/** Whole seconds a completed step actually ran (bonus time included, pauses excluded). */
export function elapsedSecondsOf(ms) {
  return Math.max(0, Math.round(ms / 1000));
}

/**
 * Completed steps in order, with the time they took and the plan they were
 * given (base + bonus that was on the clock). `under` is a star: finished
 * strictly faster than that plan.
 */
export function completedSteps(s) {
  return s.history.map((h, i) => {
    const id = s.order[i];
    const planned = s.base[i] + s.bonusIn[i];
    const elapsed = elapsedSecondsOf(h.elapsedMs);
    return { id, def: STEP_DEFS[id], elapsed, planned, under: elapsed < planned };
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
  const reward = s.status === 'reward';
  const done = s.status === 'done';
  const i = done || reward ? n - 1 : s.index;
  const def = STEP_DEFS[s.order[i]];
  const last = isLastIndex(s, i);
  const onLastStep = s.status === 'active' && last;
  const remaining = remainingSecondsAt(s, now);
  const nextDef = last ? null : STEP_DEFS[s.order[i + 1]];
  const bonusIn = s.bonusIn[i];
  const lastId = s.order[n - 1];
  const completed = completedSteps(s);
  return {
    done,
    reward,
    phase: done ? 'final' : reward ? 'reward' : 'step',
    index: i,
    stepNumber: i + 1,
    stepCount: n,
    def,
    sceneId: done ? 'jacket' : reward ? 'reward' : (def.id === 'tidy' ? tidySceneFor(s, now) : def.id),
    isLast: onLastStep,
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
    // Only a running non-last step carries the rest on. The reward screen and
    // the last step earn nothing further.
    carryOn: last ? 0 : remaining,
    nextStepNumber: last ? null : i + 2,
    nextDef,
    savedSeconds: reward || done ? s.savedSeconds : s.bonusIn[i],
    leavingSeconds: s.base[n - 1] + s.bonusIn[n - 1],
    lastDef: STEP_DEFS[lastId],
    completed,
    totalElapsed: completed.reduce((acc, step) => acc + step.elapsed, 0),
    stations: s.order.map((id, k) => ({
      id,
      def: STEP_DEFS[id],
      state: stationState(s, k),
      action: stationAction(s, k),
      elapsedSeconds: k < s.history.length ? elapsedSecondsOf(s.history[k].elapsedMs) : null,
    })),
  };
}
