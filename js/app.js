// app.js - DOM wiring. All state/math lives in timer.js; persistence in storage.js;
// illustrations in art.js. This file only reads state and paints it.

import * as T from './timer.js';
import * as A from './art.js';
import { STORAGE_KEY, clearRun, defaultSettings, getBrowserStorage, loadRun, loadSettings, sanitizeSettings, saveRun, saveSettings, settleLeaveTime } from './storage.js';

const $ = (id) => document.getElementById(id);
const el = {
  page: $('page'), card: $('card'), stations: $('stations'), rail: document.querySelector('.rail'), railFill: $('railFill'),
  gear: $('openSettings'),
  dayNameCard: $('dayNameCard'), dayClockCard: $('dayClockCard'),
  title: $('stepTitle'), bank: $('bankPill'), bankText: $('bankText'), bankStar: $('bankStar'),
  clock: $('clock'), bar: $('bar'), barFill: $('barFill'), barSun: $('barSun'),
  back: $('btnBack'), pause: $('btnPause'), go: $('btnGo'),
  prepTime: $('prepTime'), rewardPlay: $('rewardPlay'), rewardPause: $('btnRewardPause'),
  again: $('btnAgain'), cont: $('btnContinue'), byeAgain: $('btnByeAgain'),
  finalTiles: $('finalTiles'),
  overlay: $('overlay'), scrim: $('scrim'), sheet: $('sheet'), close: $('btnClose'),
  tabTarget: $('tabTarget'), tabTotal: $('tabTotal'), targetBlock: $('targetBlock'),
  targetTime: $('targetTime'), targetMinus: $('targetMinus'), targetPlus: $('targetPlus'),
  calc: $('calc'), quick: $('quick'), stepList: $('stepList'), sumLabel: $('sumLabel'), apply: $('btnApply'),
  lockNote: $('lockNote'),
};

const storage = getBrowserStorage();
let settings = bootSettings();

/** Load settings and, when an older save is migrated, write the new schema back. */
function bootSettings() {
  let raw = null;
  if (storage) {
    try { raw = storage.getItem(STORAGE_KEY); } catch { raw = null; }
  }
  const loaded = !storage || raw == null ? defaultSettings() : loadSettings(storage);
  const next = settleLeaveTime(loaded, new Date());
  if (storage && raw != null && raw !== JSON.stringify(sanitizeSettings(next))) saveSettings(storage, next);
  return next;
}
let session = null;
let rewardClock = null;
let persistKey = '';
let lastCompleteAt = 0;
const COMPLETE_GUARD_MS = 400; // ignore accidental double taps from small fingers

// ---------------------------------------------------------------- static UI --

el.gear.innerHTML = A.icon('gear', 24, 2.2);
el.back.innerHTML = A.icon('back', 26, 2.8);
el.close.innerHTML = A.icon('close', 24);
el.targetMinus.innerHTML = `${A.icon('minus', 18)}5`;
el.targetPlus.innerHTML = `${A.icon('plus', 18)}5`;
el.apply.innerHTML = `${A.icon('check', 24, 3.4)}Zastosuj i start`;
el.again.innerHTML = A.icon('again', 22, 2.6);
el.byeAgain.innerHTML = `${A.icon('again', 20, 2.6)}Od nowa`;
el.barSun.innerHTML = A.sunMarker(44);
el.bankStar.innerHTML = A.icon('star', 16);
el.prepIcon = $('prepIcon');
el.playIcon = $('playIcon');
el.prepIcon.innerHTML = A.bearIcon('tidy', 'gotowe');
el.playIcon.innerHTML = A.bearIcon('play', 'zabawa');

// Scenes: one stacked layer per illustration + the reward, cross-faded via .on.
// `tidy` is one step but three scenes (tidy_bed / tidy_hair / tidy_backpack).
const BEAR_SCENES = ['breakfast', 'teeth', 'dress', 'jacket', ...T.TIDY_SCENES];
const sceneEls = {};
for (const id of BEAR_SCENES) sceneEls[id] = addScene(id, A.SCENES[id]);
sceneEls.reward = addScene('reward', A.REWARD_SCENE);

function addScene(id, svg) {
  const div = document.createElement('div');
  div.className = 'scene';
  div.dataset.scene = id;
  div.innerHTML = svg;
  const s = div.firstElementChild;
  s.setAttribute('preserveAspectRatio', id === 'reward' ? 'xMidYMid meet' : 'xMidYMid slice');
  el.card.appendChild(div);
  return div;
}

/** Re-crop each scene's viewBox so the bear stays visible for any card shape. */
function fitScenes() {
  const r = el.card.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const aspect = r.width / r.height;
  const { w, h: H, windowH } = A.SCENE_FULL;
  for (const id of BEAR_SCENES) {
    const y1 = Math.min(H, A.SCENE_WINDOW_Y[id] + windowH);
    const h = aspect >= w / windowH ? windowH : Math.min(H, w / aspect);
    const y0 = Math.max(0, y1 - h);
    sceneEls[id].firstElementChild.setAttribute('viewBox', `0 ${y0.toFixed(1)} ${w} ${(y1 - y0).toFixed(1)}`);
  }
}
new ResizeObserver(fitScenes).observe(el.card);

// ------------------------------------------------------------------- audio --
// Gentle chime via Web Audio. Created lazily on a user gesture; any failure
// (no AudioContext, autoplay policy) is swallowed - sound is never required.

let audioCtx = null;
function chime(freqs) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx = audioCtx || new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    const t0 = audioCtx.currentTime;
    freqs.forEach((f, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const t = t0 + i * 0.12;
      osc.type = 'sine';
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.07, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + 0.45);
    });
  } catch { /* sound is optional */ }
}
const STEP_CHIME = [523.25, 659.25];
const REWARD_CHIME = [523.25, 659.25, 783.99, 1046.5];

// ---------------------------------------------------------------- wake lock --
let wakeLock = null;
async function syncWakeLock() {
  try {
    const want = session && T.isRunning(session) && !document.hidden;
    if (want && !wakeLock && navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!want && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { wakeLock = null; }
}

// ------------------------------------------------------------------ session --

function newSession(running) {
  const { minutes } = T.resolveMinutes(settings, new Date());
  session = T.createSession({ order: settings.order, minutes }, Date.now(), { running });
  rewardClock = null;
  lastCompleteAt = 0;
  readyMinuteKey = minuteKey();
  if (storage) clearRun(storage);
  persistKey = '';
}

function persistRun() {
  if (!storage) return;
  const payload = session && session.status === 'reward' && rewardClock
    ? JSON.stringify({ session, reward: rewardClock }) : '';
  if (payload === persistKey) return;
  persistKey = payload;
  if (payload) saveRun(storage, { session, reward: rewardClock });
  else clearRun(storage);
}

function bootSession() {
  const saved = storage ? loadRun(storage) : null;
  if (saved) {
    session = saved.session;
    rewardClock = saved.reward;
    persistKey = JSON.stringify({ session, reward: rewardClock });
    const now = Date.now();
    if (T.rewardExpired(rewardClock, now)) {
      session = T.continueFromReward(session, rewardClock.until ?? now);
      rewardClock = null;
    }
    lastCompleteAt = 0;
    readyMinuteKey = minuteKey();
    return;
  }
  newSession(false);
}
let readyMinuteKey = '';
const minuteKey = () => { const d = new Date(); return `${d.getHours()}:${d.getMinutes()}`; };

function complete() {
  const now = Date.now();
  if (now - lastCompleteAt < COMPLETE_GUARD_MS) return;
  lastCompleteAt = now;
  const before = session;
  session = T.completeStep(session, now);
  if (session !== before) chime(session.status === 'active' ? STEP_CHIME : REWARD_CHIME);
  render();
}

function startLastStep() {
  if (!session || session.status !== 'reward') return;
  session = T.continueFromReward(session, Date.now());
  rewardClock = null;
  chime(STEP_CHIME);
  render();
  requestAnimationFrame(() => el.go.focus({ preventScroll: true }));
}

function toggleRewardPause() {
  if (!rewardClock || session.status !== 'reward') return;
  rewardClock = T.toggleRewardClock(rewardClock, Date.now());
  chime([392]);
  render();
}

function restart() {
  settings = settleLeaveTime(settings, new Date());
  if (storage) saveSettings(storage, settings);
  newSession(false);
  render();
  el.pause.focus({ preventScroll: true });
}

function goBack() {
  session = T.goBack(session, Date.now());
  render();
}

function togglePause() {
  const now = Date.now();
  if (T.isReady(session) && settings.mode === 'target' && !settings.manual) newSession(true);
  else session = T.togglePause(session, now);
  chime([392]);
  render();
}

function onStation(i) {
  const now = Date.now();
  const action = T.stationAction(session, i);
  if (action === 'complete') return complete();
  if (action === 'continue') return startLastStep();
  if (action === 'back') {
    session = T.tapStation(session, i, now);
    render();
  }
}

// ---------------------------------------------------------------- rendering --

const cache = {};
/** Set innerHTML/attributes only when the key changed (keeps animations, focus and clicks intact). */
function once(name, key, fn) {
  if (cache[name] === key) return;
  cache[name] = key;
  fn();
}
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

let stationEls = [];
function buildStations(order) {
  el.stations.innerHTML = '';
  stationEls = order.map((id, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'st next';
    b.dataset.index = String(i);
    el.stations.appendChild(b);
    return b;
  });
}

/** "4 minuty 30 sekund" / "6 minut" / "0 sekund". */
function spokenLong(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  const word = (n, one, few, many) => {
    const abs = Math.abs(n);
    const mod10 = abs % 10;
    const mod100 = abs % 100;
    if (abs === 1) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
  };
  const minutes = `${m} ${word(m, 'minuta', 'minuty', 'minut')}`;
  const seconds = `${sec} ${word(sec, 'sekunda', 'sekundy', 'sekund')}`;
  if (m === 0) return seconds;
  if (sec === 0) return minutes;
  return `${minutes} ${seconds}`;
}

/** "4 min 12 s", including a zero seconds field, for tile aria-labels. */
function spokenShort(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

function renderStations(d) {
  once('order', session.order.join(), () => { buildStations(session.order); cache.stationKeys = ''; });
  d.stations.forEach((st, i) => {
    const b = stationEls[i];
    const took = st.state === 'done' && st.elapsedSeconds != null ? T.formatShort(st.elapsedSeconds) : '';
    const tone = took ? (st.under ? 'under' : 'over') : '';
    const key = `${st.id}|${st.state}|${st.action}|${took}|${tone}`;
    if (b.dataset.key === key) return;
    b.dataset.key = key;
    b.className = `st ${st.state}`;
    const mark = st.state === 'done'
      ? `<span class="chk">${A.icon('check', 12, 3.2)}</span>`
      : '';
    const stateWord = st.state === 'done' && took
      ? `zrobione w ${spokenShort(st.elapsedSeconds)}`
      : st.state === 'active' ? 'teraz' : 'następny';
    b.innerHTML = `<span class="slot"><span class="face">${A.bearIcon(st.id, `s${i}`)}${mark}</span></span><span class="meta"><span class="lb">${st.def.short}</span><span class="took${tone ? ` ${tone}` : ''}">${took}</span></span>`;
    b.setAttribute('aria-label', `${st.def.name} – ${stateWord}`);
    b.setAttribute('aria-disabled', st.action === 'none' ? 'true' : 'false');
    if (st.state === 'active') b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  });
  const n = d.stations.length;
  const pos = d.index;
  const w = (pos / (n - 1)) * 100;
  const inset = 50 / n;
  el.rail.style.left = `${inset}%`;
  el.rail.style.right = `${inset}%`;
  el.railFill.style.width = `${w.toFixed(1)}%`;
}

function tileAria(step, upcoming) {
  if (upcoming) return `${step.def.name}: następny krok, ${spokenShort(step.planned)}`;
  const pace = step.elapsed < step.planned ? 'szybciej niż plan' : step.elapsed === step.planned ? 'w planie' : 'dłużej niż plan';
  return `${step.def.name}: zrobione w ${spokenShort(step.elapsed)}, ${pace} ${spokenShort(step.planned)}`;
}

function tileHtml(step, prefix, upcoming) {
  const star = !upcoming && step.under ? A.miniStar(22) : '';
  const badge = upcoming
    ? `<span class="nxt">${A.icon('fwd', 12, 3.2)}</span>`
    : `<span class="chk">${A.icon('check', 12, 3.2)}</span>`;
  const seconds = upcoming ? step.planned : step.elapsed;
  return `<div class="tile${upcoming ? ' next' : ''}" role="listitem" aria-label="${tileAria(step, upcoming)}">${star}<span class="face">${A.bearIcon(step.def.id, prefix)}${badge}</span><span class="t">${T.formatShort(seconds)}</span><span class="lb">${step.def.short}</span></div>`;
}

/** One tile per step in the current order. The last step is "next" until it is done. */
function tilesHtml(d, prefix) {
  const done = new Map(d.completed.map((step) => [step.id, step]));
  return session.order.map((id, i) => {
    const step = done.get(id);
    if (step) return tileHtml(step, `${prefix}${i}`, false);
    return tileHtml({ def: T.STEP_DEFS[id], planned: session.base[i], elapsed: 0, under: false }, `${prefix}${i}`, true);
  }).join('');
}

function renderGo(d) {
  once('go', d.isLast ? 'last' : 'step', () => {
    if (d.isLast) {
      el.go.className = 'btn go fin';
      el.go.innerHTML = 'Wychodzimy!';
      el.go.setAttribute('aria-label', 'Wychodzimy!');
    } else {
      el.go.className = 'btn go';
      el.go.innerHTML = `${A.icon('check', 30, 3.4)}Gotowe!`;
      el.go.setAttribute('aria-label', 'Gotowe!');
    }
  });
}

function renderPause(d) {
  const mode = d.running ? 'pause' : d.ready ? 'start' : 'resume';
  once('pause', mode, () => {
    el.pause.innerHTML = d.running ? A.icon('pause', 26, 3.2) : A.icon('play', 26);
    el.pause.setAttribute('aria-label', d.running ? 'Pauza' : d.ready ? 'Start' : 'Wznów');
  });
}

function renderReward(d, now) {
  const last = d.lastDef;
  const budget = d.leavingSeconds;
  const left = T.rewardPlayLeft(rewardClock, now);
  const play = T.formatShort(left);
  setText(el.prepTime, T.formatShort(d.totalElapsed));
  setText(el.rewardPlay, play);
  el.prepTime.setAttribute('aria-label', `Gotowe: ${spokenLong(d.totalElapsed)}`);
  el.rewardPlay.setAttribute('aria-label', `Zabawa: ${spokenLong(left)}`);
  const paused = !!(rewardClock && rewardClock.paused);
  once('rewardPause', paused ? 'paused' : 'running', () => {
    el.rewardPause.innerHTML = paused ? A.icon('play', 26) : A.icon('pause', 26, 3.2);
    el.rewardPause.setAttribute('aria-label', paused ? 'Wznów' : 'Pauza');
  });
  const key = `${session.order.join()}|${budget}|${last.id}`;
  once('reward', key, () => {
    el.cont.innerHTML = `<span class="ico">${A.bearIcon(last.id, 'cta')}</span><span class="tm">${T.formatShort(budget)}</span>${A.icon('fwd', 28, 3)}`;
    el.cont.setAttribute('aria-label', `${last.name}, ${spokenLong(budget)}`);
  });
}

function renderFinal(d) {
  const key = `${session.order.join()}|${d.completed.map((s) => `${s.id}:${s.elapsed}:${s.under}`).join('|')}`;
  once('final', key, () => {
    el.finalTiles.innerHTML = tilesHtml(d, 'f');
  });
}

let lastView = '';
function render() {
  const now = Date.now();
  if (session.status === 'reward' && !rewardClock) rewardClock = T.startRewardClock(session, now);
  let startedJacket = false;
  if (session.status === 'reward' && rewardClock && T.rewardExpired(rewardClock, now)) {
    const startedAt = rewardClock.until ?? now;
    session = T.continueFromReward(session, startedAt);
    rewardClock = null;
    startedJacket = true;
    chime(STEP_CHIME);
  }
  if (session.status !== 'reward') rewardClock = null;
  persistRun();
  const date = new Date(now);
  const day = T.dayName(date);
  const hm = T.formatWallClock(date);
  setText(el.dayNameCard, day);
  setText(el.dayClockCard, hm);
  const d = T.describe(session, now);

  const view = d.reward ? 'reward' : d.done ? 'final' : 'timer';
  if (view !== lastView) {
    lastView = view;
    el.page.dataset.view = view;
    if (d.reward) requestAnimationFrame(() => el.cont.focus({ preventScroll: true }));
    else if (d.done) requestAnimationFrame(() => el.byeAgain.focus({ preventScroll: true }));
  }
  for (const [id, node] of Object.entries(sceneEls)) {
    const on = id === d.sceneId;
    node.classList.toggle('on', on);
    node.setAttribute('aria-hidden', on ? 'false' : 'true');
  }
  if (startedJacket) requestAnimationFrame(() => el.go.focus({ preventScroll: true }));
  if (d.reward) {
    renderReward(d, now);
    document.title = 'Gratuluję! · Poranny stoper';
    return;
  }
  if (d.done) {
    renderFinal(d);
    document.title = 'Wychodzimy! · Poranny stoper';
    return;
  }

  renderStations(d);
  setText(el.title, d.def.name);
  const clock = T.formatClock(d.remaining);
  setText(el.clock, clock);
  el.clock.classList.toggle('over', d.overtime);
  el.clock.setAttribute('aria-label', d.overtime ? 'Czas minął, dokończ spokojnie' : `Zostało ${spokenLong(d.remaining)}`);
  setText(el.bankText, `+${T.formatShort(d.playSeconds)}`);
  el.bank.setAttribute('aria-label', `Czas na zabawę: ${spokenLong(d.playSeconds)}`);
  const pct = d.fraction * 100;
  el.barFill.style.width = `${pct.toFixed(2)}%`;
  el.barSun.style.left = `${pct.toFixed(2)}%`;
  el.bar.setAttribute('aria-valuenow', String(Math.round(pct)));
  el.bar.setAttribute('aria-valuetext', `${Math.round(pct)} procent`);
  el.back.disabled = d.index === 0;
  renderPause(d);
  renderGo(d);
  document.title = `${clock} · ${d.def.name}`;
}

// ------------------------------------------------------------ settings sheet --

let draft = null;
let pausedByMe = false;
let returnFocus = null;

const sumOf = (m, order) => T.sumMinutes(m, order);
const nowSec = () => T.secOfDay(new Date());
const hhmm = () => { const d = new Date(); return T.formatTime(d.getHours() * 60 + d.getMinutes()); };
const fmtLeft = (min) => (min >= 120 ? `${Math.floor(min / 60)} godz. ${min % 60} min` : `${min} min`);

function inProgress() {
  return !!(session && session.status !== 'done' && T.lockedStepCount(session) > 0);
}

function openSettings() {
  if (!inProgress()) {
    const settled = settleLeaveTime(settings, new Date());
    if (settled.targetTime !== settings.targetTime || settled.targetDay !== settings.targetDay || settled.targetOverride !== settings.targetOverride) {
      settings = settled;
      if (storage) saveSettings(storage, settings);
    }
  }
  returnFocus = document.activeElement;
  const progress = inProgress();
  const minutes = {};
  if (progress) session.order.forEach((id, i) => { minutes[id] = Math.round(session.base[i] / 60); });
  else Object.assign(minutes, T.resolveMinutes(settings, new Date()).minutes);
  draft = { ...settings, order: session && progress ? session.order.slice() : settings.order.slice(), minutes, totalMinutes: sumOf(minutes, progress ? session.order : settings.order) };
  pausedByMe = T.isRunning(session);
  if (pausedByMe) session = T.pause(session, Date.now());
  el.overlay.hidden = false;
  el.page.inert = true;
  renderSheet();
  render();
  el.close.focus();
}

function closeSettings(applied = false) {
  if (el.overlay.hidden) return;
  el.overlay.hidden = true;
  el.page.inert = false;
  if (!applied && pausedByMe) session = T.resume(session, Date.now());
  pausedByMe = false;
  draft = null;
  render();
  if (returnFocus && returnFocus.focus) returnFocus.focus({ preventScroll: true });
}

function renderCalc() {
  const mode = draft.mode;
  el.targetBlock.hidden = mode !== 'target';
  if (mode !== 'target') return;
  setText(el.targetTime, draft.targetTime);
  const t = T.targetTotal(draft.targetTime, nowSec());
  const now = hhmm();
  let html;
  if (draft.manual) {
    html = `Teraz ${now} · zostało <b>${fmtLeft(Math.max(0, t.rawMinutes))}</b> · podział ustawiony ręcznie`;
  } else if (t.status === 'ok') {
    html = `Teraz ${now} · zostało <b>${fmtLeft(t.rawMinutes)}</b> → podział automatyczny`;
  } else if (t.status === 'past') {
    html = `Teraz ${now} · ta godzina już minęła → ustawiam minimum <b>${t.total} min</b>`;
  } else if (t.status === 'tooShort') {
    html = `Teraz ${now} · zostało <b>${t.rawMinutes} min</b> → to za mało, ustawiam minimum <b>${t.total} min</b>`;
  } else {
    html = `Teraz ${now} · zostało <b>${fmtLeft(t.rawMinutes)}</b> → ustawiam maksimum <b>${t.total} min</b>`;
  }
  el.calc.innerHTML = `<span class="ci">${A.icon('clock', 18, 2.4)}</span><span>${html}</span>`;
}

function renderSheet(focus) {
  const total = sumOf(draft.minutes, draft.order);
  const progress = inProgress();
  const locked = progress ? T.lockedStepCount(session) : 0;
  el.tabTarget.disabled = progress;
  el.tabTotal.disabled = progress;
  el.targetMinus.disabled = progress;
  el.targetPlus.disabled = progress;
  el.tabTarget.setAttribute('aria-selected', String(draft.mode === 'target'));
  el.tabTotal.setAttribute('aria-selected', String(draft.mode === 'total'));
  renderCalc();
  el.quick.innerHTML = '<span>Albo łączny czas:</span>' + T.QUICK_TOTALS.map((q) =>
    `<button type="button" class="q" data-total="${q}" aria-pressed="${draft.mode === 'total' && total === q}"${progress ? ' disabled' : ''}>${q} min</button>`).join('');
  el.lockNote.hidden = !progress;
  setText(el.lockNote, 'Trwa poranek — gotowe kroki i bieżący krok zostają na miejscu.');
  setText(el.sumLabel, `razem ${total} min`);
  el.apply.innerHTML = `${A.icon('check', 24, 3.4)}${progress ? 'Zastosuj' : 'Zastosuj i start'}`;
  const last = draft.order.length - 1;
  el.stepList.innerHTML = draft.order.map((id, i) => {
    const def = T.STEP_DEFS[id];
    const m = draft.minutes[id];
    const frozen = i < locked;
    const doneRow = progress && (session.status === 'reward' ? i < locked : i < session.index);
    const nowRow = progress && session.status === 'active' && i === session.index;
    const cls = doneRow ? 'is-done' : nowRow ? 'is-now' : '';
    const tag = doneRow ? 'gotowe' : nowRow ? 'teraz' : '';
    const canUp = !frozen && i > locked;
    const canDown = !frozen && i < last;
    return `<li data-id="${id}"${cls ? ` class="${cls}"` : ''}>
      <span class="ri">${A.icon(def.icon, 20, 2.2)}</span><span class="rn">${def.name}${tag ? `<small>${tag}</small>` : ''}</span>
      <span class="mv">
        <button type="button" data-act="up" aria-label="${def.name}: przesuń wyżej"${canUp ? '' : ' disabled'}>${A.icon('up', 22)}</button>
        <button type="button" data-act="down" aria-label="${def.name}: przesuń niżej"${canDown ? '' : ' disabled'}>${A.icon('down', 22)}</button>
      </span>
      <span class="rc">
        <button type="button" data-act="minus" aria-label="${def.name}: minus minuta"${frozen || m <= T.MIN_STEP_MIN ? ' disabled' : ''}>${A.icon('minus', 20)}</button>
        <b>${m} min</b>
        <button type="button" data-act="plus" aria-label="${def.name}: plus minuta"${frozen || m >= T.MAX_STEP_MIN ? ' disabled' : ''}>${A.icon('plus', 20)}</button>
      </span></li>`;
  }).join('');
  if (focus) {
    const li = el.stepList.querySelector(`li[data-id="${focus.id}"]`);
    let b = li && li.querySelector(`[data-act="${focus.act}"]`);
    if (b && b.disabled) b = li.querySelector('button:not(:disabled)');
    if (b) b.focus({ preventScroll: true });
  }
}

function setMode(mode) {
  if (mode === draft.mode) return;
  draft = mode === 'target' ? T.applyTarget(draft, draft.targetTime, nowSec()) : { ...draft, mode: 'total' };
  renderSheet();
}

function applySettings() {
  const progress = inProgress();
  let next = { ...draft, order: draft.order.slice(), minutes: { ...draft.minutes } };
  if (!progress && next.mode === 'target' && !next.manual) next.minutes = T.resolveMinutes(next, new Date()).minutes;
  next.totalMinutes = sumOf(next.minutes, next.order);
  settings = sanitizeSettings(next);
  if (storage) saveSettings(storage, settings);
  if (progress) {
    const wasRunning = pausedByMe;
    session = T.applyUpcoming(session, settings.order, settings.minutes);
    closeSettings(true);
    if (wasRunning && session.status === 'active') session = T.resume(session, Date.now());
    render();
    return;
  }
  closeSettings(true);
  newSession(true);
  render();
}

el.gear.addEventListener('click', openSettings);
el.close.addEventListener('click', () => closeSettings(false));
el.scrim.addEventListener('click', () => closeSettings(false));
el.apply.addEventListener('click', applySettings);
el.tabTarget.addEventListener('click', () => setMode('target'));
el.tabTotal.addEventListener('click', () => setMode('total'));
function nudgeTarget(delta) {
  draft = T.applyTarget(draft, T.shiftTime(draft.targetTime, delta), nowSec());
  draft = { ...draft, targetOverride: true, targetDay: T.localDateKey(new Date()) };
  renderSheet();
}
el.targetMinus.addEventListener('click', () => nudgeTarget(-5));
el.targetPlus.addEventListener('click', () => nudgeTarget(5));
el.quick.addEventListener('click', (e) => {
  const b = e.target.closest('[data-total]');
  if (!b || b.disabled) return;
  draft = T.applyQuickTotal(draft, Number(b.dataset.total));
  renderSheet();
});
el.stepList.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b || b.disabled) return;
  const id = b.closest('li').dataset.id;
  const act = b.dataset.act;
  const locked = inProgress() ? T.lockedStepCount(session) : 0;
  if (act === 'up') draft = T.moveStep(draft, id, -1, locked);
  else if (act === 'down') draft = T.moveStep(draft, id, 1, locked);
  else if (draft.order.indexOf(id) >= locked) draft = T.adjustStep(draft, id, act === 'plus' ? 1 : -1);
  renderSheet({ id, act });
});

document.addEventListener('keydown', (e) => {
  if (el.overlay.hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); closeSettings(false); return; }
  if (e.key === 'Tab') { // keep focus inside the dialog
    const f = [...el.sheet.querySelectorAll('button:not(:disabled)')].filter((n) => n.offsetParent !== null);
    if (!f.length) return;
    const first = f[0];
    const last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!el.sheet.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  }
});

// -------------------------------------------------------------------- events --

el.stations.addEventListener('click', (e) => {
  const b = e.target.closest('.st');
  if (b) onStation(Number(b.dataset.index));
});
el.go.addEventListener('click', complete);
el.back.addEventListener('click', goBack);
el.pause.addEventListener('click', togglePause);
el.cont.addEventListener('click', startLastStep);
el.rewardPause.addEventListener('click', toggleRewardPause);
el.again.addEventListener('click', restart);
el.byeAgain.addEventListener('click', restart);

// -------------------------------------------------------------------- start --

bootSession();
render();
fitScenes();

/** Repaint on the minute boundary so the wall clock does not wait on the 250 ms loop. */
function scheduleMinute() {
  const now = new Date();
  const wait = (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 30;
  setTimeout(() => { render(); scheduleMinute(); }, Math.max(250, wait));
}
scheduleMinute();

setInterval(() => {
  // Waiting on the very first step in "Do godziny" mode: keep the split fresh.
  if (el.overlay.hidden && T.isReady(session)) {
    const settled = settleLeaveTime(settings, new Date());
    const leaveChanged = settled.targetTime !== settings.targetTime || settled.targetDay !== settings.targetDay || settled.targetOverride !== settings.targetOverride;
    if (leaveChanged) {
      settings = settled;
      if (storage) saveSettings(storage, settings);
    }
    if ((leaveChanged || readyMinuteKey !== minuteKey()) && settings.mode === 'target' && !settings.manual) newSession(false);
  }
  render();
  syncWakeLock();
}, 250);
document.addEventListener('visibilitychange', () => { render(); syncWakeLock(); });
window.addEventListener('pageshow', render);
