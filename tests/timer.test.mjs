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
  assert.equal(T.STEP_DEFS.tidy.short, 'Plecak');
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
  assert.equal(T.playEarnLabel(0), '');
  assert.equal(T.playEarnLabel(45), '+00:45 na zabawę');
  assert.equal(T.playEarnLabel(252), '+04:12 na zabawę');
  assert.equal(T.playBankLabel(252), 'Czas na zabawę: +04:12');
  assert.equal(T.playTimeText(13 * 60 + 49), 'Zarobiliście 13:49 na zabawę!');
  assert.equal(T.playTimeText(0), 'Zarobiliście 00:00 na zabawę!');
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
  assert.equal(next.history[0].earned, 0, 'overtime earns no play time');
  assert.equal(T.bankSeconds(next), 0);
  assert.equal(T.totalSecondsAt(next), 60, 'the next step keeps its own minute');
  assert.equal(next.index, 1);
});

// ------------------------------------------------------------- play time ----

test('finishing early adds the leftover to play time and does not lengthen the next step', () => {
  const s = session([10, 3, 7, 5]);
  const { s: s2, now } = finishAfter(s, 7 * 60, T0); // 3 min left of 10
  assert.equal(s2.index, 1);
  assert.equal(s2.history[0].earned, 180);
  assert.equal(T.bankSeconds(s2), 180);
  assert.equal(T.totalSecondsAt(s2), 180, 'step 2 is only its own 3:00');
  assert.equal(T.remainingSecondsAt(s2, now), 180);
  assert.ok(T.isRunning(s2), 'next step keeps running');
});

test('each step earns on its own; leftovers are not folded together', () => {
  let s = session([10, 3, 7, 5]); // 10, 3, 7, 8, 5
  let r = finishAfter(s, 7 * 60, T0); // earn 3:00
  r = finishAfter(r.s, 60, r.now); // step 2 is 3:00, used 1:00 -> earn 2:00
  assert.equal(T.bankSeconds(r.s), 180 + 120);
  assert.equal(T.totalSecondsAt(r.s), 7 * 60, 'step 3 did not receive the earlier leftovers');
  assert.equal(r.s.history[0].earned + r.s.history[1].earned, T.bankSeconds(r.s));
});

test('play time accumulates through every step, including the last one', () => {
  // [10, 3, 7, 5] gains tidy (8) before the leaving step → 10, 3, 7, 8, 5
  let s = session([10, 3, 7, 5]);
  let r = finishAfter(s, 6 * 60, T0); // 10:00 used 6 -> earn 4:00
  assert.equal(T.bankSeconds(r.s), 240);
  r = finishAfter(r.s, 60, r.now); // 3:00 used 1 -> earn 2:00
  assert.equal(T.totalSecondsAt(r.s), 7 * 60);
  r = finishAfter(r.s, 2 * 60, r.now); // 7:00 used 2 -> earn 5:00
  assert.equal(r.s.order[r.s.index], 'tidy');
  assert.equal(T.totalSecondsAt(r.s), 8 * 60);
  r = finishAfter(r.s, 3 * 60, r.now); // 8:00 used 3 -> earn 5:00
  assert.equal(r.s.status, 'reward');
  assert.equal(r.s.index, 4);
  assert.equal(r.s.runningSince, null);
  assert.equal(T.bankSeconds(r.s), 240 + 120 + 300 + 300);
  assert.equal(T.remainingSecondsAt(r.s, r.now + 5 * MIN), 5 * 60, 'reward does not spend the last step');
  const last = T.continueFromReward(r.s, r.now + 5 * MIN);
  assert.equal(T.remainingSecondsAt(last, r.now + 5 * MIN), 5 * 60);
  const before = T.bankSeconds(last);
  const end = T.completeStep(last, r.now + 7 * MIN); // used 2:00 of 5:00 -> earn 3:00
  assert.equal(end.status, 'done');
  assert.equal(T.describe(end, r.now + 7 * MIN).phase, 'final');
  assert.equal(T.bankSeconds(end), before + 180);
  assert.equal(T.playTimeText(T.bankSeconds(end)), `Zarobiliście ${T.formatClock(T.bankSeconds(end))} na zabawę!`);
});

test('last step: describe() has no next step and only its own plan', () => {
  let s = session([10, 3, 7, 5]);
  let r = finishAfter(s, 60, T0);
  r = finishAfter(r.s, 30, r.now);
  r = finishAfter(r.s, 30, r.now);
  r = finishAfter(r.s, 30, r.now);
  assert.equal(r.s.status, 'reward');
  const last = T.continueFromReward(r.s, r.now);
  const d = T.describe(last, r.now + 10 * SEC);
  assert.equal(d.isLast, true);
  assert.equal(d.earnNow, d.remaining);
  assert.equal(d.nextStepNumber, null);
  assert.equal(d.nextDef, null);
  assert.equal(d.stepNumber, 5);
  assert.equal(d.stepCount, 5);
  assert.equal(d.def.id, 'jacket');
  assert.equal(d.total, 5 * 60);
  assert.ok(d.playSeconds > 0);
});

test('the button earns whatever is left on the current step', () => {
  const s = session([10, 3, 7, 5]);
  const d = T.describe(s, T0 + 4 * MIN);
  assert.equal(d.isLast, false);
  assert.equal(d.earnNow, 360);
  assert.equal(d.playSeconds, 0);
  assert.equal(d.nextStepNumber, 2);
  assert.equal(d.nextDef.id, 'breakfast');
  assert.equal(d.remaining, 360);
  assert.equal(T.playEarnLabel(d.earnNow), '+06:00 na zabawę');
});

test('overtime adds nothing and does not reduce play time already earned', () => {
  let s = session([10, 3, 7, 5]);
  let r = finishAfter(s, 7 * 60, T0); // earn 3:00
  r = finishAfter(r.s, 9 * 60, r.now); // step 2 is 3:00, used 9 -> earn 0
  assert.equal(r.s.history[1].earned, 0);
  assert.equal(T.bankSeconds(r.s), 180, 'the bank stays at what step 1 earned');
  assert.equal(T.totalSecondsAt(r.s), 7 * 60, 'the next step is not shortened');
  r = finishAfter(r.s, 4 * 60, r.now); // 7:00 used 4 -> earn 3:00
  assert.equal(T.bankSeconds(r.s), 180 + 180);
});

test('steps used exactly on time earn nothing until a later leftover', () => {
  let s = session([10, 3, 7, 5]);
  let r = finishAfter(s, 600, T0);
  r = finishAfter(r.s, 180, r.now);
  r = finishAfter(r.s, 420, r.now);
  r = finishAfter(r.s, 480, r.now);
  assert.equal(r.s.status, 'reward');
  assert.equal(T.bankSeconds(r.s), 0);
  const last = T.continueFromReward(r.s, r.now);
  const end = T.completeStep(last, r.now + 100 * SEC); // 5:00 used 1:40 -> earn 3:20
  assert.equal(end.status, 'done');
  assert.equal(T.bankSeconds(end), 300 - 100);
});

test('play time is the sum of each step leftover; overtime contributes 0', () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let trial = 0; trial < 300; trial++) {
    const minutes = [1 + Math.floor(rnd() * 20), 1 + Math.floor(rnd() * 8), 1 + Math.floor(rnd() * 15), 1 + Math.floor(rnd() * 12), 1 + Math.floor(rnd() * 10)];
    const n = minutes.length - 1;
    const base = minutes.slice(0, n).map((m) => m * 60);
    const elapsed = base.map((b) => Math.floor(rnd() * (b * 1.6)));
    let s = session(minutes);
    let now = T0;
    for (let i = 0; i < n; i++) {
      now += elapsed[i] * SEC;
      s = T.completeStep(s, now);
    }
    const bank = base.reduce((acc, b, i) => acc + Math.max(0, b - elapsed[i]), 0);
    assert.equal(T.bankSeconds(s), bank, `trial ${trial}`);
    assert.equal(s.status, 'reward', `trial ${trial}`);
    const lastBase = minutes[n] * 60;
    const end = T.completeStep(T.continueFromReward(s, now), now + 1 * SEC);
    assert.equal(end.status, 'done');
    assert.equal(T.bankSeconds(end), bank + Math.max(0, lastBase - 1));
    assert.equal(T.describe(end, now + 1 * SEC).phase, 'final');
    assert.ok(T.bankSeconds(end) >= T.bankSeconds(s));
  }
});

test('the bank uses the displayed (rounded-up) seconds', () => {
  const s = session([10, 3, 7, 5]);
  // 7 min 0.4 s elapsed -> 179.6 s left -> the display shows 03:00 -> earn 180
  const r = T.completeStep(s, T0 + 7 * MIN + 400);
  assert.equal(r.history[0].earned, 180);
  assert.equal(T.formatClock(T.bankSeconds(r)), '03:00');
});

// --------------------------------------------------------------- reorder ----

test('reordering changes which step is last; every step still earns play time', () => {
  const order = ['jacket', 'teeth', 'breakfast', 'dress']; // dress is now last
  let s = session([5, 3, 10, 7], order);
  assert.ok(!T.isLastIndex(s));
  assert.equal(T.describe(s, T0).def.id, 'jacket');
  assert.equal(T.describe(s, T0).isLast, false);
  assert.equal(T.describe(s, T0).nextDef.id, 'teeth');
  let r = finishAfter(s, 60, T0); // jacket 5:00 used 1:00 -> earn 4:00
  assert.equal(T.bankSeconds(r.s), 240);
  assert.equal(T.totalSecondsAt(r.s), 3 * 60, 'teeth did not receive the leftover');
  r = finishAfter(r.s, 60, r.now);
  r = finishAfter(r.s, 60, r.now);
  assert.equal(r.s.status, 'reward', 'custom order still celebrates after the 3rd position');
  assert.equal(r.s.order[3], 'dress');
  assert.equal(T.describe(r.s, r.now).phase, 'reward');
  assert.equal(T.describe(r.s, r.now).lastDef.id, 'dress');
  const earned = T.bankSeconds(r.s);
  const step4 = T.continueFromReward(r.s, r.now);
  const d = T.describe(step4, r.now);
  assert.equal(d.def.id, 'dress');
  assert.equal(d.isLast, true);
  assert.equal(d.total, 7 * 60);
  assert.equal(d.playSeconds, earned);
  const end = T.completeStep(step4, r.now + 30 * SEC);
  assert.equal(end.status, 'done');
  assert.equal(T.describe(end, r.now + 30 * SEC).phase, 'final');
  assert.equal(T.bankSeconds(end), earned + (7 * 60 - 30));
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

test('goBack restores the previous step and removes the play time it earned', () => {
  let s = session([10, 3, 7, 5]);
  const r = finishAfter(s, 7 * 60, T0); // earned 180
  assert.equal(T.bankSeconds(r.s), 180);
  const t = r.now + 20 * SEC;
  const back = T.goBack(r.s, t);
  assert.equal(back.index, 0);
  assert.equal(T.bankSeconds(back), 0);
  assert.equal(T.remainingSecondsAt(back, t), 180, 'step 1 resumes with the 3:00 it had left');
  assert.strictEqual(T.goBack(back, t), back, 'cannot go back before step 1');
  const again = T.completeStep(back, t + 60 * SEC); // 8:00 used of 10:00
  assert.equal(T.bankSeconds(again), 120);
  assert.equal(T.totalSecondsAt(again), 3 * 60);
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
  // 10s used on each of 10, 3, 7, 8, then 10s of the 5-minute last step
  assert.equal(T.bankSeconds(s), (600 - 10) + (180 - 10) + (420 - 10) + (480 - 10) + (300 - 10));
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
  assert.equal(d.leavingSeconds, 5 * 60);
  assert.equal(T.rewardBudgetText(d.leavingSeconds, d.lastDef.name), `Na „Kurtka i czapka” zostało ${T.formatClock(d.leavingSeconds)}`);
  const budget = d.leavingSeconds;
  const bank = d.playSeconds;
  const last = T.tapStation(s, 4, now + 1000);
  assert.equal(last.status, 'active');
  assert.equal(last.index, 4);
  assert.equal(T.bankSeconds(last), bank);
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

test('progress follows the step\'s own plan', () => {
  let s = session([10, 3, 7, 5]);
  const r = finishAfter(s, 7 * 60, T0);
  assert.equal(T.totalSecondsAt(r.s), 180);
  assert.equal(T.progressFraction(r.s, r.now + 90 * SEC), 90 / 180);
  assert.equal(T.progressFraction(s, T0), 0);
});

// -------------------------------------------------------- splits & settings ----

test('splitTotal keeps jacket at 4 and shares the rest by weight', () => {
  assert.equal(T.JACKET_FIXED_MIN, 4);
  assert.deepEqual(T.splitTotal(25), { dress: 5, breakfast: 7, teeth: 2, tidy: 7, jacket: 4 });
  assert.deepEqual(T.splitTotal(29), { dress: 6, breakfast: 8, teeth: 3, tidy: 8, jacket: 4 });
  assert.deepEqual(T.splitTotal(30), { dress: 6, breakfast: 9, teeth: 3, tidy: 8, jacket: 4 });
  assert.deepEqual(T.splitTotal(35), { dress: 7, breakfast: 10, teeth: 4, tidy: 10, jacket: 4 });
  assert.deepEqual(T.splitTotal(40), { dress: 9, breakfast: 12, teeth: 4, tidy: 11, jacket: 4 });
  const { min, max } = T.splitBounds();
  assert.equal(min, 8);
  assert.equal(max, 244);
  for (let total = min; total <= max; total++) {
    const parts = T.splitTotal(total);
    const sum = Object.values(parts).reduce((a, b) => a + b, 0);
    assert.equal(sum, total, `total ${total}`);
    assert.equal(parts.jacket, 4, `jacket stays 4 at total ${total}`);
    for (const v of Object.values(parts)) assert.ok(v >= 1 && v <= 60, `${total}: ${v}`);
  }
  assert.deepEqual(T.splitTotal(1), { breakfast: 1, teeth: 1, dress: 1, tidy: 1, jacket: 4 });
  assert.deepEqual(T.splitTotal(999), T.splitTotal(max));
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
  assert.equal(past.total, 8);
  assert.ok(past.rawMinutes < 0);
  // exactly now counts as past
  assert.equal(T.targetTotal('07:45', at(7, 45)).status, 'past');
  // too short (< 8 min: jacket 4 plus 1 for each other step)
  const short = T.targetTotal('07:45', at(7, 40));
  assert.equal(short.status, 'tooShort');
  assert.equal(short.rawMinutes, 5);
  assert.equal(short.total, 8);
  assert.equal(T.targetTotal('07:45', at(7, 38)).status, 'tooShort'); // 7 min on the clock face
});

test('"Do godziny": exactly 8 min is the smallest accepted value, too long is capped', () => {
  const at = (h, m) => h * 3600 + m * 60;
  assert.equal(T.targetTotal('07:45', at(7, 37)).status, 'ok');
  assert.equal(T.targetTotal('07:45', at(7, 37)).total, 8);
  assert.equal(T.targetTotal('07:45', at(7, 38)).status, 'tooShort');
  const long = T.targetTotal('23:00', at(1, 0));
  assert.equal(long.status, 'tooLong');
  assert.equal(long.total, 244);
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
  // past -> minimum 8 min: jacket stays 4, everyone else gets 1
  const t3 = T.applyTarget(d, '07:00', 7 * 3600 + 20 * 60);
  assert.deepEqual(t3.minutes, { breakfast: 1, teeth: 1, dress: 1, tidy: 1, jacket: 4 });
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
  assert.equal(d.targetTime, '08:00');
  assert.equal(d.targetOverride, false);
  assert.equal(d.v, 4);
  assert.equal(d.totalMinutes, 29);
  assert.deepEqual(d.order, T.DEFAULT_ORDER);
  assert.deepEqual(d.minutes, { dress: 6, breakfast: 8, teeth: 3, tidy: 8, jacket: 4 });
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
  assert.equal(s.targetTime, '08:00');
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
    assert.equal(loaded.v, 4);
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
  assert.equal(loaded.v, 4);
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

test('a real session shows play time on the reward and adds the last step on the final screen', () => {
  const order = ['jacket', 'breakfast', 'dress', 'teeth'];
  const m = { jacket: 5, breakfast: 10, dress: 7, teeth: 3 };
  let s = T.createSession({ order, minutes: m }, T0, { running: true });
  let now = T0;
  for (let i = 0; i < 3; i++) { now += 60 * SEC; s = T.completeStep(s, now); }
  assert.equal(s.status, 'reward');
  const bank = T.bankSeconds(s);
  assert.ok(bank > 0);
  assert.equal(T.playTimeText(bank), `Zarobiliście ${T.formatClock(bank)} na zabawę!`);
  assert.equal(T.describe(s, now).leavingSeconds, 3 * 60);
  s = T.continueFromReward(s, now);
  s = T.completeStep(s, now + 10 * SEC);
  assert.equal(s.status, 'done');
  assert.equal(T.describe(s, now + 10 * SEC).phase, 'final');
  assert.equal(T.bankSeconds(s), bank + (3 * 60 - 10));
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
  assert.equal(T.totalSecondsAt(s), 180);
  assert.equal(T.tidySceneFor(s, now), 'tidy_bed');
  assert.equal(T.tidySceneFor(s, now + 60 * SEC), 'tidy_hair');
  assert.equal(T.tidySceneFor(s, now + 120 * SEC), 'tidy_backpack');
  assert.equal(T.tidySceneFor(s, now + 200 * SEC), 'tidy_backpack');
  assert.equal(T.describe(s, now + 60 * SEC).sceneId, 'tidy_hair');
});

test('completed steps record the time actually taken against their own plan', () => {
  let s = session([10, 3, 7, 5]);
  const r = finishAfter(s, 90, T0);
  assert.equal(r.s.history[0].elapsedMs, 90 * SEC);
  const d = T.describe(r.s, r.now);
  assert.equal(d.stations[0].state, 'done');
  assert.equal(d.stations[0].elapsedSeconds, 90);
  assert.equal(d.stations[0].planned, 600);
  assert.equal(d.stations[0].under, true);
  assert.equal(d.stations[1].elapsedSeconds, null);
  assert.equal(d.stations[1].under, false);
  assert.equal(d.completed[0].elapsed, 90);
  assert.equal(d.completed[0].planned, 600);
  assert.equal(d.completed[0].earned, 600 - 90);
  assert.equal(d.completed[0].under, true);
  const r2 = finishAfter(r.s, 200, r.now); // step 2 is 3:00, used 200s -> overtime, earn 0
  assert.equal(r2.s.history[1].elapsedMs, 200 * SEC);
  assert.equal(r2.s.history[1].earned, 0);
  const d2 = T.describe(r2.s, r2.now);
  assert.equal(d2.completed[1].elapsed, 200);
  assert.equal(d2.completed[1].planned, 180);
  assert.equal(d2.completed[1].under, false);
  assert.equal(d2.stations[1].state, 'done');
  assert.equal(d2.stations[1].elapsedSeconds, 200);
  assert.equal(d2.stations[1].under, false);
  const exact = finishAfter(session([1, 1, 1, 1, 1]), 60, T0);
  assert.equal(T.describe(exact.s, exact.now).completed[0].under, true, 'on time still earns a star');
  assert.equal(d2.playSeconds, 600 - 90);
  assert.equal(d2.totalElapsed, 290);
});

test('reorder mid-run keeps done and current fixed, preserves the bank, recomputes the reward index', () => {
  let s = session([6, 8, 3, 8, 5]);
  const r = finishAfter(s, 120, T0); // dress used 2:00 of 6:00, earn 4:00
  s = r.s;
  assert.equal(s.index, 1);
  assert.equal(s.order[1], 'breakfast');
  assert.equal(T.bankSeconds(s), 240);
  assert.equal(T.totalSecondsAt(s), 8 * 60);
  assert.equal(T.lockedStepCount(s), 2);
  const elapsed = s.elapsedMs;
  const hist = s.history[0].elapsedMs;
  const next = T.applyUpcoming(s, ['dress', 'breakfast', 'jacket', 'tidy', 'teeth']);
  assert.deepEqual(next.order, ['dress', 'breakfast', 'jacket', 'tidy', 'teeth']);
  assert.equal(T.bankSeconds(next), 240, 'play time is untouched');
  assert.equal(next.elapsedMs, elapsed);
  assert.equal(next.history[0].elapsedMs, hist);
  assert.equal(next.base[0], s.base[0]);
  assert.equal(next.base[1], s.base[1]);
  assert.equal(next.base[2], 5 * 60, 'jacket keeps its own duration in the new slot');
  assert.equal(T.totalSecondsAt(next), 8 * 60, 'the current step is not reset');
  assert.equal(next.index, 1);
  assert.equal(next.status, 'active');
  assert.strictEqual(T.applyUpcoming(s, ['breakfast', 'dress', 'teeth', 'tidy', 'jacket']), s);
  assert.strictEqual(T.applyUpcoming(s, ['dress', 'teeth', 'breakfast', 'tidy', 'jacket']), s);
  let cur = T.completeStep(next, r.now + 30 * SEC);
  assert.equal(cur.order[2], 'jacket');
  assert.equal(cur.index, 2);
  assert.equal(cur.status, 'active');
  assert.equal(T.totalSecondsAt(cur), 5 * 60);
  cur = T.completeStep(cur, r.now + 40 * SEC); // jacket -> tidy
  assert.equal(cur.order[cur.index], 'tidy');
  assert.equal(cur.status, 'active');
  cur = T.completeStep(cur, r.now + 50 * SEC); // tidy is now second-to-last
  assert.equal(cur.status, 'reward');
  assert.equal(cur.order[4], 'teeth');
  assert.equal(cur.index, 4);
  assert.equal(T.describe(cur, r.now + 50 * SEC).lastDef.id, 'teeth');
  assert.ok(T.bankSeconds(cur) >= 240);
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
  assert.equal(kept.v, 4);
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

test('untouched schema 3 factory minutes shorten jacket to 4; custom durations stay', () => {
  const factory = S.sanitizeSettings({
    v: 3,
    mode: 'total',
    manual: false,
    order: ['dress', 'breakfast', 'teeth', 'tidy', 'jacket'],
    minutes: { dress: 6, breakfast: 8, teeth: 3, tidy: 8, jacket: 5 },
  });
  assert.equal(factory.minutes.jacket, 4);
  assert.equal(factory.minutes.dress, 6);
  assert.equal(factory.minutes.breakfast, 8);
  assert.equal(factory.totalMinutes, 29);
  assert.equal(factory.v, 4);
  assert.equal(factory.manual, false);
  const custom = S.sanitizeSettings({
    v: 3,
    mode: 'total',
    manual: true,
    order: ['dress', 'breakfast', 'teeth', 'tidy', 'jacket'],
    minutes: { dress: 6, breakfast: 8, teeth: 3, tidy: 8, jacket: 5 },
  });
  assert.equal(custom.minutes.jacket, 5, 'a hand edit is kept');
  const preset = S.sanitizeSettings({
    v: 3,
    mode: 'total',
    manual: false,
    order: T.DEFAULT_ORDER,
    minutes: { dress: 5, breakfast: 7, teeth: 2, tidy: 7, jacket: 4 },
  });
  assert.deepEqual(preset.minutes, { dress: 5, breakfast: 7, teeth: 2, tidy: 7, jacket: 4 });
});

test('reward title and wall clock', () => {
  assert.equal(T.rewardTitle(1), 'Brawo! Jeden krok zrobiony!');
  assert.equal(T.rewardTitle(4), 'Brawo! Cztery kroki zrobione!');
  assert.equal(T.formatWallClock(new Date(2026, 11, 11, 7, 20, 40)), '07:20');
  assert.equal(T.formatWallClock(new Date(2026, 11, 11, 0, 5, 59)), '00:05');
  assert.equal(T.formatShort(252), '4:12');
});

test('weekday leave time is 07:30 on Thursday and 08:00 otherwise', () => {
  const thu = new Date(2026, 11, 10, 12, 0, 0);
  const fri = new Date(2026, 11, 11, 7, 20, 0);
  const mon = new Date(2026, 11, 14, 8, 0, 0);
  assert.equal(thu.getDay(), 4);
  assert.equal(fri.getDay(), 5);
  assert.equal(T.defaultLeaveTime(thu), '07:30');
  assert.equal(T.defaultLeaveTime(fri), '08:00');
  assert.equal(T.defaultLeaveTime(mon), '08:00');
  assert.equal(T.localDateKey(fri), '2026-12-11');
});

test('a leave-time override lasts for that day only', () => {
  const thu = new Date(2026, 11, 10, 12);
  const fri = new Date(2026, 11, 11, 7, 20);
  const base = S.defaultSettings();
  assert.equal(S.settleLeaveTime(base, fri).targetTime, '08:00');
  assert.equal(S.settleLeaveTime(base, fri).targetOverride, false);
  assert.equal(S.settleLeaveTime(base, thu).targetTime, '07:30');
  const legacyDefault = S.settleLeaveTime({ ...base, targetTime: '07:45' }, thu);
  assert.equal(legacyDefault.targetTime, '07:30');
  assert.equal(legacyDefault.targetOverride, false);
  const custom = S.settleLeaveTime({ ...base, targetTime: '08:10' }, fri);
  assert.equal(custom.targetTime, '08:10');
  assert.equal(custom.targetOverride, true);
  assert.equal(custom.targetDay, '2026-12-11');
  const nextDay = S.settleLeaveTime(custom, thu);
  assert.equal(nextDay.targetTime, '07:30');
  assert.equal(nextDay.targetOverride, false);
  const stillToday = S.settleLeaveTime(custom, fri);
  assert.equal(stillToday.targetTime, '08:10');
});

test('play-time countdown is wall-clock, pausable, and a zero bank holds for 3s', () => {
  let s = session([6, 8, 3, 8, 4]);
  const r = finishAfter(s, 60, T0); // 6:00 plan, 60s used, earn 300s, still on step 2
  // Jump to the reward by finishing the middle steps with nothing left and the tidy step instantly.
  let cur = r.s;
  let now = r.now;
  while (cur.status === 'active' && !T.isLastIndex(cur)) {
    now += T.totalSecondsAt(cur) * SEC;
    cur = T.completeStep(cur, now);
  }
  assert.equal(cur.status, 'reward');
  const clock = T.startRewardClock(cur, now);
  assert.equal(clock.bank, 300);
  assert.equal(T.rewardPlayLeft(clock, now), 300);
  assert.equal(T.rewardPlayLeft(clock, now + 10 * SEC), 290);
  assert.equal(T.rewardExpired(clock, now + 10 * SEC), false);
  const paused = T.pauseRewardClock(clock, now + 10 * SEC);
  assert.equal(T.rewardPlayLeft(paused, now + 80 * SEC), 290);
  assert.equal(T.rewardExpired(paused, now + 80 * SEC), false);
  const resumed = T.resumeRewardClock(paused, now + 80 * SEC);
  assert.equal(T.rewardExpired(resumed, now + 80 * SEC + 290 * SEC), true);
  assert.equal(T.rewardExpired(resumed, now + 80 * SEC + 289 * SEC), false);
  const jacket = T.continueFromReward(cur, now);
  assert.equal(jacket.status, 'active');
  assert.equal(T.totalSecondsAt(jacket), 4 * 60, 'early start does not carry play time');

  let empty = session([1, 1, 1, 1, 1]);
  let t = T0;
  while (empty.status === 'active' && !T.isLastIndex(empty)) {
    t += 120 * SEC;
    empty = T.completeStep(empty, t);
  }
  assert.equal(empty.status, 'reward');
  assert.equal(T.bankSeconds(empty), 0);
  const hold = T.startRewardClock(empty, t);
  assert.equal(T.rewardPlayLeft(hold, t), 0);
  assert.equal(T.rewardExpired(hold, t + T.REWARD_HOLD_MS - 1), false);
  assert.equal(T.rewardExpired(hold, t + T.REWARD_HOLD_MS), true);
  const held = T.pauseRewardClock(hold, t + 1000);
  assert.equal(T.rewardExpired(held, t + 10_000), false);
  const go = T.resumeRewardClock(held, t + 10_000);
  assert.equal(T.rewardExpired(go, t + 10_000 + (T.REWARD_HOLD_MS - 1000)), true);
});
