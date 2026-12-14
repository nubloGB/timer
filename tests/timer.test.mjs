// Run with:  node --test tests/timer.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import * as T from '../js/timer.js';
import * as S from '../js/storage.js';

const SEC = 1000;
const MIN = 60 * SEC;
const T0 = 1_700_000_000_000; // arbitrary fixed "now"

/**
 * Session with the given minutes per position, started (running) at T0.
 * A 4-long vector is a pre-tidy call: the tidy slot is inserted before the
 * last minute so the first steps and the leaving step keep their numbers.
 */
function session(minutes = [10, 3, 7, 5], order = T.DEFAULT_ORDER, running = true) {
  const mins = minutes.slice();
  if (mins.length + 1 === order.length) mins.splice(mins.length - 1, 0, 8);
  if (mins.length !== order.length) throw new Error(`minutes ${mins.length} != order ${order.length}`);
  const m = {};
  order.forEach((id, i) => (m[id] = mins[i]));
  return T.createSession({ order, minutes: m }, T0, { running });
}

/** Finish the active step after `sec` more seconds of running time. */
function finishAfter(s, sec, at) {
  const now = at + sec * SEC;
  return { s: T.completeStep(s, now), now };
}

// ---------------------------------------------------------------- basics ----

test('default step order and labels', () => {
  assert.deepEqual(T.DEFAULT_ORDER, ['dress', 'breakfast', 'teeth', 'tidy', 'jacket']);
  assert.equal(T.TIDY_LABEL, 'Łóżko, włosy, plecak');
  assert.equal(T.STEP_DEFS.breakfast.name, 'Śniadanie');
  assert.equal(T.STEP_DEFS.teeth.name, 'Mycie zębów');
  assert.equal(T.STEP_DEFS.teeth.short, 'Zęby');
  assert.equal(T.STEP_DEFS.dress.name, 'Ubieranie się');
  assert.equal(T.STEP_DEFS.dress.short, 'Ubieranie');
  assert.equal(T.STEP_DEFS.tidy.name, T.TIDY_LABEL);
  assert.equal(T.STEP_DEFS.tidy.short, T.TIDY_LABEL);
  assert.equal(T.STEP_DEFS.tidy.icon, 'tidy');
  assert.equal(T.STEP_DEFS.jacket.name, 'Kurtka i czapka');
  assert.equal(T.STEP_DEFS.jacket.short, 'Kurtka');
  assert.deepEqual(T.TIDY_SCENES, ['tidy_bed', 'tidy_hair', 'tidy_backpack']);
});

test('formatting helpers', () => {
  assert.equal(T.formatClock(320), '05:20');
  assert.equal(T.formatClock(0), '00:00');
  assert.equal(T.formatClock(-5), '00:00');
  assert.equal(T.formatClock(4500), '75:00');
  assert.equal(T.formatShort(420), '7:00');
  assert.equal(T.bonusAmountLabel(0), '');
  assert.equal(T.bonusAmountLabel(45), '+0:45');
  assert.equal(T.bonusAmountLabel(59), '+0:59');
  assert.equal(T.bonusAmountLabel(60), '+1 min');
  assert.equal(T.bonusAmountLabel(320), '+5 min');
  assert.equal(T.formatTime(465), '07:45');
  assert.equal(T.formatTime(-5), '23:55');
  assert.equal(T.formatTime(1445), '00:05');
  assert.equal(T.parseTime('07:45'), 465);
  assert.equal(T.parseTime('7:45'), 465);
  assert.equal(T.parseTime('24:00'), null);
  assert.equal(T.parseTime('abc'), null);
  assert.equal(T.shiftTime('07:45', 5), '07:50');
  assert.equal(T.shiftTime('23:58', 5), '00:03');
  assert.equal(T.shiftTime('00:02', -5), '23:57');
});

// ------------------------------------------------------------- wall clock ----

test('countdown is derived from timestamps, not from ticks', () => {
  const s = session([10, 3, 7, 5]);
  // One single "render" 90 s later gives the exact value - nothing to drift.
  assert.equal(T.remainingSecondsAt(s, T0 + 90 * SEC), 600 - 90);
  // Rendering many times in between changes nothing.
  for (let i = 0; i < 50; i++) T.remainingSecondsAt(s, T0 + i * 333);
  assert.equal(T.remainingSecondsAt(s, T0 + 90 * SEC), 510);
  // Display rounds UP: 00:01 until the very last millisecond.
  assert.equal(T.remainingSecondsAt(s, T0 + 600 * SEC - 1), 1);
  assert.equal(T.remainingSecondsAt(s, T0 + 600 * SEC), 0);
});

test('ready state is paused at full time and does not count', () => {
  const s = session([10, 3, 7, 5], T.DEFAULT_ORDER, false);
  assert.ok(T.isReady(s));
  assert.equal(T.remainingSecondsAt(s, T0 + 10 * MIN), 600);
  const r = T.resume(s, T0 + 10 * MIN);
  assert.ok(!T.isReady(r));
  assert.equal(T.remainingSecondsAt(r, T0 + 10 * MIN + 30 * SEC), 570);
});

test('pause / resume freeze and continue exactly', () => {
  let s = session();
  s = T.pause(s, T0 + 100 * SEC);
  assert.equal(T.remainingSecondsAt(s, T0 + 100 * SEC), 500);
  assert.equal(T.remainingSecondsAt(s, T0 + 9999 * SEC), 500, 'paused time does not move');
  s = T.resume(s, T0 + 200 * SEC);
  assert.equal(T.remainingSecondsAt(s, T0 + 260 * SEC), 440);
  // pause twice / resume twice are idempotent
  assert.equal(T.pause(T.pause(s, T0 + 260 * SEC), T0 + 300 * SEC).elapsedMs, 160 * SEC);
  assert.strictEqual(T.resume(s, T0 + 999 * SEC), s);
  assert.equal(T.togglePause(s, T0 + 300 * SEC).runningSince, null);
});

test('a step that runs out stays at 00:00 (overtime) and does not crash', () => {
  const s = session([1, 1, 1, 1]);
  assert.equal(T.remainingSecondsAt(s, T0 + 5 * MIN), 0);
  assert.ok(T.isOvertime(s, T0 + 5 * MIN));
  assert.ok(!T.isOvertime(s, T0 + 30 * SEC));
  assert.equal(T.progressFraction(s, T0 + 5 * MIN), 1);
  const next = T.completeStep(s, T0 + 5 * MIN);
  assert.equal(next.bonusIn[1], 0, 'overtime carries nothing');
  assert.equal(next.index, 1);
});

// --------------------------------------------------------------- rollover ----

test('step 1 finishing early carries the unused time to step 2 as bonus', () => {
  const s = session([10, 3, 7, 5]);
  const { s: s2, now } = finishAfter(s, 7 * 60, T0); // 3 min left
  assert.equal(s2.index, 1);
  assert.equal(s2.bonusIn[1], 180);
  assert.equal(T.totalSecondsAt(s2), 180 + 180);
  assert.equal(T.remainingSecondsAt(s2, now), 360, 'step 2 starts with 3:00 + 3:00');
  assert.ok(T.isRunning(s2), 'next step keeps running');
});

test('worked example from the spec: 10 -> 7 min used, 3+3 -> 4 min used, 2 min pool', () => {
  let s = session([10, 3, 7, 5]);
  let r = finishAfter(s, 7 * 60, T0); // step 1: 3 min left -> bonus
  s = r.s;
  r = finishAfter(s, 4 * 60, r.now); // step 2: 6 min total, used 4, 2 left
  s = r.s;
  assert.equal(s.index, 2);
  assert.equal(s.bonusIn[2], 120);
  // net: base(10+3) - elapsed(7+4) = 2 min == carried into step 3
  assert.equal(T.netSavedSeconds([600, 180], [420, 240]), 120);
  assert.equal(s.bonusIn[2], T.netSavedSeconds([600, 180], [420, 240]));
  // the 3 minutes of step 1 are NOT counted again on top
  assert.notEqual(s.bonusIn[2], 180 + 120);
});

test('no double counting before the last step; last step earns nothing', () => {
  // [10, 3, 7, 5] gains tidy (8) before the leaving step → 10, 3, 7, 8, 5
  let s = session([10, 3, 7, 5]);
  let r = finishAfter(s, 6 * 60, T0); // left 4:00
  r = finishAfter(r.s, 2 * 60, r.now); // total 3+4=7:00, used 2 -> left 5:00
  assert.equal(r.s.bonusIn[2], 300);
  r = finishAfter(r.s, 5 * 60, r.now); // total 7+5=12:00, used 5 -> left 7:00
  assert.equal(r.s.status, 'active', 'tidy starts; the reward waits for the step before last');
  assert.equal(r.s.order[r.s.index], 'tidy');
  assert.equal(r.s.bonusIn[3], 420);
  r = finishAfter(r.s, 2 * 60, r.now); // tidy is 8+7=15:00, used 2 -> left 13:00
  assert.equal(r.s.status, 'reward', 'the step before last opens the celebration');
  assert.equal(r.s.index, 4);
  assert.equal(r.s.runningSince, null);
  assert.equal(r.s.bonusIn[4], 780);
  assert.equal(r.s.savedSeconds, 780);
  assert.equal(T.netSavedSeconds([600, 180, 420, 480], [360, 120, 300, 120]), 780);
  assert.equal(T.remainingSecondsAt(r.s, r.now + 5 * MIN), 5 * 60 + 780);
  const last = T.continueFromReward(r.s, r.now + 5 * MIN);
  assert.equal(last.status, 'active');
  assert.equal(T.remainingSecondsAt(last, r.now + 5 * MIN), 5 * 60 + 780);
  const end = T.completeStep(last, r.now + 7 * MIN);
  assert.equal(end.status, 'done');
  assert.equal(T.describe(end, r.now + 7 * MIN).phase, 'final');
  assert.equal(end.savedSeconds, 780, 'saved = time saved before the last step only');
  assert.notEqual(end.savedSeconds, 780 + (5 * 60 + 780 - 120));
});

test('last step: describe() carries nothing on and has no next step', () => {
  let s = session([10, 3, 7, 5]);
  let r = finishAfter(s, 60, T0);
  r = finishAfter(r.s, 30, r.now);
  r = finishAfter(r.s, 30, r.now);
  r = finishAfter(r.s, 30, r.now);
  assert.equal(r.s.status, 'reward');
  const last = T.continueFromReward(r.s, r.now);
  const d = T.describe(last, r.now + 10 * SEC);
  assert.equal(d.isLast, true);
  assert.equal(d.carryOn, 0);
  assert.equal(d.nextStepNumber, null);
  assert.equal(d.nextDef, null);
  assert.equal(d.stepNumber, 5);
  assert.equal(d.stepCount, 5);
  assert.equal(d.def.id, 'jacket');
  assert.ok(d.bonusIn > 0, 'it still received a bonus from the previous step');
});

test('non-last steps describe the carry to the next step', () => {
  const s = session([10, 3, 7, 5]);
  const d = T.describe(s, T0 + 4 * MIN);
  assert.equal(d.isLast, false);
  assert.equal(d.carryOn, 360);
  assert.equal(d.nextStepNumber, 2);
  assert.equal(d.nextDef.id, 'breakfast');
  assert.equal(d.remaining, 360);
});

test('overtime in the middle resets the pool (overtime is never a debt)', () => {
  let s = session([10, 3, 7, 5]);
  let r = finishAfter(s, 7 * 60, T0); // bonus 3:00
  r = finishAfter(r.s, 9 * 60, r.now); // step 2: 6:00 available, used 9 -> 0 left
  assert.equal(r.s.bonusIn[2], 0);
  r = finishAfter(r.s, 4 * 60, r.now); // step 3: 7:00, used 4 -> 3:00 left, into tidy
  assert.equal(r.s.bonusIn[3], 180);
  r = finishAfter(r.s, 8 * 60, r.now); // tidy is 8:00 + 3:00, used 8:00 -> 3:00 left
  assert.equal(r.s.status, 'reward');
  assert.equal(r.s.bonusIn[4], 180);
  const last = T.continueFromReward(r.s, r.now);
  const end = T.completeStep(last, r.now + 60 * SEC);
  assert.equal(end.status, 'done');
  assert.equal(end.savedSeconds, 180);
});

test('all steps used exactly their time -> saved 0', () => {
  let s = session([10, 3, 7, 5]);
  let r = finishAfter(s, 600, T0);
  r = finishAfter(r.s, 180, r.now);
  r = finishAfter(r.s, 420, r.now);
  r = finishAfter(r.s, 480, r.now); // tidy base, nothing carried
  assert.equal(r.s.status, 'reward');
  assert.equal(r.s.savedSeconds, 0);
  const last = T.continueFromReward(r.s, r.now);
  const end = T.completeStep(last, r.now + 100 * SEC);
  assert.equal(end.status, 'done');
  assert.equal(end.savedSeconds, 0);
  assert.equal(end.bonusIn[4], 0);
});

test('pool equals the closed form (Lindley) and, without overtime, base-minus-elapsed', () => {
  // deterministic pseudo-random generator
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let trial = 0; trial < 300; trial++) {
    const minutes = [1 + Math.floor(rnd() * 20), 1 + Math.floor(rnd() * 8), 1 + Math.floor(rnd() * 15), 1 + Math.floor(rnd() * 12), 1 + Math.floor(rnd() * 10)];
    const n = minutes.length - 1;
    const base = minutes.slice(0, n).map((m) => m * 60);
    const elapsed = base.map((b) => Math.floor(rnd() * (b * 1.6))); // sometimes overtime
    let s = session(minutes);
    let now = T0;
    for (let i = 0; i < n; i++) {
      now += elapsed[i] * SEC;
      s = T.completeStep(s, now);
    }
    let pool = 0;
    for (let i = 0; i < n; i++) pool = Math.max(0, base[i] - elapsed[i] + pool);
    assert.equal(s.bonusIn[n], pool, `trial ${trial}`);
    let carry = 0;
    let anyOvertime = false;
    for (let i = 0; i < n; i++) {
      if (base[i] + carry <= elapsed[i]) anyOvertime = true;
      carry = Math.max(0, base[i] + carry - elapsed[i]);
    }
    if (!anyOvertime) assert.equal(s.bonusIn[n], T.netSavedSeconds(base, elapsed), `trial ${trial} net`);
    assert.equal(s.status, 'reward', `trial ${trial}`);
    const last = T.continueFromReward(s, now);
    const end = T.completeStep(last, now + 1 * SEC);
    assert.equal(end.status, 'done');
    assert.equal(end.savedSeconds, pool);
    assert.equal(T.describe(end, now + 1 * SEC).phase, 'final');
  }
});

test('carry uses the displayed (rounded-up) seconds', () => {
  const s = session([10, 3, 7, 5]);
  // 7 min 0.4 s elapsed -> 179.6 s left -> the display shows 03:00 -> carry 180
  const r = T.completeStep(s, T0 + 7 * MIN + 400);
  assert.equal(r.bonusIn[1], 180);
  assert.equal(T.formatClock(r.bonusIn[1]), '03:00');
});

// --------------------------------------------------------------- reorder ----

test('reordering changes which step is last (and what earns a bonus)', () => {
  const order = ['jacket', 'teeth', 'breakfast', 'dress']; // dress is now last
  let s = session([5, 3, 10, 7], order);
  assert.ok(!T.isLastIndex(s));
  assert.equal(T.describe(s, T0).def.id, 'jacket');
  assert.equal(T.describe(s, T0).isLast, false);
  assert.equal(T.describe(s, T0).nextDef.id, 'teeth');
  let r = finishAfter(s, 60, T0); // jacket: 4 min left -> bonus for teeth
  assert.equal(r.s.bonusIn[1], 240);
  r = finishAfter(r.s, 60, r.now);
  r = finishAfter(r.s, 60, r.now);
  assert.equal(r.s.status, 'reward', 'custom order still celebrates after the 3rd position');
  assert.equal(r.s.order[3], 'dress');
  assert.equal(T.describe(r.s, r.now).phase, 'reward');
  assert.equal(T.describe(r.s, r.now).lastDef.id, 'dress');
  const carried = r.s.savedSeconds;
  const step4 = T.continueFromReward(r.s, r.now);
  const d = T.describe(step4, r.now);
  assert.equal(d.def.id, 'dress');
  assert.equal(d.isLast, true);
  assert.equal(d.carryOn, 0);
  assert.equal(d.bonusIn, carried);
  // "Kurtka i czapka" no longer special: it already had a carry, and dress is the leaving step
  const end = T.completeStep(step4, r.now + 30 * SEC);
  assert.equal(end.status, 'done');
  assert.equal(T.describe(end, r.now + 30 * SEC).phase, 'final');
  assert.equal(end.savedSeconds, carried);
});

test('moveStep swaps neighbours and ignores out-of-range moves', () => {
  const d = S.defaultSettings();
  const up = T.moveStep(d, 'teeth', -1);
  assert.deepEqual(up.order, ['dress', 'teeth', 'breakfast', 'tidy', 'jacket']);
  assert.deepEqual(T.moveStep(d, 'dress', -1).order, d.order);
  assert.deepEqual(T.moveStep(d, 'jacket', 1).order, d.order);
  const down = T.moveStep(d, 'jacket', -1);
  assert.deepEqual(down.order, ['dress', 'breakfast', 'teeth', 'jacket', 'tidy']);
  assert.deepEqual(d.order, T.DEFAULT_ORDER, 'input is not mutated');
  assert.equal(up.minutes.breakfast, d.minutes.breakfast);
  // a locked prefix (done + current) cannot move, and nothing swaps into it
  assert.deepEqual(T.moveStep(d, 'breakfast', -1, 2).order, d.order);
  assert.deepEqual(T.moveStep(d, 'teeth', -1, 2).order, d.order);
  assert.deepEqual(T.moveStep(d, 'jacket', -1, 2).order, ['dress', 'breakfast', 'teeth', 'jacket', 'tidy']);
});

// -------------------------------------------------------------- navigation ----

test('station states and taps', () => {
  let s = session();
  assert.deepEqual(T.describe(s, T0).stations.map((x) => x.state), ['active', 'next', 'next', 'next', 'next']);
  assert.deepEqual(T.describe(s, T0).stations.map((x) => x.action), ['complete', 'complete', 'none', 'none', 'none']);
  // tapping the NEXT station completes the current step
  let n = T.tapStation(s, 1, T0 + 60 * SEC);
  assert.equal(n.index, 1);
  // tapping a station that is two ahead does nothing
  assert.strictEqual(T.tapStation(s, 2, T0 + 60 * SEC), s);
  // go back with an earlier station
  const at3 = T.tapStation(T.tapStation(n, 2, T0 + 120 * SEC), 3, T0 + 150 * SEC);
  assert.equal(at3.index, 3);
  const back = T.tapStation(at3, 1, T0 + 160 * SEC);
  assert.equal(back.index, 1);
  assert.deepEqual(T.describe(back, T0 + 160 * SEC).stations.map((x) => x.state), ['done', 'active', 'next', 'next', 'next']);
});

test('goBack restores the previous step and discards the carry out of it', () => {
  let s = session([10, 3, 7, 5]);
  const r = finishAfter(s, 7 * 60, T0); // carry 180 into step 2
  const t = r.now + 20 * SEC;
  const back = T.goBack(r.s, t);
  assert.equal(back.index, 0);
  assert.equal(back.bonusIn[1], 0);
  assert.equal(T.remainingSecondsAt(back, t), 180, 'step 1 resumes with the 3:00 it had left');
  assert.strictEqual(T.goBack(back, t), back, 'cannot go back before step 1');
  // finishing again gives a consistent carry
  const again = T.completeStep(back, t + 60 * SEC);
  assert.equal(again.bonusIn[1], 120);
});

test('completing the last step ends in the leaving state and is final', () => {
  let s = session([10, 3, 7, 5]);
  let now = T0;
  for (let i = 0; i < 4; i++) {
    const r = finishAfter(s, 10, now);
    s = r.s;
    now = r.now;
  }
  assert.equal(s.status, 'reward');
  s = T.continueFromReward(s, now);
  now += 10 * SEC;
  s = T.completeStep(s, now);
  assert.equal(s.status, 'done');
  assert.equal(T.describe(s, now).phase, 'final');
  assert.ok(T.describe(s, now).done);
  assert.equal(T.describe(s, now).reward, false);
  assert.deepEqual(T.describe(s, now).stations.map((x) => x.state), ['done', 'done', 'done', 'done', 'done']);
  assert.strictEqual(T.completeStep(s, now + 1000), s);
  assert.strictEqual(T.goBack(s, now + 1000), s);
  assert.equal(T.stationAction(s, 0), 'none');
  assert.equal(T.isRunning(s), false);
  // 10s used on each step before the last; the last step's leftover is not saved
  assert.equal(s.savedSeconds, 600 + 180 + 420 + 480 - 40);
});

test('reward stations jump straight to step 4 or back to steps 1-3', () => {
  let s = session([10, 3, 7, 5]);
  let now = T0;
  for (let i = 0; i < 4; i++) {
    const r = finishAfter(s, 30, now);
    s = r.s;
    now = r.now;
  }
  assert.equal(s.status, 'reward');
  const d = T.describe(s, now);
  assert.equal(d.phase, 'reward');
  assert.deepEqual(d.stations.map((x) => x.state), ['done', 'done', 'done', 'done', 'next']);
  assert.deepEqual(d.stations.map((x) => x.action), ['back', 'back', 'back', 'back', 'continue']);
  assert.equal(d.lastDef.id, 'jacket');
  assert.equal(T.rewardBudgetText(d.leavingSeconds, d.lastDef.name), `Na „Kurtka i czapka” zostało ${T.formatClock(d.leavingSeconds)}`);
  const budget = d.leavingSeconds;
  const last = T.tapStation(s, 4, now + 1000);
  assert.equal(last.status, 'active');
  assert.equal(last.index, 4);
  assert.equal(last.bonusIn[4], s.savedSeconds);
  assert.equal(T.remainingSecondsAt(last, now + 1000), budget);
  assert.equal(T.describe(last, now + 1000).def.id, 'jacket');
  const back = T.tapStation(s, 0, now + 1000);
  assert.equal(back.status, 'active');
  assert.equal(back.index, 0);
  assert.equal(back.order[0], 'dress');
  const mid = T.tapStation(s, 1, now + 1000);
  assert.equal(mid.index, 1);
  assert.equal(mid.order[1], 'breakfast');
});

test('tapping the last station from the reward starts it, and again finishes', () => {
  let s = session();
  s = T.tapStation(s, 1, T0 + 10 * SEC);
  s = T.tapStation(s, 2, T0 + 20 * SEC);
  s = T.tapStation(s, 3, T0 + 30 * SEC);
  s = T.tapStation(s, 4, T0 + 40 * SEC);
  assert.equal(s.status, 'reward');
  assert.equal(s.index, 4);
  const budget = T.remainingSecondsAt(s, T0 + 40 * SEC);
  assert.equal(T.remainingSecondsAt(s, T0 + 90 * SEC), budget, 'reward screen does not count down');
  s = T.tapStation(s, 4, T0 + 90 * SEC);
  assert.equal(s.status, 'active');
  assert.equal(T.remainingSecondsAt(s, T0 + 90 * SEC), budget);
  s = T.tapStation(s, 4, T0 + 100 * SEC);
  assert.equal(s.status, 'done');
  assert.equal(T.describe(s, T0 + 100 * SEC).phase, 'final');
});

test('progress and bonus segment of a bar', () => {
  let s = session([10, 3, 7, 5]);
  const r = finishAfter(s, 7 * 60, T0);
  assert.equal(T.bonusFraction(r.s), 0.5); // 3 of 6 minutes
  assert.equal(T.progressFraction(r.s, r.now + 90 * SEC), 90 / 360);
  assert.equal(T.bonusFraction(s), 0);
});

// -------------------------------------------------------- splits & settings ----

test('splitTotal: proportional, whole minutes, always sums to the total', () => {
  assert.deepEqual(T.splitTotal(25), { dress: 5, breakfast: 7, teeth: 2, tidy: 7, jacket: 4 });
  assert.deepEqual(T.splitTotal(30), { dress: 6, breakfast: 8, teeth: 3, tidy: 8, jacket: 5 });
  assert.deepEqual(T.splitTotal(35), { dress: 7, breakfast: 9, teeth: 4, tidy: 9, jacket: 6 });
  assert.deepEqual(T.splitTotal(40), { dress: 8, breakfast: 11, teeth: 4, tidy: 10, jacket: 7 });
  for (let total = 5; total <= 300; total++) {
    const parts = T.splitTotal(total);
    const sum = Object.values(parts).reduce((a, b) => a + b, 0);
    assert.equal(sum, total, `total ${total}`);
    for (const v of Object.values(parts)) assert.ok(v >= 1 && v <= 60, `${total}: ${v}`);
  }
  // clamping
  assert.equal(Object.values(T.splitTotal(1)).reduce((a, b) => a + b, 0), 5);
  assert.deepEqual(T.splitTotal(5), { breakfast: 1, teeth: 1, dress: 1, tidy: 1, jacket: 1 });
  assert.equal(Object.values(T.splitTotal(999)).reduce((a, b) => a + b, 0), 300);
});

test('splitTotal weights follow the step, not the position', () => {
  const a = T.splitTotal(30, ['jacket', 'dress', 'teeth', 'tidy', 'breakfast']);
  assert.deepEqual(a, T.splitTotal(30));
});

test('"Do godziny": remaining minutes and edge cases', () => {
  const at = (h, m, s = 0) => h * 3600 + m * 60 + s;
  const ok = T.targetTotal('07:45', at(7, 20));
  assert.deepEqual(ok, { status: 'ok', rawMinutes: 25, total: 25 });
  // seconds are ignored: the banner says "Teraz 07:20", so 25 min to 07:45
  assert.equal(T.targetTotal('07:45', at(7, 20, 30)).rawMinutes, 25);
  // already past
  const past = T.targetTotal('07:45', at(7, 50));
  assert.equal(past.status, 'past');
  assert.equal(past.total, 5);
  assert.ok(past.rawMinutes < 0);
  // exactly now counts as past
  assert.equal(T.targetTotal('07:45', at(7, 45)).status, 'past');
  // too short (< 5 min)
  const short = T.targetTotal('07:45', at(7, 42));
  assert.equal(short.status, 'tooShort');
  assert.equal(short.rawMinutes, 3);
  assert.equal(short.total, 5);
  assert.equal(T.targetTotal('07:45', at(7, 41, 59)).status, 'tooShort'); // 4 min on the clock face
});

test('"Do godziny": exactly 5 min is the smallest accepted value, too long is capped', () => {
  const at = (h, m) => h * 3600 + m * 60;
  assert.equal(T.targetTotal('07:45', at(7, 40)).status, 'ok');
  assert.equal(T.targetTotal('07:45', at(7, 40)).total, 5);
  assert.equal(T.targetTotal('07:45', at(7, 41)).status, 'tooShort');
  const long = T.targetTotal('23:00', at(1, 0));
  assert.equal(long.status, 'tooLong');
  assert.equal(long.total, 300);
});

test('applyTarget splits the remaining minutes automatically', () => {
  const d = S.defaultSettings();
  const t = T.applyTarget(d, '07:45', 7 * 3600 + 20 * 60);
  assert.equal(t.mode, 'target');
  assert.equal(t.totalMinutes, 25);
  assert.deepEqual(t.minutes, { dress: 5, breakfast: 7, teeth: 2, tidy: 7, jacket: 4 });
  const t2 = T.applyTarget(d, '07:30', 7 * 3600 + 20 * 60); // 10 min
  assert.equal(Object.values(t2.minutes).reduce((a, b) => a + b, 0), 10);
  assert.equal(t2.manual, false);
  // past -> minimum 5 min, one minute each
  const t3 = T.applyTarget(d, '07:00', 7 * 3600 + 20 * 60);
  assert.deepEqual(t3.minutes, { breakfast: 1, teeth: 1, dress: 1, tidy: 1, jacket: 1 });
});

test('resolveMinutes: "target" mode re-splits at start unless edited by hand', () => {
  const d = T.applyTarget(S.defaultSettings(), '07:45', 7 * 3600);
  assert.equal(d.totalMinutes, 45);
  const now = new Date(2026, 11, 11, 7, 25, 0); // 20 min left
  const r = T.resolveMinutes(d, now);
  assert.equal(Object.values(r.minutes).reduce((a, b) => a + b, 0), 20);
  assert.equal(r.info.status, 'ok');
  const manual = T.adjustStep(d, 'breakfast', 1);
  assert.equal(manual.manual, true);
  assert.deepEqual(T.resolveMinutes(manual, now).minutes, manual.minutes);
  // "total" mode never re-splits
  const tot = T.applyQuickTotal(S.defaultSettings(), 30);
  assert.deepEqual(T.resolveMinutes(tot, now).minutes, tot.minutes);
});

test('adjustStep clamps to 1..60 and keeps the total in sync', () => {
  let d = S.defaultSettings();
  d = T.adjustStep(d, 'teeth', -10);
  assert.equal(d.minutes.teeth, 1);
  d = T.adjustStep(d, 'teeth', 100);
  assert.equal(d.minutes.teeth, 60);
  assert.equal(d.totalMinutes, d.minutes.breakfast + 60 + d.minutes.dress + d.minutes.tidy + d.minutes.jacket);
  assert.equal(S.defaultSettings().minutes.teeth, 3, 'defaults not mutated');
});

test('quick totals (20/25/30/35)', () => {
  for (const q of T.QUICK_TOTALS) {
    const d = T.applyQuickTotal(S.defaultSettings(), q);
    assert.equal(d.totalMinutes, q);
    assert.equal(d.mode, 'total');
  }
});

// ----------------------------------------------------------------- storage ----

function fakeStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    _m: m,
  };
}

test('default settings', () => {
  const d = S.defaultSettings();
  assert.equal(d.mode, 'total');
  assert.equal(d.targetTime, '07:45');
  assert.equal(d.v, 3);
  assert.equal(d.totalMinutes, 30);
  assert.deepEqual(d.order, T.DEFAULT_ORDER);
  assert.deepEqual(d.minutes, { dress: 6, breakfast: 8, teeth: 3, tidy: 8, jacket: 5 });
});

test('localStorage round-trip keeps mode, target, total, order and durations', () => {
  const st = fakeStorage();
  let d = S.defaultSettings();
  d = T.applyTarget(d, '08:05', 7 * 3600 + 30 * 60);
  d = T.moveStep(d, 'jacket', -1);
  d = T.adjustStep(d, 'breakfast', 2);
  assert.ok(S.saveSettings(st, d));
  const back = S.loadSettings(st);
  assert.deepEqual(back, S.sanitizeSettings(d));
  assert.equal(back.mode, 'target');
  assert.equal(back.targetTime, '08:05');
  assert.deepEqual(back.order, ['dress', 'breakfast', 'teeth', 'jacket', 'tidy']);
  assert.equal(back.minutes.breakfast, d.minutes.breakfast);
  assert.equal(back.totalMinutes, d.totalMinutes);
  assert.equal(back.manual, true);
});

test('corrupt or missing storage falls back to defaults', () => {
  assert.deepEqual(S.loadSettings(fakeStorage()), S.defaultSettings());
  for (const bad of ['{not json', 'null', '42', '"x"', '[]', '', '{"order":"nope"}']) {
    const st = fakeStorage({ [S.STORAGE_KEY]: bad });
    assert.deepEqual(S.loadSettings(st), S.defaultSettings(), `bad = ${bad}`);
  }
  const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.deepEqual(S.loadSettings(throwing), S.defaultSettings());
  assert.equal(S.saveSettings(throwing, S.defaultSettings()), false);
  assert.deepEqual(S.loadSettings(null), S.defaultSettings());
});

test('schema validation repairs field by field', () => {
  const s = S.sanitizeSettings({
    mode: 'banana',
    targetTime: '99:99',
    order: ['jacket', 'jacket', 'teeth', 'breakfast'],
    minutes: { breakfast: 0, teeth: 61, dress: 7.5, jacket: 9 },
    manual: 'yes',
  });
  assert.equal(s.mode, 'total');
  assert.equal(s.targetTime, '07:45');
  assert.deepEqual(s.order, T.DEFAULT_ORDER);
  assert.deepEqual(s.minutes, { breakfast: 8, teeth: 3, dress: 6, tidy: 8, jacket: 9 });
  assert.equal(s.manual, false);
  // a valid order with other fields broken keeps the order
  const s2 = S.sanitizeSettings({ order: ['dress', 'jacket', 'teeth', 'breakfast'], minutes: 'x' });
  assert.deepEqual(s2.order, ['dress', 'jacket', 'teeth', 'tidy', 'breakfast']);
  assert.deepEqual(s2.minutes, S.defaultSettings().minutes);
  assert.equal(S.sanitizeSettings({ targetTime: '7:05' }).targetTime, '07:05');
});

test('a restored session uses the restored order', () => {
  const st = fakeStorage();
  let d = T.moveStep(S.defaultSettings(), 'jacket', -1);
  S.saveSettings(st, d);
  const loaded = S.loadSettings(st);
  const s = T.createSession(loaded, T0, { running: true });
  assert.deepEqual(s.order, ['dress', 'breakfast', 'teeth', 'jacket', 'tidy']);
  assert.equal(T.describe(s, T0).stations[4].def.id, 'tidy');
});

test('schema 1 default order migrates to dress → breakfast → teeth → jacket', () => {
  const legacyMinutes = { breakfast: 12, teeth: 4, dressing: 8, jacket: 6 };
  for (const order of [
    ['breakfast', 'teeth', 'dressing', 'jacket'],
    ['breakfast', 'teeth', 'dress', 'jacket'],
  ]) {
    const loaded = S.loadSettings(fakeStorage({
      [S.STORAGE_KEY]: JSON.stringify({
        v: 1,
        mode: 'target',
        targetTime: '08:10',
        manual: true,
        totalMinutes: 30,
        order,
        minutes: legacyMinutes,
      }),
    }));
    assert.deepEqual(loaded.order, ['dress', 'breakfast', 'teeth', 'tidy', 'jacket'], order.join(','));
    assert.equal(loaded.minutes.dress, 8);
    assert.equal(loaded.minutes.breakfast, 12);
    assert.equal(loaded.minutes.teeth, 4);
    assert.equal(loaded.minutes.jacket, 6);
    assert.equal(loaded.minutes.tidy, 8);
    assert.equal(loaded.mode, 'target');
    assert.equal(loaded.targetTime, '08:10');
    assert.equal(loaded.manual, true);
    assert.equal(loaded.v, 3);
    assert.equal(loaded.totalMinutes, 38);
  }
});

test('a custom schema 1 order keeps its sequence and renames dressing', () => {
  const loaded = S.sanitizeSettings({
    v: 1,
    mode: 'total',
    targetTime: '07:50',
    manual: false,
    order: ['jacket', 'dressing', 'breakfast', 'teeth'],
    minutes: { jacket: 2, dressing: 9, breakfast: 4, teeth: 2 },
  });
  assert.deepEqual(loaded.order, ['jacket', 'dress', 'breakfast', 'tidy', 'teeth']);
  assert.equal(loaded.minutes.dress, 9);
  assert.equal(loaded.minutes.jacket, 2);
  assert.equal(loaded.minutes.tidy, 8);
  assert.equal(loaded.targetTime, '07:50');
  assert.equal(loaded.v, 3);
});

test('schema 2 does not rewrite an order that matches the previous default', () => {
  const kept = S.sanitizeSettings({
    v: 2,
    mode: 'total',
    order: ['breakfast', 'teeth', 'dress', 'jacket'],
    minutes: { breakfast: 10, teeth: 3, dress: 7, jacket: 5 },
  });
  assert.deepEqual(kept.order, ['breakfast', 'teeth', 'dress', 'tidy', 'jacket']);
  assert.notDeepEqual(kept.order, T.DEFAULT_ORDER);
});

// ------------------------------------------------------------ day of week ----

test('dayName gives the full capitalized Polish weekday from the local date', () => {
  // 2026-12-07 is a Monday (local dates, so no timezone surprises)
  const expected = ['Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota', 'Niedziela'];
  for (let i = 0; i < 7; i++) {
    const d = new Date(2026, 11, 7 + i, 7, 30, 0);
    assert.equal(T.dayName(d), expected[i]);
  }
  assert.equal(T.dayName(new Date(2026, 11, 11, 8, 0, 0)), 'Piątek'); // today
  assert.equal(T.dayName(new Date(2026, 11, 13, 23, 59, 59)), 'Niedziela');
  assert.equal(T.dayName(new Date(2026, 11, 14, 0, 0, 0)), 'Poniedziałek');
  assert.equal(T.POLISH_DAYS.length, 7);
  for (const n of T.POLISH_DAYS) assert.match(n, /^\p{Lu}\p{Ll}+$/u);
});

// ------------------------------------------------ dynamic reward phrasing ----

test('savedTimeText names every step before the last one, in the current order', () => {
  assert.equal(T.savedTimeText(13 * 60 + 49), 'Zaoszczędziliście 13:49 na ubieraniu, jedzeniu, zębach i łóżku, włosach i plecaku!');
  assert.equal(T.savedTimeText(125, ['breakfast', 'jacket', 'teeth', 'dress']), 'Zaoszczędziliście 02:05 na jedzeniu, kurtce i zębach!');
  assert.equal(T.savedTimeText(60, ['jacket', 'teeth', 'dress', 'tidy', 'breakfast']), 'Zaoszczędziliście 01:00 na kurtce, zębach, ubieraniu i łóżku, włosach i plecaku!');
  assert.equal(T.savedTimeText(3729), 'Zaoszczędziliście 62:09 na ubieraniu, jedzeniu, zębach i łóżku, włosach i plecaku!');
});

test('savedTimeText keeps the old wording when nothing was saved', () => {
  assert.equal(T.savedTimeText(0), 'Wszystko gotowe na czas — super poranek!');
  assert.equal(T.savedTimeText(0, ['jacket', 'teeth', 'dress', 'breakfast']), 'Wszystko gotowe na czas — super poranek!');
  assert.equal(T.savedTimeText(-5), 'Wszystko gotowe na czas — super poranek!');
});

test('joinPolish and locative table', () => {
  assert.equal(T.joinPolish([]), '');
  assert.equal(T.joinPolish(['a']), 'a');
  assert.equal(T.joinPolish(['a', 'b']), 'a i b');
  assert.equal(T.joinPolish(['a', 'b', 'c']), 'a, b i c');
  assert.equal(T.STEP_LOCATIVE.tidy, 'łóżku, włosach i plecaku');
  assert.equal(T.STEP_LOCATIVE.breakfast, 'jedzeniu');
});

test('a real session feeds savedTimeText with its own order', () => {
  const order = ['jacket', 'breakfast', 'dress', 'teeth'];
  const m = { jacket: 5, breakfast: 10, dress: 7, teeth: 3 };
  let s = T.createSession({ order, minutes: m }, T0, { running: true });
  let now = T0;
  for (let i = 0; i < 3; i++) { now += 60 * SEC; s = T.completeStep(s, now); }
  assert.equal(s.status, 'reward');
  assert.ok(s.savedSeconds > 0);
  assert.equal(T.savedTimeText(s.savedSeconds, s.order), `Zaoszczędziliście ${T.formatClock(s.savedSeconds)} na kurtce, jedzeniu i ubieraniu!`);
  const carried = s.savedSeconds;
  s = T.continueFromReward(s, now);
  s = T.completeStep(s, now + 10 * SEC);
  assert.equal(s.status, 'done');
  assert.equal(T.describe(s, now + 10 * SEC).phase, 'final');
  assert.equal(s.savedSeconds, carried, 'finishing does not recompute or repeat the celebration pool');
  assert.equal(s.order[3], 'teeth');
});

test('tidy sub-scene index follows thirds of the planned time', () => {
  assert.equal(T.tidySubsceneIndex(0, 180000), 0);
  assert.equal(T.tidySubsceneIndex(59999, 180000), 0);
  assert.equal(T.tidySubsceneIndex(60000, 180000), 1);
  assert.equal(T.tidySubsceneIndex(119999, 180000), 1);
  assert.equal(T.tidySubsceneIndex(120000, 180000), 2);
  assert.equal(T.tidySubsceneIndex(180000, 180000), 2);
  assert.equal(T.tidySubsceneIndex(400000, 180000), 2);
  assert.equal(T.tidySubsceneIndex(0, 0), 2);
  let now = T0;
  let s = session([1, 1, 1, 3, 1]);
  for (let i = 0; i < 3; i++) {
    now += 60 * SEC;
    s = T.completeStep(s, now);
  }
  assert.equal(s.order[s.index], 'tidy');
  assert.equal(s.bonusIn[3], 0);
  assert.equal(T.totalSecondsAt(s), 180);
  assert.equal(T.tidySceneFor(s, now), 'tidy_bed');
  assert.equal(T.tidySceneFor(s, now + 60 * SEC), 'tidy_hair');
  assert.equal(T.tidySceneFor(s, now + 120 * SEC), 'tidy_backpack');
  assert.equal(T.tidySceneFor(s, now + 200 * SEC), 'tidy_backpack');
  assert.equal(T.describe(s, now + 60 * SEC).sceneId, 'tidy_hair');
});

test('completed steps record the time actually taken, including bonus time used', () => {
  let s = session([10, 3, 7, 5]);
  const r = finishAfter(s, 90, T0);
  assert.equal(r.s.history[0].elapsedMs, 90 * SEC);
  const d = T.describe(r.s, r.now);
  assert.equal(d.stations[0].state, 'done');
  assert.equal(d.stations[0].elapsedSeconds, 90);
  assert.equal(d.stations[1].elapsedSeconds, null);
  assert.equal(d.completed[0].elapsed, 90);
  assert.equal(d.completed[0].planned, 600);
  assert.equal(d.completed[0].under, true);
  // step 2's plan includes the carried bonus; using 200s counts that bonus time
  const r2 = finishAfter(r.s, 200, r.now);
  assert.equal(r2.s.history[1].elapsedMs, 200 * SEC);
  assert.ok(r2.s.bonusIn[1] > 0);
  const d2 = T.describe(r2.s, r2.now);
  assert.equal(d2.completed[1].elapsed, 200);
  assert.equal(d2.completed[1].planned, 180 + r.s.bonusIn[1]);
  assert.equal(d2.totalElapsed, 290);
});

test('reorder mid-run keeps done and current fixed, preserves carry, recomputes the reward index', () => {
  let s = session([6, 8, 3, 8, 5]);
  const r = finishAfter(s, 120, T0); // dress used 2:00 of 6:00, carry 4:00
  s = r.s;
  assert.equal(s.index, 1);
  assert.equal(s.order[1], 'breakfast');
  assert.equal(s.bonusIn[1], 240);
  assert.equal(T.lockedStepCount(s), 2);
  const elapsed = s.elapsedMs;
  const hist = s.history[0].elapsedMs;
  const next = T.applyUpcoming(s, ['dress', 'breakfast', 'jacket', 'tidy', 'teeth']);
  assert.deepEqual(next.order, ['dress', 'breakfast', 'jacket', 'tidy', 'teeth']);
  assert.equal(next.bonusIn[1], 240, 'carry into the current step is untouched');
  assert.equal(next.elapsedMs, elapsed);
  assert.equal(next.history[0].elapsedMs, hist);
  assert.equal(next.base[0], s.base[0]);
  assert.equal(next.base[1], s.base[1]);
  assert.equal(next.base[2], 5 * 60, 'jacket keeps its own duration in the new slot');
  assert.equal(next.index, 1);
  assert.equal(next.status, 'active');
  assert.strictEqual(T.applyUpcoming(s, ['breakfast', 'dress', 'teeth', 'tidy', 'jacket']), s);
  assert.strictEqual(T.applyUpcoming(s, ['dress', 'teeth', 'breakfast', 'tidy', 'jacket']), s);
  let cur = T.completeStep(next, r.now + 30 * SEC);
  assert.equal(cur.order[2], 'jacket');
  assert.equal(cur.index, 2);
  assert.equal(cur.status, 'active');
  cur = T.completeStep(cur, r.now + 40 * SEC); // jacket -> tidy
  assert.equal(cur.order[cur.index], 'tidy');
  assert.equal(cur.status, 'active');
  cur = T.completeStep(cur, r.now + 50 * SEC); // tidy is now second-to-last
  assert.equal(cur.status, 'reward');
  assert.equal(cur.order[4], 'teeth');
  assert.equal(cur.index, 4);
  assert.equal(T.describe(cur, r.now + 50 * SEC).lastDef.id, 'teeth');
});

test('schema 3 keeps a custom order that already includes tidy', () => {
  const kept = S.sanitizeSettings({
    v: 3,
    mode: 'total',
    order: ['breakfast', 'tidy', 'teeth', 'dress', 'jacket'],
    minutes: { breakfast: 4, tidy: 2, teeth: 2, dress: 2, jacket: 2 },
  });
  assert.deepEqual(kept.order, ['breakfast', 'tidy', 'teeth', 'dress', 'jacket']);
  assert.equal(kept.minutes.tidy, 2);
  assert.equal(kept.v, 3);
});

test('a 4-step save inserts tidy before the last step and keeps custom durations', () => {
  const loaded = S.sanitizeSettings({
    v: 2,
    mode: 'total',
    manual: true,
    order: ['jacket', 'breakfast', 'dress', 'teeth'],
    minutes: { jacket: 4, breakfast: 9, dress: 6, teeth: 2 },
  });
  assert.deepEqual(loaded.order, ['jacket', 'breakfast', 'dress', 'tidy', 'teeth']);
  assert.equal(loaded.minutes.jacket, 4);
  assert.equal(loaded.minutes.breakfast, 9);
  assert.equal(loaded.minutes.dress, 6);
  assert.equal(loaded.minutes.teeth, 2);
  assert.equal(loaded.minutes.tidy, 8);
  assert.equal(loaded.manual, true);
  assert.equal(loaded.totalMinutes, 29);
});

test('reward title and wall clock', () => {
  assert.equal(T.rewardTitle(1), 'Brawo! Jeden krok zrobiony!');
  assert.equal(T.rewardTitle(4), 'Brawo! Cztery kroki zrobione!');
  assert.equal(T.formatWallClock(new Date(2026, 11, 11, 7, 20, 40)), '07:20');
  assert.equal(T.formatWallClock(new Date(2026, 11, 11, 0, 5, 59)), '00:05');
  assert.equal(T.formatShort(252), '4:12');
});
