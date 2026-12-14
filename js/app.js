// app.js - DOM wiring. All state/math lives in timer.js; persistence in storage.js;
// illustrations in art.js. This file only reads state and paints it.

import * as T from './timer.js';
import * as A from './art.js';
import { STORAGE_KEY, defaultSettings, getBrowserStorage, loadSettings, sanitizeSettings, saveSettings } from './storage.js';

const $ = (id) => document.getElementById(id);
const el = {
  page: $('page'), card: $('card'), stations: $('stations'), rail: document.querySelector('.rail'), railFill: $('railFill'),
  gear: $('openSettings'),
  dayNameBar: $('dayNameBar'), dayNameCard: $('dayNameCard'), dayClockBar: $('dayClockBar'), dayClockCard: $('dayClockCard'),
  eyebrow: $('stepEyebrow'), title: $('stepTitle'),
  clock: $('clock'), clockSub: $('clockSub'), pills: $('pills'), bar: $('bar'), barFill: $('barFill'),
  barBonus: $('barBonus'), barSun: $('barSun'), tickLeft: $('tickLeft'), tickRight: $('tickRight'),
  back: $('btnBack'), pause: $('btnPause'), go: $('btnGo'),
  rewardTitle: $('rewardTitle'), goldStars: $('goldStars'), rewardTimes: $('rewardTimes'),
  savedPill: $('savedPill'), rewardAvail: $('rewardAvail'),
  again: $('btnAgain'), cont: $('btnContinue'), byeAgain: $('btnByeAgain'), finalTimes: $('finalTimes'),
  confetti: $('confetti'),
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
  if (!storage) return defaultSettings();
  let raw = null;
  try { raw = storage.getItem(STORAGE_KEY); } catch { raw = null; }
  const next = raw == null ? defaultSettings() : loadSettings(storage);
  if (raw != null && raw !== JSON.stringify(sanitizeSettings(next))) saveSettings(storage, next);
  return next;
}
let session = null;
let lastCompleteAt = 0;
const COMPLETE_GUARD_MS = 400; // ignore accidental double taps from small fingers

// ---------------------------------------------------------------- static UI --

el.gear.innerHTML = A.icon('gear', 24, 2.2);
el.back.innerHTML = A.icon('back', 26, 2.8);
el.close.innerHTML = A.icon('close', 24);
el.targetMinus.innerHTML = `${A.icon('minus', 18)}5`;
el.targetPlus.innerHTML = `${A.icon('plus', 18)}5`;
el.apply.innerHTML = `${A.icon('check', 24, 3.4)}Zastosuj i start`;
el.again.innerHTML = `${A.icon('again', 22, 2.4)}Zacznij od nowa`;
el.byeAgain.innerHTML = `${A.icon('again', 22, 2.4)}Zacznij od nowa`;
el.barSun.innerHTML = A.sunMarker(44);
buildConfetti();

function buildConfetti() {
  const colors = ['#E9775A', '#F2B544', '#6FB7D6', '#7DBE96', '#9C7BD6', '#FFF6E9'];
  let html = '';
  for (let i = 0; i < 18; i++) {
    const color = colors[i % colors.length];
    const left = (i * 17 + 4) % 96;
    const top = (i * 19 + 6) % 78;
    const delay = -((i % 6) * 0.45);
    const round = i % 3 === 2;
    const w = round ? 8 : 11;
    const h = round ? 8 : 6;
    html += `<i style="left:${left}%;top:${top}%;width:${w}px;height:${h}px;background:${color};border-radius:${round ? '50%' : '2px'};animation-delay:${delay}s"></i>`;
  }
  el.confetti.innerHTML = html;
}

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
  lastCompleteAt = 0;
  readyMinuteKey = minuteKey();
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
  chime(STEP_CHIME);
  render();
  requestAnimationFrame(() => el.go.focus({ preventScroll: true }));
}

function restart() {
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

/** Two lines for the long tidy name; every other pill stays one line. */
function stationLabel(def) {
  if (def.id !== 'tidy') return def.short;
  const cut = def.short.lastIndexOf(', ');
  if (cut < 0) return def.short;
  return `${def.short.slice(0, cut + 1)}<br>${def.short.slice(cut + 2)}`;
}

function renderStations(d) {
  once('order', session.order.join(), () => { buildStations(session.order); cache.stationKeys = ''; });
  d.stations.forEach((st, i) => {
    const b = stationEls[i];
    const took = st.elapsedSeconds == null ? '' : T.formatShort(st.elapsedSeconds);
    const key = `${st.id}|${st.state}|${st.action}|${took}`;
    if (b.dataset.key === key) return;
    b.dataset.key = key;
    b.className = `st ${st.state}`;
    const time = st.state === 'done' && took ? `<span class="took">${took}</span>` : '';
    const inner = st.state === 'done' ? `${A.icon('check', 16, 3.2)}${time}` : st.state === 'active' ? A.bearMini(42) : A.icon(st.def.icon, 24, 2.2);
    const stateWord = st.state === 'done' ? `zrobione, czas ${took}` : st.state === 'active' ? 'teraz' : 'następny';
    b.innerHTML = `<span class="dot">${inner}</span><span class="lb">${stationLabel(st.def)}</span>`;
    b.setAttribute('aria-label', `${st.def.name} – ${stateWord}`);
    b.setAttribute('aria-disabled', st.action === 'none' ? 'true' : 'false');
    if (st.state === 'active') b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  });
  const n = d.stations.length;
  const pos = d.done ? n - 1 : d.reward ? n - 2 : d.index;
  const w = d.done ? 100 : (pos / (n - 1)) * 100;
  const inset = 50 / n;
  el.rail.style.left = `${inset}%`;
  el.rail.style.right = `${inset}%`;
  el.railFill.style.width = `${w.toFixed(1)}%`;
}

function timesListHtml(steps) {
  const rows = steps.map((st) => {
    const star = st.under ? `<span class="star" title="Szybciej niż plan">${A.icon('star', 12)}</span>` : '';
    return `<li><span class="tn">${st.def.name}</span><span class="tt">${T.formatShort(st.elapsed)}<small> / ${T.formatShort(st.planned)}</small>${star}</span></li>`;
  }).join('');
  const total = steps.reduce((acc, st) => acc + st.elapsed, 0);
  return `${rows}<li class="tot"><span class="tn">Razem</span><span class="tt">${T.formatShort(total)}</span></li>`;
}

function renderPills(d) {
  const parts = [];
  if (d.bonusIn > 0 && d.bonusFrom) {
    parts.push(`<span class="chipb"><span class="s">${A.icon('star', 14)}</span>+${T.formatClock(d.bonusIn)} z kroku ${d.stepNumber - 1}</span>`);
  }
  if (d.overtime) {
    parts.push(`<span class="chipb over"><span class="s">${A.icon('clock', 14, 2.6)}</span>Czas minął – dokończ spokojnie</span>`);
  } else if (!d.isLast) {
    parts.push(`<span class="chipb soft"><span class="s">${A.icon('fwd', 14, 3)}</span>Reszta czasu przejdzie do kroku ${d.nextStepNumber}</span>`);
  }
  const html = parts.join('');
  once('pills', html, () => { el.pills.innerHTML = html; });
}

function renderGo(d) {
  const bonus = d.isLast ? '' : T.bonusAmountLabel(d.carryOn);
  const key = `${d.isLast}|${bonus}|${d.nextStepNumber}`;
  once('go', key, () => {
    if (d.isLast) {
      el.go.className = 'btn go fin';
      el.go.innerHTML = `<b>Wychodzimy!${A.icon('check', 24, 3.4)}</b>`;
    } else {
      el.go.className = 'btn go';
      el.go.innerHTML = `<b>${A.icon('check', 23, 3.4)}Gotowe!</b>${bonus ? `<small>${bonus} bonusu dla kroku ${d.nextStepNumber}</small>` : ''}`;
    }
  });
}

function renderPause(d) {
  const mode = d.running ? 'pause' : d.ready ? 'start' : 'resume';
  once('pause', mode, () => {
    el.pause.innerHTML = d.running ? `${A.icon('pause', 22)}Pauza` : `${A.icon('play', 22)}${d.ready ? 'Start' : 'Dalej'}`;
    el.pause.setAttribute('aria-label', d.running ? 'Pauza' : d.ready ? 'Start' : 'Wznów');
  });
}

function renderReward(d) {
  const last = d.lastDef;
  const budget = d.leavingSeconds;
  const carried = d.completed;
  const key = `${session.order.join()}|${session.savedSeconds}|${budget}|${last.id}|${carried.map((s) => s.elapsed).join()}`;
  once('reward', key, () => {
    setText(el.rewardTitle, T.rewardTitle(carried.length));
    el.goldStars.style.setProperty('--gl-inset', `${(50 / Math.max(1, carried.length)).toFixed(2)}%`);
    el.goldStars.innerHTML = carried.map((st) =>
      `<div class="gs" role="listitem"><span class="tw tb">${A.goldStar(64)}</span><span class="lb">${st.def.short}</span></div>`).join('');
    el.goldStars.setAttribute('aria-label', `Zrobione: ${carried.map((st) => st.def.name).join(', ')}`);
    el.rewardTimes.innerHTML = timesListHtml(carried);
    const saved = session.savedSeconds;
    const text = T.savedTimeText(saved, session.order);
    // bold the clock inside the sentence; step names are our own constants
    const clock = T.formatClock(saved);
    const html = saved > 0 ? text.replace(clock, `<b>${clock}</b>`) : text;
    el.savedPill.innerHTML = `<span class="s">${A.icon('clock', 22, 2.4)}</span><span>${html}</span>`;
    const budgetClock = T.formatClock(budget);
    const budgetHtml = T.rewardBudgetText(budget, last.name).replace(budgetClock, `<b>${budgetClock}</b>`);
    el.rewardAvail.innerHTML = `<span class="s">${A.icon(last.icon, 22, 2.2)}</span><span>${budgetHtml}</span>`;
    el.cont.innerHTML = `<b>Czas na ${last.name} →</b><small>${budgetClock}</small>`;
    el.cont.setAttribute('aria-label', `Czas na ${last.name}, zostało ${budgetClock}`);
  });
}

function renderFinal(d) {
  const key = d.completed.map((s) => `${s.id}:${s.elapsed}`).join('|');
  once('final', key, () => { el.finalTimes.innerHTML = timesListHtml(d.completed); });
}

let lastView = '';
function render() {
  const now = Date.now();
  const date = new Date(now);
  const day = T.dayName(date);
  const hm = T.formatWallClock(date);
  setText(el.dayNameBar, day);
  setText(el.dayNameCard, day);
  setText(el.dayClockBar, hm);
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
  if (!d.done) renderStations(d);
  if (d.reward) {
    renderReward(d);
    document.title = 'Brawo! · Poranny stoper';
    return;
  }
  if (d.done) {
    renderFinal(d);
    document.title = 'Wychodzimy! · Poranny stoper';
    return;
  }

  setText(el.eyebrow, `Krok ${d.stepNumber} z ${d.stepCount}`);
  setText(el.title, d.def.name);
  const clock = T.formatClock(d.remaining);
  setText(el.clock, clock);
  el.clock.classList.toggle('over', d.overtime);
  el.clock.setAttribute('aria-label', `Zostało ${Math.floor(d.remaining / 60)} min ${d.remaining % 60} s`);
  setText(el.clockSub, `zostało z ${T.formatShort(d.total)}`);
  renderPills(d);
  const pct = d.fraction * 100;
  el.barFill.style.width = `${pct.toFixed(2)}%`;
  el.barSun.style.left = `${pct.toFixed(2)}%`;
  el.barBonus.style.width = `${(d.bonusFraction * 100).toFixed(2)}%`;
  el.bar.setAttribute('aria-valuenow', String(Math.round(pct)));
  setText(el.tickLeft, `${T.formatShort(d.elapsedSeconds)} minęło`);
  setText(el.tickRight, d.bonusIn > 0 ? `${T.formatShort(d.base)} + bonus` : `z ${T.formatShort(d.total)}`);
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
el.targetMinus.addEventListener('click', () => { draft = T.applyTarget(draft, T.shiftTime(draft.targetTime, -5), nowSec()); renderSheet(); });
el.targetPlus.addEventListener('click', () => { draft = T.applyTarget(draft, T.shiftTime(draft.targetTime, 5), nowSec()); renderSheet(); });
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
el.again.addEventListener('click', restart);
el.byeAgain.addEventListener('click', restart);

// -------------------------------------------------------------------- start --

newSession(false);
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
  if (el.overlay.hidden && T.isReady(session) && settings.mode === 'target' && !settings.manual && readyMinuteKey !== minuteKey()) newSession(false);
  render();
  syncWakeLock();
}, 250);
document.addEventListener('visibilitychange', () => { render(); syncWakeLock(); });
window.addEventListener('pageshow', render);
