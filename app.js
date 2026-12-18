'use strict';

/* ============================================================
   The Long Game — workout plan, timers and tracking (public edition).
   No plan is hard-coded here. plan.json holds the ready-made starter
   plan and the built-in exercise library; a person can also paste in
   a plan written for them, which is checked and kept on their phone.
   Everything is saved on this phone only (localStorage). Nothing is
   sent anywhere: there is no account, no server and no tracking.
   ============================================================ */

const APP_VERSION = '2.0.0';
// Not 'longgame.v1': that key belongs to the personal app, which can sit on the same web address.
const STORE_KEY = 'thelonggame.v1';
const PLAN_KEY = 'thelonggame.plan.v1';
const DEFAULT_SETTINGS = { keepAwake: true, sound: true, vibrate: true, walkTarget: 15, weights: [], goalWeight: null, preferBodyweight: false, hideInstall: false, tourDone: false };
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const $ = (sel, root = document) => root.querySelector(sel);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

/* ---------------- Dates (all local time) ---------------- */

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const dayIdx = (s) => (parseYmd(s).getDay() + 6) % 7; // Mon = 0
const mondayOf = (s) => addDays(s, -dayIdx(s));
const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
const niceDate = (s) => parseYmd(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const shortDate = (s) => parseYmd(s).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
const isYmd = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(parseYmd(s));

/* ---------------- Storage ---------------- */

// [key, label, unit, group]
const ENTRY_FIELDS = [
  ['bodyWeight', 'Body weight', 'lb', 'main'], ['waist', 'Waist', 'in', 'main'],
  ['chest', 'Chest', 'in', 'biweekly'], ['shoulders', 'Shoulders', 'in', 'biweekly'], ['upperArm', 'Upper arm', 'in', 'biweekly'],
  ['steps', 'Avg daily steps', '', 'week'], ['sleep', 'Avg sleep', 'hrs', 'week'], ['energy', 'Energy (1–5)', '', 'week'],
];

let state = load();
let starter = null;    // the ready-made plan shipped in plan.json; its exercises double as the built-in library
let customPlan = null; // a plan the person pasted in, already checked (kept under PLAN_KEY)
let plan = null;       // the plan in use: starter, customPlan, or null until one is chosen
let tab = 'today';

function blank() {
  // planSource: null until a plan is chosen on the welcome screen, then 'starter' or 'custom'.
  // dayVariants: { 'YYYY-MM-DD': workoutId } — the version picked for one day (e.g. Outdoor instead of Standard).
  return { planSource: null, startDate: null, settings: { ...DEFAULT_SETTINGS, weights: [] }, sessions: [], entries: [], assignments: [], dayVariants: {}, active: null };
}

function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORE_KEY);
    if (raw) return sanitize(JSON.parse(raw));
  } catch (e) {
    // Never silently throw the log away: park an unreadable copy where it can be recovered.
    try { if (raw) localStorage.setItem(STORE_KEY + '.unreadable', raw); } catch (e2) { /* ignore */ }
  }
  return blank();
}

function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (e) { toast('Could not save — phone storage may be full'); }
}

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

function sanitize(d) {
  const out = blank();
  if (!d || typeof d !== 'object') return out;
  if (isYmd(d.startDate)) out.startDate = d.startDate;
  const s = d.settings && typeof d.settings === 'object' ? d.settings : {};
  for (const k of ['keepAwake', 'sound', 'vibrate', 'preferBodyweight', 'hideInstall', 'tourDone']) if (typeof s[k] === 'boolean') out.settings[k] = s[k];
  if (Number.isFinite(s.walkTarget)) out.settings.walkTarget = clamp(Math.round(s.walkTarget), 5, 120);
  // "dumbbells" is what the personal app calls this list; its backups load here too.
  out.settings.weights = weightList(Array.isArray(s.weights) ? s.weights : s.dumbbells);
  if (num(s.goalWeight) > 0) out.settings.goalWeight = clamp(num(s.goalWeight), 1, 1500);
  for (const x of Array.isArray(d.sessions) ? d.sessions : []) {
    if (!x || !isYmd(x.date) || typeof x.workoutId !== 'string') continue;
    out.sessions.push({
      id: typeof x.id === 'string' ? x.id : uid(),
      date: x.date, workoutId: x.workoutId,
      name: typeof x.name === 'string' ? x.name.slice(0, 80) : '',
      status: x.status === 'skipped' ? 'skipped' : 'done',
      variant: typeof x.variant === 'string' ? x.variant.slice(0, 40) : '', // '' on anything logged before v1.2
      short: !!x.short,
      start: Number(x.start) || null, end: Number(x.end) || null,
      difficulty: ['easy', 'right', 'hard'].includes(x.difficulty) ? x.difficulty : null,
      notes: typeof x.notes === 'string' ? x.notes.slice(0, 1000) : '',
      sets: (Array.isArray(x.sets) ? x.sets : []).filter((t) => t && typeof t.ex === 'string').map((t) => ({
        ex: t.ex, set: parseInt(t.set, 10) || 1,
        weight: num(t.weight) || 0, reps: num(t.reps), secs: num(t.secs),
      })),
      walk: x.walk && typeof x.walk === 'object' ? { minutes: num(x.walk.minutes), miles: num(x.walk.miles) } : null,
    });
  }
  for (const e of Array.isArray(d.entries) ? d.entries : []) {
    if (!e || !isYmd(e.date)) continue;
    const o = { id: typeof e.id === 'string' ? e.id : uid(), date: e.date, notes: typeof e.notes === 'string' ? e.notes.slice(0, 1000) : '' };
    for (const k of ENTRY_FIELDS.map((f) => f[0])) o[k] = num(e[k]);
    out.entries.push(o);
  }
  for (const r of Array.isArray(d.assignments) ? d.assignments : []) {
    const c = cleanAssignment(r, true);
    if (c.a) out.assignments.push(c.a);
  }
  // Older saves and backups have no dayVariants: they simply load with none.
  const dv = d.dayVariants && typeof d.dayVariants === 'object' ? d.dayVariants : {};
  for (const k of Object.keys(dv).filter(isYmd).sort().slice(-200)) {
    if (typeof dv[k] === 'string' && dv[k].length <= 60) out.dayVariants[k] = dv[k];
  }
  // Data saved before plans could be chosen (a backup from the personal app) was always on the built-in plan.
  if (d.planSource === 'starter' || d.planSource === 'custom') out.planSource = d.planSource;
  else if (out.sessions.length || out.entries.length || out.startDate) out.planSource = 'starter';
  if (d.active && typeof d.active === 'object' && typeof d.active.workoutId === 'string' && isYmd(d.active.date)) {
    out.active = {
      id: d.active.id || uid(), workoutId: d.active.workoutId, date: d.active.date, short: !!d.active.short,
      start: Number(d.active.start) || Date.now(), idx: Math.max(0, parseInt(d.active.idx, 10) || 0),
      log: d.active.log && typeof d.active.log === 'object' ? d.active.log : {},
      walk: d.active.walk && typeof d.active.walk === 'object' ? d.active.walk : {},
      difficulty: d.active.difficulty || null, notes: typeof d.active.notes === 'string' ? d.active.notes : '',
    };
  }
  return out;
}

/* ---------------- Plan helpers ---------------- */

const WALK_EX = 'neighborhood-walk';
const isAsg = (id) => String(id).startsWith('asg:');
// (function declarations, not consts: these run while saved data loads at startup)
function weightList(v) {
  return [...new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isFinite(n) && n > 0 && n <= 1000))].sort((a, b) => a - b).slice(0, 24);
}
const library = () => (starter ? starter.exercises : []);
// An exercise the app can show instructions for: in the plan in use, or built in.
const knownEx = (id) => (plan && plan.exercises.find((x) => x.id === id)) || library().find((x) => x.id === id);
const prettyId = (id) => String(id).replace(/^c-/, '').replace(/[-_]+/g, ' ').trim();
function ex(id) {
  let e = knownEx(id);
  for (let i = state.assignments.length - 1; i >= 0 && !e; i--) e = state.assignments[i].exercises.find((x) => x.id === id);
  return e || { id, name: prettyId(id), steps: [], formCues: [], commonMistakes: [] };
}
function workout(id) {
  if (!isAsg(id)) return plan.workouts.find((w) => w.id === id);
  const a = state.assignments.find((x) => 'asg:' + x.id === id);
  return a ? { id, name: a.name, estMinutes: a.estMinutes, note: a.note, date: a.date, warmup: a.warmup, main: a.main, cooldown: a.cooldown } : undefined;
}
// Timed cardio (stopwatch, minutes, optional miles): the built-in walk, plus any exercise a plan marks "cardio": true.
// The code calls all of it "walk"; the labels on screen follow the plan (see cardioWords).
const isWalkItem = (it) => it.exerciseId === WALK_EX || ex(it.exerciseId).cardio === true;
const isWalk = (id) => { const w = workout(id); return !!w && w.main.some(isWalkItem); };
// "Walks" while walking is the only timed cardio in the plan; "Cardio" once it has runs, rides and so on.
function cardioWords() {
  const other = plan.workouts.some((w) => w.main.some((it) => isWalkItem(it) && it.exerciseId !== WALK_EX));
  return other
    ? { many: 'Cardio', min: 'Cardio min', best: 'Longest cardio session', chart: 'Cardio minutes per week', lower: 'cardio', none: 'No cardio logged yet.', short: 'Cardio' }
    : { many: 'Walks', min: 'Walk min', best: 'Longest walk', chart: 'Walking minutes per week', lower: 'walks', none: 'No walks logged yet.', short: 'Walk' };
}
// The starter plan's walks follow the "Walk length" setting so they can grow over the weeks.
// In any other plan, and in an added workout, each walk or cardio item says its own length.
const usesWalkSetting = () => !!(plan && plan.program.walkMinutes);
function cardioMinutes(workoutId, it) {
  const r = parseReps(it.reps);
  const own = r.lo ? (r.unit === 'sec' ? Math.max(1, Math.round(r.lo / 60)) : r.lo) : 0;
  if (!isAsg(workoutId) && usesWalkSetting() && it.exerciseId === WALK_EX) return state.settings.walkTarget;
  return own || state.settings.walkTarget;
}
const sName = (s) => s.name || wName(s.workoutId);
// The newest workout added for a given date takes the place of the scheduled one.
const assignmentFor = (date) => [...state.assignments].reverse().find((a) => a.date === date);
const schedFor = (date) => plan.schedule.find((s) => s.day === DAYS[dayIdx(date)]) || { workoutId: 'rest' };
// What fits in a day box of the week strip: the plan's own short ids ("A", "B") or the first word of the name.
function shortName(id) {
  if (id === 'rest') return 'Rest';
  if (isWalk(id)) return cardioWords().short;
  const w = workout(id);
  const b = w ? baseOf(w) : null;
  if (!b || b.id.length <= 5) return b ? b.id : String(id).slice(0, 6);
  // First word of the name when that tells the plan's workouts apart ("Push", "Pull", "Legs");
  // otherwise initials ("Full Body A" and "Full Body B" become FBA and FBB).
  const words = (x) => x.name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const first = (x) => words(x)[0] || x.id;
  const others = plan.workouts.filter((x) => !x.variantOf && x.id !== b.id && !isWalk(x.id));
  if (first(b).length <= 6 && !others.some((x) => first(x).toLowerCase() === first(b).toLowerCase())) return first(b);
  return words(b).filter((t) => !/^(and|the|of|day)$/i.test(t)).map((t) => (/^\d+$/.test(t) ? t : t[0].toUpperCase())).join('').slice(0, 5) || b.id.slice(0, 5);
}
const wName = (id) => (workout(id) ? workout(id).name : id === 'rest' ? 'Rest day' : isAsg(id) ? 'Added workout' : id);

/* ---------------- Workout versions (Standard / Outdoor) ----------------
   A workout in plan.json can carry "variantOf": the id of a scheduled workout it may stand in for.
   The choice is made one day at a time and saved by date, so the weekly schedule itself never changes
   and a day with no choice saved is always the regular workout. */

const baseOf = (w) => (w && w.variantOf && plan.workouts.find((x) => x.id === w.variantOf)) || w;
// The regular workout followed by its stand-ins. One entry (or none) means there is nothing to choose.
function versionsOf(id) {
  const b = isAsg(id) ? null : baseOf(workout(id));
  return b ? [b, ...plan.workouts.filter((w) => w.variantOf === b.id)] : [];
}
const versionLabel = (w) => w.variantLabel || (w.variantOf ? 'Alternate' : 'Standard');
// "Outdoor — Bodyweight" / "Standard — Dumbbells", or '' for a workout that has no other version.
const versionOf = (id) => (versionsOf(id).length > 1 ? versionLabel(workout(id)) : '');
// Stand-in versions keep their own progression: '' = the regular workouts, 'outdoor' = the outdoor ones.
function trackOf(id) {
  const w = isAsg(id) ? null : workout(id);
  return w && w.variantOf ? w.variant || w.id : '';
}
const sTrack = (s) => (workout(s.workoutId) ? trackOf(s.workoutId) : s.variant || '');
const sVersion = (s) => versionOf(s.workoutId) || (s.variant ? s.variant[0].toUpperCase() + s.variant.slice(1) : '');
function bodyweightOnly(id) {
  const w = isAsg(id) ? null : workout(id);
  return !!(w && w.bodyweightOnly);
}

// What the plan gives a date: the scheduled workout, or the version picked for that one day.
// (A workout added for the date still comes first — see assignmentFor.)
// The version a day gets when nothing was picked for it: the regular workout, or its no-weights
// version for someone who has told the app they train without equipment.
function defaultId(base) {
  const alt = state.settings.preferBodyweight ? versionsOf(base).find((w) => w.bodyweightOnly && w.id !== base) : null;
  return alt ? alt.id : base;
}
function plannedId(date) {
  const base = schedFor(date).workoutId;
  const pick = state.dayVariants[date];
  return pick && versionsOf(base).some((w) => w.id === pick) ? pick : defaultId(base);
}
function setDayVersion(date, id) {
  const base = schedFor(date).workoutId;
  if (id === defaultId(base)) delete state.dayVariants[date];
  else if (versionsOf(base).some((w) => w.id === id)) state.dayVariants[date] = id;
}
const hasBodyweightVersions = () => !!plan && plan.workouts.some((w) => w.variantOf && w.bodyweightOnly);
// The next date a weekday comes up that isn't already finished.
function nextDate(day) {
  const t = today();
  const d = addDays(t, (DAYS.indexOf(day) - dayIdx(t) + 7) % 7);
  return d === t && sessionsOn(t).some((s) => s.status === 'done') ? addDays(d, 7) : d;
}
function versionSelect(date) {
  const cur = plannedId(date);
  return `<select data-change="version" data-date="${date}" aria-label="Workout version for ${esc(niceDate(date))}">${
    versionsOf(schedFor(date).workoutId).map((w) => `<option value="${esc(w.id)}"${w.id === cur ? ' selected' : ''}>${esc(versionLabel(w))}</option>`).join('')}</select>`;
}
// Small marker for the week strip when a day's strength session is (or was) a stand-in version.
function dayVersionTag(date) {
  const done = sessionsOn(date).filter((s) => s.status === 'done');
  const id = done.length ? done[done.length - 1].workoutId : assignmentFor(date) ? '' : plannedId(date);
  const w = id && !isAsg(id) ? workout(id) : null;
  // No marker when that version is simply this person's everyday default.
  return w && w.variantOf === schedFor(date).workoutId && w.id !== defaultId(w.variantOf) ? String(w.variant || 'alt').slice(0, 3) : '';
}

function programWeek(date = today()) {
  if (!state.startDate) return 1;
  return Math.floor(daysBetween(mondayOf(state.startDate), mondayOf(date)) / 7) + 1;
}
function phaseFor(week) {
  return plan.program.phases.find((p) => week >= p.weeks[0] && week <= p.weeks[1]) || null;
}

// "8-12", "10-15 each arm", "8 each leg", "15-30 seconds"
function parseReps(str) {
  const s = String(str || '');
  const n = (s.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const lo = n[0] || 0, hi = n[1] || lo;
  const unit = /\d\s*(?:s|secs?|seconds?)\b/i.test(s) ? 'sec' : /\d\s*(?:mins?|minutes?)\b/i.test(s) ? 'min' : 'reps';
  const per = (s.match(/(?:each|per) \w+/i) || [''])[0];
  return { lo, hi, unit, per };
}
// "2 minutes", "30 seconds each direction", "10 repetitions"
function parseDur(str) {
  const s = String(str || '');
  const m = s.match(/(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?)\b/i);
  if (!m) return null;
  const secs = Math.round(Number(m[1]) * (/^m/i.test(m[2]) ? 60 : 1));
  if (!secs) return null;
  const side = (s.match(/(?:each|per) (\w+)/i) || [])[1] || '';
  return { secs, sides: side ? 2 : 1, side };
}
const loadLb = (str) => { const m = String(str || '').match(/(\d+(?:\.\d+)?)\s*lb/i); return m ? Number(m[1]) : 0; };
// The weight a set starts on the first time: what the plan names ("20 lb per hand"), or for the
// starter plan, which only says lighter / heavier, the person's own lightest or heaviest weight.
function startWeight(it) {
  const own = state.settings.weights;
  if (it.weight === 'heavy') return own.length ? own[own.length - 1] : 0;
  if (it.weight === 'light') return own.length ? own[0] : 0;
  return loadLb(it.startingLoad);
}
const fmtLb = (w) => String(Math.round(w * 100) / 100);
const fmtClock = (secs) => { secs = Math.max(0, Math.round(secs)); return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`; };

function buildSteps(workoutId, short) {
  const w = workout(workoutId);
  const steps = [];
  if (!w) return steps;
  const warm = short ? w.warmup.slice(0, 1) : w.warmup;
  warm.forEach((it) => steps.push({ kind: 'timed', part: 'Warm-up', exId: it.exerciseId, text: it.duration, dur: parseDur(it.duration) }));
  w.main.forEach((it, i) => {
    if (isWalkItem(it)) {
      steps.push({ kind: 'walk', part: it.exerciseId === WALK_EX ? 'Walk' : 'Cardio', exId: it.exerciseId, item: it, minutes: cardioMinutes(workoutId, it) });
      return;
    }
    const sets = short ? 1 : it.sets;
    for (let n = 1; n <= sets; n++) {
      const r = parseReps(it.reps);
      if (r.unit === 'min') { r.lo *= 60; r.hi *= 60; r.unit = 'sec'; } // timed sets are logged in seconds
      steps.push({ kind: 'set', part: `Exercise ${i + 1} of ${w.main.length}`, exId: it.exerciseId, item: it, set: n, of: sets, r });
    }
  });
  if (!short) w.cooldown.forEach((it) => steps.push({ kind: 'timed', part: 'Cool-down', exId: it.exerciseId, text: it.duration, dur: parseDur(it.duration) }));
  return steps;
}

/* ---------------- Queries over the log ---------------- */

const doneSessions = () => state.sessions.filter((s) => s.status === 'done');
const sessionsOn = (date) => state.sessions.filter((s) => s.date === date);

function weekStats(monday) {
  const end = addDays(monday, 6);
  const list = doneSessions().filter((s) => s.date >= monday && s.date <= end);
  const walks = list.filter((s) => s.walk);
  return {
    strength: list.length - walks.length, walks: walks.length,
    minutes: Math.round(walks.reduce((t, s) => t + ((s.walk && s.walk.minutes) || 0), 0)),
  };
}
function weekTargets() {
  const ids = plan.schedule.map((s) => s.workoutId).filter((id) => id !== 'rest');
  const walks = ids.filter(isWalk).length;
  return { strength: ids.length - walks, walks };
}
function dayStatus(date) {
  const sch = schedFor(date);
  const list = sessionsOn(date);
  if (list.some((s) => s.status === 'done')) return 'done';
  if (sch.workoutId === 'rest') return 'rest';
  if (list.some((s) => s.status === 'skipped')) return 'skipped';
  if (date < today() && state.startDate && date >= state.startDate) return 'missed';
  return 'upcoming';
}
// Only looks at sessions on the same track, so outdoor and standard results never pre-fill each other.
function lastSetFor(exId, setNo, track = '') {
  for (let i = state.sessions.length - 1; i >= 0; i--) {
    if (sTrack(state.sessions[i]) !== track) continue;
    const hit = state.sessions[i].sets.find((t) => t.ex === exId && t.set === setNo) || state.sessions[i].sets.find((t) => t.ex === exId);
    if (hit) return hit;
  }
  return null;
}
// Did every planned set hit the top of its range last time this workout was done in full?
function readyToProgress(workoutId, item) {
  const prev = [...doneSessions()].reverse().find((s) => s.workoutId === workoutId && !s.short);
  if (!prev) return false;
  const r = parseReps(item.reps);
  const sets = prev.sets.filter((t) => t.ex === item.exerciseId);
  if (sets.length < item.sets || !r.hi) return false;
  return sets.every((t) => (r.unit === 'sec' ? t.secs : t.reps) >= r.hi);
}
function bests(sessions = doneSessions()) {
  const out = {};
  for (const s of sessions) {
    for (const t of s.sets) {
      const b = out[t.ex] || (out[t.ex] = { weight: 0, reps: 0, secs: 0 });
      if (t.secs) { if (t.secs > b.secs) b.secs = t.secs; }
      else if (t.reps && (t.weight > b.weight || (t.weight === b.weight && t.reps > b.reps))) { b.weight = t.weight; b.reps = t.reps; }
    }
    if (s.walk && s.walk.minutes) {
      const b = out._walk || (out._walk = { minutes: 0 });
      if (s.walk.minutes > b.minutes) b.minutes = s.walk.minutes;
    }
  }
  return out;
}
function bestText(id, b) {
  if (id === '_walk') return `${b.minutes} min`;
  if (b.secs) return `${b.secs} sec`;
  return `${b.reps} reps${b.weight ? ` @ ${b.weight} lb` : ''}`;
}

/* ---------------- Sound, vibration, wake lock ---------------- */

let audioCtx = null;
function primeAudio() {
  if (audioCtx || !state.settings.sound) return;
  try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* no audio */ }
}
function beep(times = 1) {
  if (state.settings.vibrate && navigator.vibrate) navigator.vibrate(times > 1 ? [200, 120, 200, 120, 400] : 250);
  if (!state.settings.sound || !audioCtx) return;
  try {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    for (let i = 0; i < times; i++) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      const t = audioCtx.currentTime + i * 0.28;
      o.frequency.value = i === times - 1 && times > 1 ? 1175 : 880;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.4, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.connect(g).connect(audioCtx.destination);
      o.start(t); o.stop(t + 0.25);
    }
  } catch (e) { /* ignore */ }
}

let wakeLock = null;
async function setAwake(on) {
  try {
    if (on && state.settings.keepAwake && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { wakeLock = null; }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && playerOpen) setAwake(true);
});

/* ---------------- Layers: modal + player, with Android back ---------------- */

let modalOpen = false, playerOpen = false;
// One browser-history entry per open layer, so Android's back button closes the top one.
// History changes are batched to the end of the current tap, so "close this, open that"
// never races a pending back-navigation.
let depth = 0, ignorePop = 0, syncQueued = false;

function queueSync() {
  if (syncQueued) return;
  syncQueued = true;
  setTimeout(syncHistory, 0);
}
function syncHistory() {
  syncQueued = false;
  if (ignorePop > 0) return; // a back-navigation is still landing; popstate will re-run this
  const want = (playerOpen ? 1 : 0) + (modalOpen ? 1 : 0);
  while (depth < want) { depth++; history.pushState({ lg: depth }, ''); }
  if (depth > want) { const n = depth - want; depth = want; ignorePop++; history.go(-n); }
}

function openModal(html) {
  const m = $('#modal');
  m.innerHTML = `<div class="modal-card">${html}</div>`;
  m.classList.remove('hidden');
  modalOpen = true; queueSync();
}
function closeModal() {
  if (!modalOpen) return;
  modalOpen = false; $('#modal').classList.add('hidden'); $('#modal').innerHTML = '';
  queueSync();
}

function showPlayer() {
  $('#player').classList.remove('hidden');
  playerOpen = true; queueSync();
  setAwake(true);
  renderPlayer();
}
function closePlayer() {
  if (!playerOpen) return;
  playerOpen = false; timer = null;
  $('#player').classList.add('hidden'); $('#player').innerHTML = '';
  setAwake(false); render(); queueSync();
}

// Each entry we push records how many layers deep it is, so after any back-navigation the
// entry we landed on tells us the truth, however taps and navigations were interleaved.
const landedDepth = () => (history.state && history.state.lg) || 0;
window.addEventListener('popstate', () => {
  depth = landedDepth();
  if (ignorePop > 0) { ignorePop--; queueSync(); return; }
  if (modalOpen) closeModal();
  else if (playerOpen) { readWalkInputs(); save(); closePlayer(); }
  queueSync();
});

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2800);
}

/* ---------------- Main views ---------------- */

function setTab(t) {
  tab = t;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  render();
  $('#view').scrollTop = 0;
}

function render() {
  if (!starter) return;
  const v = $('#view');
  // Until a plan is chosen there is no app to navigate: first the tour, then the start screen.
  const touring = !plan && !state.settings.tourDone;
  $('#app').classList.toggle('setup', !plan);
  $('#app').classList.toggle('touring', touring);
  if (touring) {
    v.innerHTML = tourHtml(false);
    const el = $('#tour-slides');
    el.scrollLeft = tourIdx * el.clientWidth;
    tourSync(el);
    return;
  }
  if (!plan) { $('#title').textContent = 'Set up'; $('#top-extra').textContent = ''; v.innerHTML = viewStart(); return; }
  if (tab === 'today') { $('#title').textContent = 'Today'; v.innerHTML = viewToday(); }
  else if (tab === 'plan') { $('#title').textContent = 'Plan'; v.innerHTML = viewPlan(); }
  else { $('#title').textContent = 'Progress'; v.innerHTML = viewProgress(); }
  $('#top-extra').textContent = tab === 'today' ? niceDate(today()) : '';
}

/* ---------------- Welcome and install help ---------------- */

const isStandalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
// Android Chrome hands over its install prompt; keeping it lets the app offer a real Install button.
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; render(); });
window.addEventListener('appinstalled', () => { installEvt = null; render(); });

function installCard(first) {
  if (isStandalone() || state.settings.hideInstall) return '';
  return `<div class="card"><h3>${first ? 'First, put it on your Home screen' : 'Put it on your Home screen'}</h3>
    <p>Installed, it opens like any other app, works without signal and keeps your log safe.${first ? ' On an iPhone, do this before you set up: the Home screen app keeps its own data.' : ''}</p>
    <div class="btn-row"><button class="btn${first ? '' : ' primary'}" data-act="install">${installEvt ? 'Install' : 'Show me how'}</button><button class="btn" data-act="install-hide">Not now</button></div></div>`;
}

function openInstallHelp() {
  openModal(`<h2>Add it to your Home screen</h2>
    <h4>iPhone or iPad</h4><ol><li>Open this page in Safari.</li><li>Tap the Share button (the square with an arrow).</li><li>Scroll down, tap "Add to Home Screen", then "Add".</li></ol>
    <h4>Android</h4><ol><li>Open this page in Chrome.</li><li>Tap the ⋮ menu, then "Add to Home screen".</li><li>Choose "Install". If it only offers a shortcut, reload the page, wait ten seconds and try again.</li></ol>
    <p>Then open the app from its new icon and set up there.</p>
    <div class="stack"><button class="btn primary block" data-act="close-modal">Got it</button></div>`);
}

/* ---------------- First run: the tour, then the start screen ---------------- */

// Line drawings for the tour, drawn in the accent colour.
const TOUR_ART = {
  app: '<svg viewBox="0 0 96 96" aria-hidden="true"><rect x="29" y="9" width="38" height="78" rx="9"/><path d="M39 36l6 6 12-13M39 56h18M39 67h11"/></svg>',
  chat: '<svg viewBox="0 0 96 96" aria-hidden="true"><path d="M17 20h62a7 7 0 0 1 7 7v33a7 7 0 0 1-7 7H45L29 81V67H17a7 7 0 0 1-7-7V27a7 7 0 0 1 7-7z"/><path class="dots" d="M32 44h.1M48 44h.1M64 44h.1"/></svg>',
  loop: '<svg viewBox="0 0 96 96" aria-hidden="true"><path d="M19 43a30 30 0 0 1 53-13M77 53a30 30 0 0 1-53 13"/><path d="M74 12v19H55M22 84V65h19"/></svg>',
  note: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="36"/><path d="M48 44v23"/><path class="dots" d="M48 30h.1"/></svg>',
};

// Four swipes: what it is, who writes the workouts, how the two stay in step, and the fine print.
const TOUR = [
  { art: 'app', title: 'The Long Game',
    html: '<p>Your workout plan, step-by-step timers and a progress log, on your phone.</p><p>Free. No ads, no account, and nothing you log leaves this phone.</p>' },
  { art: 'chat', title: 'You bring the coach',
    html: "<p>The app doesn't write workouts. An AI chat assistant does: any one you like to use.</p><p>It asks about your goals, your week and your equipment, then writes a plan around you. The app runs that plan.</p>" },
  { art: 'loop', title: 'Keep it in the loop',
    html: '<ol class="tour-loop"><li><b>Train.</b> The app walks you through each workout.</li><li><b>Copy your report.</b> One tap when you finish.</li><li><b>Paste it to your assistant.</b> It sees how things went.</li><li><b>Paste its reply back.</b> A new workout, or a plan that grows with you.</li></ol>' },
  { art: 'note', title: 'Good to know',
    html: '<p><b>Free and homemade.</b> Not a company product: no support line and nothing to buy.</p><p><b>Not medical advice.</b> If you have a health condition or an injury, check with a doctor before you start.</p><p><b>Private.</b> The app sends nothing anywhere. What you tell your assistant is between you and it.</p>' },
];

let tourIdx = 0; // the slide showing, so a redraw of the screen doesn't jump back to the first

function tourHtml(inModal) {
  return `<div class="tour${inModal ? ' in-modal' : ''}">
    <div class="tour-slides" id="tour-slides" tabindex="0" aria-label="How The Long Game works">${TOUR.map((s, i) => `<section class="tour-slide" aria-label="${i + 1} of ${TOUR.length}">
      <div class="tour-art">${TOUR_ART[s.art]}</div><h2>${s.title}</h2>${s.html}</section>`).join('')}</div>
    <div class="tour-dots" aria-hidden="true">${TOUR.map(() => '<i></i>').join('')}</div>
    <div class="tour-nav"><button class="btn skip" data-act="tour-skip">${inModal ? 'Close' : 'Skip'}</button>
    <button class="btn primary" data-act="tour-next" data-end="${inModal ? 'Done' : 'Get started'}">Next</button></div></div>`;
}

// Dots and the button follow the slide on screen, however it got there (a swipe, a tap, the keyboard).
function tourSync(el) {
  const i = clamp(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)), 0, TOUR.length - 1);
  const last = i === TOUR.length - 1;
  tourIdx = i;
  const root = el.closest('.tour');
  root.querySelectorAll('.tour-dots i').forEach((d, k) => d.classList.toggle('on', k === i));
  const next = root.querySelector('[data-act=tour-next]');
  next.textContent = last ? next.dataset.end : 'Next';
  root.querySelector('[data-act=tour-skip]').style.visibility = last ? 'hidden' : '';
}
// Scroll events don't bubble, so they are caught on the way down.
document.addEventListener('scroll', (e) => { if (e.target && e.target.id === 'tour-slides') tourSync(e.target); }, { capture: true, passive: true });

function tourNext() {
  const el = $('#tour-slides');
  const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
  if (i >= TOUR.length - 1) { tourEnd(); return; }
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollTo({ left: (i + 1) * el.clientWidth, behavior: calm ? 'auto' : 'smooth' });
}

function tourEnd() {
  tourIdx = 0;
  if (modalOpen) { closeModal(); return; } // opened from Settings: nothing to record
  state.settings.tourDone = true;
  save(); render();
  $('#view').scrollTop = 0;
}

function openTour() {
  tourIdx = 0;
  openModal(tourHtml(true));
  tourSync($('#tour-slides'));
}

function viewStart() {
  return `<div class="card hero welcome"><div class="kicker">Welcome</div><h2>Let's get you a plan</h2>
      <p>About ten minutes, most of it chatting with your assistant.</p></div>
    ${installCard(true)}
    <div class="card"><h3>Your plan, written for you</h3>
      <p>The app gives you a briefing to paste into any AI chat assistant. It asks you a few questions and writes your plan, and you paste the plan back here.</p>
      <button class="btn primary block" data-act="coach">Set up with your assistant</button></div>
    <p class="tiny"><a href="#" data-act="plan-starter">Just trying it out? Start with a ready-made plan</a></p>
    <p class="tiny"><a href="#" data-act="import">Moving from another phone? Restore a backup file</a></p>
    <p class="tiny"><a href="#" data-act="tour-again">See the tour again</a></p>
    <p class="tiny">General fitness information, not medical advice. If you have a health condition or an injury, check with a doctor before you start.</p>`;
}

/* ---------------- Today, Plan, Progress ---------------- */

function viewToday() {
  const t = today();
  const week = programWeek(t);
  const ph = phaseFor(week);
  const sch = schedFor(t);
  const asg = assignmentFor(t);
  // Order of priority: a workout added for today, then the version picked for today, then the schedule.
  const w = asg ? workout('asg:' + asg.id) : workout(plannedId(t));
  const vers = asg ? [] : versionsOf(sch.workoutId);
  const todays = sessionsOn(t);
  const done = todays.filter((s) => s.status === 'done');
  const skipped = todays.some((s) => s.status === 'skipped');
  const a = state.active;
  const cw = cardioWords();
  let h = installCard(false);

  const len = plan.program.lengthWeeks;
  h += `<div class="phase"><span><b>${week > len ? `Week ${week}` : `Week ${week} of ${len}`}</b>${ph ? ` · ${esc(ph.name)}` : ''}</span><span>${esc(plan.program.name)}</span></div>`;
  if (week > len) {
    h += `<div class="banner tip"><span>You've finished the ${len}-week block. The schedule keeps running — a good time to review your results and plan the next phase.</span></div>`;
  }

  // 1. What am I supposed to do today?
  if (a) {
    const steps = buildSteps(a.workoutId, a.short);
    h += `<div class="card hero"><div class="kicker">In progress</div><h2>${esc(wName(a.workoutId))}</h2>
      <div class="meta">${versionOf(a.workoutId) ? esc(versionOf(a.workoutId)) + ' · ' : ''}Step ${Math.min(a.idx + 1, steps.length)} of ${steps.length}${a.short ? ' · short version' : ''}</div>
      <div class="stack"><button class="btn primary big block" data-act="resume">Resume workout</button>
      <button class="btn danger block" data-act="discard">Discard this session</button></div></div>`;
  } else if (done.length) {
    const s = done[done.length - 1];
    h += `<div class="card hero done"><span class="done-pill">✓ Done today</span><h2>${esc(sName(s))}</h2>
      <div class="meta">${esc(sessionLine(s))}</div>
      <button class="btn block" data-act="pick">Do another session</button></div>`;
  } else if (!w) {
    h += `<div class="card hero done"><div class="kicker">Today</div><h2>Rest day</h2>
      <p>${esc(plan.nonWorkout.restDayGuidance)}</p>
      <button class="btn block" data-act="pick">Do an optional session</button></div>`;
  } else {
    const mins = minsText(w);
    const meta = [mins ? `About ${mins} min` : '', !asg && sch.timeOfDay ? sch.timeOfDay : ''].filter(Boolean).join(' · ');
    h += `<div class="card hero">${skipped ? '<span class="skip-pill">Skipped</span>' : `<div class="kicker">${asg ? 'Added for today' : 'Today'}</div>`}
      <h2>${esc(w.name)}</h2>
      <div class="meta">${esc(meta)}</div>${asg && asg.note ? `<p>${esc(asg.note)}</p>` : ''}
      ${vers.length > 1 ? `<div class="version"><div class="version-head"><span>Version (today only)</span>
        <button class="btn small" data-act="preview" data-id="${esc(w.id)}">Preview</button></div>${versionSelect(t)}</div>` : ''}
      <div class="stack">
        <button class="btn primary big block" data-act="start" data-id="${esc(w.id)}">Start today's workout</button>
        <div class="btn-row">
          <button class="btn" data-act="start-short" data-id="${esc(w.id)}">Short on time</button>
          ${skipped ? '' : '<button class="btn" data-act="skip" data-id="' + esc(w.id) + '">Skip today</button>'}
        </div>
      </div></div>`;
  }

  if (!a) h += '<button class="btn block" data-act="coach" style="margin-bottom:12px">Your assistant</button>';

  // This week
  const mon = mondayOf(t);
  h += '<div class="section-label">This week</div><div class="card"><div class="week">';
  let missed = 0;
  for (let i = 0; i < 7; i++) {
    const d = addDays(mon, i);
    const st = dayStatus(d);
    if (st === 'missed') missed++;
    const mark = { done: '✓', missed: '✕', skipped: '–', rest: '·', upcoming: '' }[st];
    const tag = dayVersionTag(d);
    h += `<div class="day ${st}${d === t ? ' today' : ''}"><div class="dn">${DAYS[i]}</div><div class="dw">${esc(shortName(schedFor(d).workoutId))}${tag ? `<sup>${esc(tag)}</sup>` : ''}</div><div class="ds">${mark}</div></div>`;
  }
  h += '</div></div>';
  if (missed) h += `<div class="banner"><span>Missed a session this week? That's fine — pick up with today's plan. Don't double up to make up for it.</span></div>`;

  // 2. How am I progressing?
  const ws = weekStats(mon), wt = weekTargets();
  // A plan with no walks or cardio in it doesn't get empty walk boxes.
  const cardio = wt.walks || ws.walks;
  h += `<div class="section-label">How it's going</div><div class="card"><div class="stat-row">
    ${wt.strength || ws.strength || !cardio ? `<div class="stat"><b>${ws.strength}/${wt.strength}</b><span>Strength</span></div>` : ''}
    ${cardio ? `<div class="stat"><b>${ws.walks}/${wt.walks}</b><span>${cw.many}</span></div>
    <div class="stat"><b>${ws.minutes}</b><span>${cw.min}</span></div>` : ''}</div>`;
  const wk = weeklyAvg('bodyWeight');
  if (wk.length) {
    const first = wk[0].v, last = wk[wk.length - 1].v, diff = Math.round((last - first) * 10) / 10;
    h += `<p style="margin-top:12px">Weight (weekly average): <b style="color:var(--text)">${last} lb</b>${wk.length > 1 ? ` · ${diff > 0 ? '+' : ''}${diff} lb since you started logging` : ''}</p>`;
  } else {
    h += `<p style="margin-top:12px">No weigh-ins yet. <a href="#" data-act="checkin">Add a check-in</a> to start your trend.</p>`;
  }
  h += '</div>';

  // 3. What's coming up next?
  let next = null;
  for (let i = 1; i <= 7 && !next; i++) {
    const d = addDays(t, i);
    const s = schedFor(d);
    if (s.workoutId !== 'rest') next = { d, s };
  }
  if (next) {
    h += `<div class="section-label">Coming up</div><div class="row"><div class="main"><div class="name">${esc(wName(plannedId(next.d)))}</div>
      <div class="sub">${esc(niceDate(next.d))}${next.s.timeOfDay ? ` · ${esc(next.s.timeOfDay)}` : ''}</div></div></div>`;
  }
  h += `<p class="tiny">${esc(plan.nonWorkout.programPhilosophy || '')}</p>`;
  return h;
}

function sessionLine(s) {
  if (s.status === 'skipped') return 'Skipped';
  const bits = [];
  if (sVersion(s)) bits.push(sVersion(s));
  if (s.walk && s.walk.minutes) bits.push(`${s.walk.minutes} min${s.walk.miles ? `, ${s.walk.miles} mi` : ''}`);
  if (s.sets.length) bits.push(`${s.sets.length} sets`);
  if (s.short) bits.push('short version');
  if (s.difficulty) bits.push({ easy: 'felt easy', right: 'felt about right', hard: 'felt hard' }[s.difficulty]);
  return bits.join(' · ') || 'Completed';
}

function viewPlan() {
  const p = plan.program;
  let h = '<div class="section-label">Weekly schedule</div><div class="list">';
  let anyVersions = false;
  for (const s of plan.schedule) {
    // Days whose workout has another version get a picker for the next time that day comes up.
    let pick = '';
    if (versionsOf(s.workoutId).length > 1) {
      anyVersions = true;
      const d = nextDate(s.day);
      const when = d === today() ? 'Today' : niceDate(d);
      if (assignmentFor(d)) pick = `<div class="sub">${esc(when)}: an added workout takes this day</div>`;
      else if (state.active && state.active.date === d) pick = `<div class="sub">${esc(when)}: session in progress</div>`;
      else pick = `<label class="pick"><span>Version for ${esc(d === today() ? 'today' : when)}</span>${versionSelect(d)}</label>`;
    }
    h += `<div class="row"><div class="tag">${esc(s.day)}</div><div class="main"><div class="name">${esc(wName(s.workoutId))}</div>
      ${s.timeOfDay ? `<div class="sub">${esc(s.timeOfDay)}</div>` : ''}${pick}</div></div>`;
  }
  h += '</div>';
  if (anyVersions) h += '<p class="tiny" style="margin-top:10px;text-align:left">Choosing a version changes that one day only. Every other week stays on the regular schedule, and either version counts as the day\'s strength session.</p>';
  const asgs = [...state.assignments].sort((x, y) => y.date.localeCompare(x.date) || y.addedAt - x.addedAt).slice(0, 12);
  h += '<div class="section-label">Added workouts</div><div class="list">';
  h += asgs.map((x) => `<button class="row" data-act="preview" data-id="asg:${esc(x.id)}"><div class="main"><div class="name">${esc(x.name)}</div>
      <div class="sub">${esc(niceDate(x.date))} · ${x.main.length} exercise${x.main.length > 1 ? 's' : ''}</div></div><span class="chev">›</span></button>`).join('');
  h += '<button class="btn block" data-act="coach">Paste a workout from your assistant</button>';
  h += '</div><div class="section-label">Workouts</div><div class="list">';
  for (const w of plan.workouts) {
    h += `<button class="row" data-act="preview" data-id="${esc(w.id)}"><div class="main"><div class="name">${esc(w.name)}</div>
      <div class="sub">${versionOf(w.id) ? esc(versionOf(w.id)) + ' · ' : ''}${w.main.length} exercise${w.main.length > 1 ? 's' : ''} · about ${esc(minsText(w))} min</div></div><span class="chev">›</span></button>`;
  }
  h += `</div><div class="section-label">The program</div>
    <div class="row"><div class="main"><div class="name">${esc(p.name)}</div><div class="sub">${state.planSource === 'custom' ? 'Your own plan' : 'Ready-made plan'} · ${p.lengthWeeks} weeks</div></div>
    <button class="btn small" data-act="plan-menu">Change</button></div><div style="height:8px"></div>`;
  // Every part of a plan below is optional, so a short plan shows a short list.
  const ul = (arr) => `<ul>${arr.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`;
  const fold = (title, inner) => `<details class="card"><summary>${title}</summary><div class="inner">${inner}</div></details>`;
  if (p.goal || p.phases.length) h += fold(p.phases.length ? 'Goal and phases' : 'Goal', `${p.goal ? `<p>${esc(p.goal)}</p>` : ''}
    ${p.phases.map((f) => `<p><b style="color:var(--text)">${f.weeks[0] === f.weeks[1] ? `Week ${f.weeks[0]}` : `Weeks ${f.weeks[0]}–${f.weeks[1]}`}: ${esc(f.name)}.</b> ${esc(f.focus)}</p>`).join('')}`);
  if (p.equipment.length) h += fold('What you need', ul(p.equipment));
  if (p.progressionRules.length || p.deloadRule) h += fold('How to progress', `${p.progressionRules.length ? ul(p.progressionRules) : ''}
    ${p.deloadRule ? `<p><b style="color:var(--text)">If you're worn down:</b> ${esc(p.deloadRule)}</p>` : ''}`);
  if (p.outdoorNotes.length) h += fold('Outdoor workouts', ul(p.outdoorNotes));
  if (p.safetyNotes.length) h += fold('Safety', ul(p.safetyNotes));
  const nw = plan.nonWorkout, nn = nw.nutritionNotes;
  if (nw.dailyHabits.length) h += fold('Daily habits', ul(nw.dailyHabits));
  if (nn && typeof nn === 'object') {
    const pr = nn.proteinTargetGramsPerDay;
    h += fold('Nutrition notes', `${nn.approach ? `<p>${esc(nn.approach)}</p>` : ''}
      ${pr ? `<p>Protein: ${pr.minimum}–${pr.maximum} g a day.</p>` : ''}${nn.weightLossPace ? `<p>Pace: ${esc(nn.weightLossPace)}</p>` : ''}
      ${nn.guidelines.length ? ul(nn.guidelines) : ''}${nn.medicalNote ? `<p>${esc(nn.medicalNote)}</p>` : ''}`);
  } else if (nn) h += fold('Nutrition notes', `<p>${esc(nn)}</p>`);
  h += fold('Rest days', `<p>${esc(nw.restDayGuidance)}</p>`);
  h += '<div class="section-label">Exercise library</div><div class="list">';
  for (const e of planExercises().sort((a, b) => a.name.localeCompare(b.name))) {
    h += `<button class="row" data-act="howto" data-id="${esc(e.id)}"><div class="main"><div class="name">${esc(e.name)}</div>
      <div class="sub">${esc((e.muscles || []).join(', '))}</div></div><span class="chev">›</span></button>`;
  }
  return h + '</div>';
}

// The exercises this plan uses or defines (built-in ones it never touches stay out of its library list).
function planExercises() {
  const ids = new Set(plan.exercises.map((e) => e.id));
  for (const w of plan.workouts) for (const part of [w.warmup, w.main, w.cooldown]) for (const it of part) ids.add(it.exerciseId);
  return [...ids].map(ex);
}

function weeklyAvg(key) {
  const groups = {};
  for (const e of state.entries) if (e[key] != null) (groups[mondayOf(e.date)] = groups[mondayOf(e.date)] || []).push(e[key]);
  return Object.keys(groups).sort().map((m) => ({ label: shortDate(m), v: Math.round((groups[m].reduce((a, b) => a + b, 0) / groups[m].length) * 10) / 10 }));
}

function lineChart(pts, goal) {
  const W = 340, H = 150, L = 36, R = 12, T = 14, B = 24;
  const vals = pts.map((p) => p.v).concat(goal != null ? [goal] : []);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(1, (hi - lo) * 0.15); lo -= pad; hi += pad;
  const x = (i) => (pts.length === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (pts.length - 1));
  const y = (v) => T + ((hi - v) * (H - T - B)) / (hi - lo);
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">`;
  for (const v of [lo + pad, hi - pad]) s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v * 10) / 10}</text>`;
  if (goal != null) s += `<line class="goal" x1="${L}" x2="${W - R}" y1="${y(goal)}" y2="${y(goal)}"/>`;
  if (pts.length > 1) s += `<polyline class="ln" points="${pts.map((p, i) => `${x(i)},${y(p.v)}`).join(' ')}"/>`;
  const every = Math.ceil(pts.length / 6);
  pts.forEach((p, i) => {
    s += `<circle class="dot" cx="${x(i)}" cy="${y(p.v)}" r="4"/>`;
    if (i % every === 0 || i === pts.length - 1) s += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(p.label)}</text>`;
  });
  return s + '</svg>';
}
function barChart(pts) {
  const W = 340, H = 140, L = 8, R = 8, T = 18, B = 24;
  const hi = Math.max(1, ...pts.map((p) => p.v));
  const bw = (W - L - R) / pts.length;
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">`;
  pts.forEach((p, i) => {
    const h = ((H - T - B) * p.v) / hi, x = L + i * bw + bw * 0.15;
    s += `<rect class="barf" x="${x}" y="${H - B - h}" width="${bw * 0.7}" height="${Math.max(h, 1)}" rx="4"/>`;
    s += `<text class="val" x="${x + bw * 0.35}" y="${H - B - h - 5}" text-anchor="middle">${p.v || ''}</text>`;
    s += `<text x="${x + bw * 0.35}" y="${H - 6}" text-anchor="middle">${esc(p.label)}</text>`;
  });
  return s + '</svg>';
}

function viewProgress() {
  let h = '<button class="btn primary block" data-act="checkin" style="margin-bottom:12px">Add a check-in</button>';
  const cw = cardioWords();
  const milestone = state.settings.goalWeight;
  const wt = weeklyAvg('bodyWeight');
  h += '<div class="card"><h3>Body weight</h3>';
  h += wt.length ? `<p>Weekly averages, so day-to-day swings don't mislead.${milestone ? ` Dashed line: the goal weight you set (${fmtLb(milestone)} lb).` : ''}</p>${lineChart(wt, milestone)}`
    : '<p>Tracking weight is optional. Add a check-in with your weight to start the chart. Weekly averages are shown, not single days.</p>';
  h += '</div>';
  const waist = weeklyAvg('waist');
  h += `<div class="card"><h3>Waist</h3>${waist.length ? lineChart(waist) : '<p>No waist measurements yet.</p>'}</div>`;

  const mon = mondayOf(today());
  const weeks = [];
  for (let i = 7; i >= 0; i--) {
    const m = addDays(mon, -7 * i);
    // Weeks before the program began only show if something was logged in them.
    const st = weekStats(m);
    if (m < mondayOf(state.startDate || today()) && !(st.strength || st.walks)) continue;
    weeks.push({ m, ...st });
  }
  const tg = weekTargets();
  const cardio = tg.walks || weeks.some((w) => w.walks);
  if (cardio) h += `<div class="card"><h3>${cw.chart}</h3>${weeks.some((w) => w.minutes) ? barChart(weeks.map((w) => ({ label: shortDate(w.m), v: w.minutes }))) : `<p>${cw.none}</p>`}</div>`;
  if (weeks.length) {
    h += '<div class="card"><h3>Sessions per week</h3>';
    h += [...weeks].reverse().map((w) => `<p style="margin:0 0 4px">Week of ${shortDate(w.m)}: <b style="color:var(--text)">${w.strength}/${tg.strength}</b> strength${cardio ? ` · <b style="color:var(--text)">${w.walks}/${tg.walks}</b> ${cw.lower}` : ''}</p>`).join('');
    h += '</div>';
  }

  const b = bests();
  const ids = Object.keys(b);
  h += '<div class="section-label">Personal bests</div>';
  if (!ids.length) h += `<div class="card"><p>Your best sets, holds and ${cw.lower} will show up here.</p></div>`;
  else {
    h += '<div class="list">' + ids.map((id) => `<div class="row"><div class="main"><div class="name">${esc(id === '_walk' ? cw.best : ex(id).name)}</div></div><b class="pb">${esc(bestText(id, b[id]))}</b></div>`).join('') + '</div>';
  }

  h += '<div class="section-label">History</div>';
  const hist = [...state.sessions].sort((a, b2) => (b2.date + (b2.end || 0)).localeCompare(a.date + (a.end || 0)));
  if (!hist.length) h += '<div class="card"><p>Finished and skipped sessions will be listed here.</p></div>';
  else {
    h += '<div class="list">' + hist.slice(0, 60).map((s) => `<button class="row" data-act="session" data-id="${esc(s.id)}"><div class="main">
      <div class="name">${esc(sName(s))}</div><div class="sub">${esc(niceDate(s.date))} · ${esc(sessionLine(s))}</div></div><span class="chev">›</span></button>`).join('') + '</div>';
  }

  const ents = [...state.entries].sort((a, b2) => b2.date.localeCompare(a.date));
  if (ents.length) {
    h += '<div class="section-label">Check-ins</div><div class="list">' + ents.slice(0, 40).map((e) => {
      const bits = ENTRY_FIELDS.filter((f) => e[f[0]] != null).map((f) => `${f[1].replace(' (1–5)', '')} ${e[f[0]]}${f[2] ? ' ' + f[2] : ''}`);
      return `<button class="row" data-act="checkin" data-id="${esc(e.id)}"><div class="main"><div class="name">${esc(niceDate(e.date))}</div>
        <div class="sub">${esc(bits.join(' · ') || e.notes)}</div></div><span class="chev">›</span></button>`;
    }).join('') + '</div>';
  }
  return h;
}

/* ---------------- Modals ---------------- */

function howtoHtml(e) {
  const list = (arr, tag = 'ul') => (arr && arr.length ? `<${tag}>${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</${tag}>` : '');
  const sec = (title, html) => (html ? `<h4>${title}</h4>${html}` : '');
  const about = [e.equipment, (e.muscles || []).join(', ')].filter(Boolean).join(' · ');
  const body = sec('How to do it', list(e.steps, 'ol')) + sec('Form cues', list(e.formCues)) + sec('Common mistakes', list(e.commonMistakes));
  return `<h2>${esc(e.name)}</h2>${about ? `<p>${esc(about)}</p>` : ''}
    ${body || '<p>This exercise came without instructions. The demo video search below is a good place to start.</p>'}
    ${e.easier ? `<h4>Make it easier</h4><p>${esc(e.easier)}</p>` : ''}
    ${e.harder ? `<h4>Make it harder</h4><p>${esc(e.harder)}</p>` : ''}
    ${e.substitute ? `<h4>Swap it for</h4><p>${esc(e.substitute)}</p>` : ''}
    <div class="stack">
      <a class="btn block" target="_blank" rel="noopener" href="https://www.youtube.com/results?search_query=${encodeURIComponent(e.videoSearch || `${e.name} proper form`)}">Find a demo video</a>
      <button class="btn primary block" data-act="close-modal">Got it</button></div>`;
}

function workoutMinutes(w) {
  const walk = w.main.find(isWalkItem);
  // A workout that is only a walk (or other cardio) takes as long as that walk; anything else goes by its estimate.
  if (!walk || w.main.length > 1) return w.estMinutes || null;
  return cardioMinutes(w.id, walk);
}
// "25–30" when the plan gives a range, otherwise the single estimate.
function minsText(w) { return !w.main.some(isWalkItem) && w.estRange ? w.estRange : workoutMinutes(w); }

function openPreview(id) {
  const w = workout(id);
  if (!w) return;
  const vers = versionsOf(id);
  // Loads are listed for anything written for this person (their own plan, an added workout); the starter plan only says lighter / heavier.
  const loads = isAsg(id) || state.planSource === 'custom';
  const line = (it) => `<li>${esc(ex(it.exerciseId).name)} — ${it.sets ? (isWalkItem(it) ? cardioMinutes(id, it) + ' minutes' : `${it.sets} × ${esc(it.reps)}${loads && it.startingLoad && !/^bodyweight$/i.test(it.startingLoad) ? ` · ${esc(it.startingLoad)}` : ''}`) : esc(it.duration)}</li>`;
  const part = (title, arr) => (arr.length ? `<h4>${title}</h4><ul>${arr.map(line).join('')}</ul>` : '');
  openModal(`<h2>${esc(w.name)}</h2>${isAsg(id) ? `<p>Added for ${esc(niceDate(w.date))}${w.note ? ` · ${esc(w.note)}` : ''}</p>` : ''}
    ${vers.length > 1 ? `<p><b style="color:var(--text)">${esc(versionLabel(w))}</b>${minsText(w) ? ` · about ${esc(minsText(w))} min` : ''}</p>` : ''}
    ${!isAsg(id) && w.note ? `<p>${esc(w.note)}</p>` : ''}
    ${part('Warm-up', w.warmup)}${part('Main', w.main)}${part('Cool-down', w.cooldown)}
    <div class="stack"><button class="btn primary block" data-act="start" data-id="${esc(id)}">Start this workout</button>
    <button class="btn block" data-act="start-short" data-id="${esc(id)}">Short version</button>
    ${vers.filter((v) => v.id !== w.id).map((v) => `<button class="btn block" data-act="preview" data-id="${esc(v.id)}">See the ${esc(versionLabel(v))} version</button>`).join('')}
    ${isAsg(id) ? `<button class="btn danger block" data-act="assign-delete" data-id="${esc(id)}">Remove this workout</button>` : ''}
    <button class="btn block" data-act="close-modal">Close</button></div>`);
}

function openPick() {
  openModal(`<h2>Pick a session</h2><p>Extra sessions are optional. Don't double up to make up for a missed day.</p>
    <div class="stack">${plan.workouts.map((w) => `<button class="btn block" data-act="start" data-id="${esc(w.id)}">${esc(w.name)}</button>`).join('')}
    <button class="btn block" data-act="close-modal">Cancel</button></div>`);
}

function openSession(id) {
  const s = state.sessions.find((x) => x.id === id);
  if (!s) return;
  const byEx = {};
  s.sets.forEach((t) => (byEx[t.ex] = byEx[t.ex] || []).push(t));
  const rows = Object.keys(byEx).map((k) => `<li><b>${esc(ex(k).name)}:</b> ${byEx[k].map((t) => (t.secs ? `${t.secs}s` : `${t.reps}${t.weight ? `@${t.weight}` : ''}`)).join(', ')}</li>`).join('');
  openModal(`<h2>${esc(sName(s))}</h2><p>${esc(niceDate(s.date))} · ${esc(sessionLine(s))}${s.start && s.end ? ` · ${Math.max(1, Math.round((s.end - s.start) / 60000))} min total` : ''}</p>
    ${rows ? `<ul>${rows}</ul>` : ''}${s.notes ? `<h4>Notes</h4><p>${esc(s.notes)}</p>` : ''}
    <div class="stack">${s.status === 'done' ? `<button class="btn block" data-act="copy-report" data-id="${esc(s.id)}">Copy report</button>` : ''}
    <button class="btn block" data-act="close-modal">Close</button>
    <button class="btn danger block" data-act="delete-session" data-id="${esc(s.id)}">Delete this entry</button></div>`);
}

function openCheckin(id) {
  const e = state.entries.find((x) => x.id === id) || { id: '', date: today(), notes: '' };
  const fld = (f) => `<label class="field"><span>${f[1]}${f[2] ? ` (${f[2]})` : ''}</span><input type="number" inputmode="decimal" step="any" min="0" name="${f[0]}" value="${e[f[0]] ?? ''}"></label>`;
  const grp = (g) => ENTRY_FIELDS.filter((f) => f[3] === g).map(fld).join('');
  openModal(`<h2>${e.id ? 'Edit check-in' : 'Check-in'}</h2><p>Fill in only what you measured. Blank fields are left blank.</p>
    <form id="checkin-form" data-id="${esc(e.id)}">
    <label class="field"><span>Date</span><input type="date" name="date" value="${esc(e.date)}" max="${today()}"></label>
    <div class="grid2">${grp('main')}</div>
    <h4>Every two weeks</h4><div class="grid2">${grp('biweekly')}</div>
    <h4>This week</h4><div class="grid2">${grp('week')}</div>
    <label class="field"><span>Notes</span><textarea name="notes" maxlength="1000">${esc(e.notes)}</textarea></label>
    </form>
    <div class="stack"><button class="btn primary block" data-act="save-checkin">Save</button>
    ${e.id ? `<button class="btn danger block" data-act="delete-checkin" data-id="${esc(e.id)}">Delete</button>` : ''}
    <button class="btn block" data-act="close-modal">Cancel</button></div>`);
}

function saveCheckin() {
  const f = $('#checkin-form');
  const o = { id: f.dataset.id || uid(), date: isYmd(f.date.value) ? f.date.value : today(), notes: f.notes.value.trim() };
  let any = !!o.notes;
  for (const [k] of ENTRY_FIELDS) { o[k] = num(f[k].value); if (o[k] != null && o[k] >= 0) any = true; else o[k] = null; }
  if (o.energy != null) o.energy = clamp(Math.round(o.energy), 1, 5);
  if (!any) { toast('Enter at least one measurement'); return; }
  const i = state.entries.findIndex((x) => x.id === o.id);
  if (i >= 0) state.entries[i] = o; else state.entries.push(o);
  save(); closeModal(); render(); toast('Check-in saved');
}

function openSettings() {
  const s = state.settings;
  const sw = (k, label) => `<label class="switch-row"><input type="checkbox" data-set="${k}" ${s[k] ? 'checked' : ''}><span>${label}</span></label>`;
  openModal(`<h2>Settings</h2>
    <h4>Plan</h4>
    <div class="row" style="margin-bottom:14px"><div class="main"><div class="name">${esc(plan.program.name)}</div><div class="sub">${state.planSource === 'custom' ? 'Your own plan' : 'Ready-made plan'}</div></div>
    <button class="btn small" data-act="plan-menu">Change</button></div>
    <label class="field"><span>Program start date (week 1)</span><input type="date" id="set-start" value="${esc(state.startDate || today())}"></label>
    ${usesWalkSetting() ? `<label class="field"><span>Walk length (minutes)</span><input type="number" inputmode="numeric" id="set-walk" min="5" max="120" step="1" value="${s.walkTarget}"></label>` : ''}
    <label class="field"><span>Weights I have, in lb, separated by commas. Leave blank for a gym or adjustable weights.</span><input type="text" inputmode="text" id="set-db" placeholder="10, 20" value="${esc(s.weights.join(', '))}"></label>
    <label class="field"><span>Goal weight in lb (optional, shown on the weight chart)</span><input type="number" inputmode="decimal" id="set-goal" min="0" max="1500" step="any" value="${s.goalWeight ?? ''}"></label>
    ${hasBodyweightVersions() ? sw('preferBodyweight', 'Use the no-weights version of workouts by default') : ''}
    ${sw('sound', 'Timer sounds')}${sw('vibrate', 'Timer vibration')}${sw('keepAwake', 'Keep screen on during workouts')}
    <h4>Backup</h4><p>Your plan and log live only on this phone. Save a backup file now and then and keep it somewhere safe, like your cloud drive or an email to yourself.</p>
    <div class="stack"><button class="btn block" data-act="export">Save backup file</button>
    <button class="btn block" data-act="import">Restore from backup file</button>
    <button class="btn block" data-act="tour-open">How it works</button>
    <button class="btn block" data-act="share">Share this app</button>
    <button class="btn primary block" data-act="save-settings">Done</button>
    <button class="btn danger block" data-act="erase">Erase everything on this phone</button></div>
    <p class="tiny">The Long Game v${APP_VERSION} · ${state.sessions.length} sessions · ${state.entries.length} check-ins<br>No account, no ads, no tracking. Nothing leaves this phone.</p>`);
}

function saveSettings() {
  const sd = $('#set-start').value;
  // Only a date the person actually chose starts the program; just opening Settings doesn't.
  if (isYmd(sd) && (state.startDate || sd !== today())) state.startDate = sd;
  const wt = $('#set-walk') ? num($('#set-walk').value) : null;
  if (wt) state.settings.walkTarget = clamp(Math.round(wt), 5, 120);
  state.settings.weights = weightList($('#set-db').value.split(/[,;\s]+/).filter(Boolean));
  const goal = num($('#set-goal').value);
  state.settings.goalWeight = goal > 0 ? clamp(goal, 1, 1500) : null;
  document.querySelectorAll('[data-set]').forEach((c) => { state.settings[c.dataset.set] = c.checked; });
  save(); closeModal(); render();
}

function exportBackup() {
  // A plan the person loaded travels with the backup, so a new phone gets the plan and the log together.
  const data = JSON.stringify({ app: 'longgame', edition: 'public', version: APP_VERSION, exportedAt: new Date().toISOString(), data: state, plan: state.planSource === 'custom' ? customPlan : null }, null, 2);
  const name = `longgame-backup-${today()}.json`;
  const file = new File([data], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: 'The Long Game backup' }).catch(() => {});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Backup file saved');
}

$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || parsed.app !== 'longgame' || !parsed.data) throw new Error('not a backup');
    const next = sanitize(parsed.data);
    const backupPlan = parsed.plan ? cleanPlan(parsed.plan).plan || null : null;
    // A backup that was on its own plan is no use without that plan: fall back to choosing one, log intact.
    if (next.planSource === 'custom' && !backupPlan) next.planSource = null;
    openModal(`<h2>Restore this backup?</h2><p>It holds ${next.sessions.length} sessions and ${next.entries.length} check-ins${next.planSource === 'custom' ? `, and the plan "${esc(backupPlan.program.name)}"` : ''}. It will replace the ${state.sessions.length} sessions and ${state.entries.length} check-ins on this phone.</p>
      <div class="stack"><button class="btn primary block" data-act="confirm-import">Replace with backup</button><button class="btn block" data-act="close-modal">Cancel</button></div>`);
    pendingImport = { state: next, plan: next.planSource === 'custom' ? backupPlan : null };
  } catch (err) { toast("That file isn't a Long Game backup"); }
});
let pendingImport = null;

/* ---------------- Added workouts (paste in) and reports (copy out) ---------------- */

// (function declarations, not consts: these run while saved data loads at startup)
function txt(v, max) { return typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : ''; }
function strList(v) { return Array.isArray(v) ? v.map((x) => txt(x, 300)).filter(Boolean).slice(0, 20) : []; }

// Turns pasted or stored data into a safe workout. trusted = already saved by this app.
function cleanAssignment(raw, trusted) {
  const src = raw && typeof raw === 'object' && raw.assignment && typeof raw.assignment === 'object' ? raw.assignment : raw;
  if (!src || typeof src !== 'object' || !Array.isArray(src.main) || !src.main.length) {
    return { errors: ['There is no "main" list of exercises in it.'] };
  }
  const errors = [];
  const a = {
    id: trusted && /^[a-z0-9]+$/i.test(src.id || '') ? src.id : uid(),
    date: isYmd(src.date) ? src.date : today(),
    name: txt(src.name, 80) || 'Added workout',
    note: txt(src.note, 600),
    estMinutes: clamp(parseInt(src.estMinutes, 10) || 0, 0, 600) || null,
    warmup: [], main: [], cooldown: [], exercises: [],
    addedAt: trusted && Number(src.addedAt) ? Number(src.addedAt) : Date.now(),
  };
  if (trusted) a.exercises = (Array.isArray(src.exercises) ? src.exercises : []).filter((e) => e && typeof e.id === 'string').map((e) => ({
    id: e.id, name: txt(e.name, 80) || e.id, equipment: txt(e.equipment, 120), muscles: strList(e.muscles), steps: strList(e.steps),
    formCues: strList(e.formCues), commonMistakes: strList(e.commonMistakes), easier: txt(e.easier, 300), harder: txt(e.harder, 300),
    substitute: txt(e.substitute, 300), videoSearch: txt(e.videoSearch, 120), ...(e.cardio === true ? { cardio: true } : {}),
  }));
  const resolve = (it) => {
    const id = txt(it.exerciseId, 60), name = txt(it.name, 80);
    if (trusted) return id || null;
    if (id && knownEx(id)) return id;
    const byName = name && [...plan.exercises, ...library()].find((e) => e.name.toLowerCase() === name.toLowerCase());
    if (byName) return byName.id;
    if (!name) { errors.push(id ? `It uses an exercise the app doesn't know ("${id}") without giving its name.` : 'One exercise has no name.'); return null; }
    const cid = 'c-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!a.exercises.some((e) => e.id === cid)) a.exercises.push({
      id: cid, name, equipment: txt(it.equipment, 120), muscles: strList(it.muscles), steps: strList(it.steps),
      formCues: strList(it.formCues), commonMistakes: strList(it.commonMistakes), easier: txt(it.easier, 300), harder: txt(it.harder, 300),
      substitute: txt(it.substitute, 300), videoSearch: txt(it.videoSearch, 120) || `${name} proper form`, ...(it.cardio === true ? { cardio: true } : {}),
    });
    return cid;
  };
  for (const part of ['warmup', 'cooldown']) {
    for (const it of Array.isArray(src[part]) ? src[part].slice(0, 12) : []) {
      if (!it || typeof it !== 'object') continue;
      const id = resolve(it);
      if (id) a[part].push({ exerciseId: id, duration: txt(it.duration, 60) || '1 minute' });
    }
  }
  for (const it of src.main.slice(0, 20)) {
    if (!it || typeof it !== 'object') continue;
    const id = resolve(it);
    if (!id) continue;
    const reps = txt(it.reps, 40);
    if (!reps || !/\d/.test(reps)) { errors.push(`"${txt(it.name, 80) || id}" has no reps or time.`); continue; }
    a.main.push({
      exerciseId: id, sets: clamp(parseInt(it.sets, 10) || 1, 1, 10), reps,
      restSeconds: clamp(Number.isFinite(Number(it.restSeconds)) && it.restSeconds !== '' && it.restSeconds != null ? Math.round(Number(it.restSeconds)) : 60, 0, 600),
      startingLoad: txt(it.load, 120) || txt(it.startingLoad, 120) || 'Bodyweight', notes: txt(it.notes, 600),
    });
  }
  if (!a.main.length && !errors.length) errors.push('None of the exercises could be read.');
  // One stopwatch per session: a second walk or cardio item would have nowhere to be logged.
  const timed = (id) => id === WALK_EX || (a.exercises.find((e) => e.id === id) || knownEx(id) || {}).cardio === true;
  if (!trusted && a.main.filter((m) => timed(m.exerciseId)).length > 1) errors.push('It has more than one walk or timed cardio item. The app tracks one per workout, so combine them into one.');
  return errors.length ? { errors } : { a };
}

// Pulls the { … } block out of pasted text. Chat apps sometimes curl the quotes or leave a trailing comma,
// so if the text doesn't read as written, the usual repairs are tried before giving up.
function readPastedJson(text) {
  const t = String(text || '');
  if (t.length > 800000) return { errors: ['That is far too much text to be one plan or workout.'] };
  const fence = t.match(/```[a-z]*\s*(\{[\s\S]*?\})\s*```/i);
  const i = t.indexOf('{'), j = t.lastIndexOf('}');
  if (!fence && (i < 0 || j <= i)) return { errors: ["That doesn't look like something the app can load. Copy the whole block of code your assistant wrote, from the first { to the last }."] };
  const body = fence ? fence[1] : t.slice(i, j + 1);
  const straight = body.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  for (const attempt of [body, straight, straight.replace(/,(\s*[}\]])/g, '$1')]) {
    try { return { raw: JSON.parse(attempt) }; } catch (e) { /* try the next repair */ }
  }
  return { errors: ['The text is cut off or damaged. Copy the whole block again, from the first { to the last }. If the answer stopped partway through, ask your assistant to send it again.'] };
}

// Exercises the app already has instructions for: the plan's own plus the built-in library.
function knownExercises() {
  const out = [...plan.exercises];
  for (const e of library()) if (!out.some((x) => x.id === e.id)) out.push(e);
  return out;
}

function sessionReport(s) {
  // The version is normally part of the workout's name ("Outdoor Workout B …"). Spell it out when it isn't,
  // so a report always says which version was done.
  const ver = sVersion(s), name = sName(s);
  const said = !ver || name.toLowerCase().includes(ver.split(/\s/)[0].toLowerCase());
  const lines = [`Workout report: ${niceDate(s.date)} (${s.date})`, name + (said ? '' : ` (${ver})`) + (s.short ? ' (short version)' : '')];
  const wk = workout(s.workoutId);
  // "per leg" / "per side" for one-sided exercises, taken from the plan ("8 each leg")
  const per = (exId) => {
    const it = wk && wk.main.find((m) => m.exerciseId === exId);
    const p = it ? parseReps(it.reps).per : '';
    return p ? ' ' + p.replace(/^each/i, 'per') : '';
  };
  const byEx = {};
  s.sets.forEach((t) => (byEx[t.ex] = byEx[t.ex] || []).push(t));
  for (const k of Object.keys(byEx)) {
    const sets = byEx[k];
    if (sets[0].secs) { lines.push(`- ${ex(k).name}: ${sets.map((t) => t.secs + ' sec').join(', ')}`); continue; }
    const same = sets.every((t) => t.weight === sets[0].weight);
    lines.push(`- ${ex(k).name}: ` + (same ? `${sets.map((t) => t.reps).join(', ')} reps${per(k)}${sets[0].weight ? ` at ${sets[0].weight} lb` : ' (no weight)'}` : sets.map((t) => `${t.reps} at ${t.weight || 0} lb`).join(', ') + per(k)));
  }
  const cardio = wk && wk.main.find(isWalkItem);
  if (s.walk) lines.push(`- ${cardio ? ex(cardio.exerciseId).name : 'Walk'}: ${s.walk.minutes} min${s.walk.miles ? `, ${s.walk.miles} miles` : ''}`);
  if (s.start && s.end) lines.push(`Total time: ${Math.max(1, Math.round((s.end - s.start) / 60000))} min`);
  if (s.difficulty) lines.push(`Felt: ${{ easy: 'easy', right: 'about right', hard: 'hard' }[s.difficulty]}`);
  if (s.notes) lines.push(`Notes: ${s.notes}`);
  return lines.join('\n');
}

async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); }
  catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e2) { /* ignore */ }
    ta.remove();
    if (!ok) { toast('Could not copy on this phone'); return; }
  }
  toast(okMsg);
}

/* ---------------- Plans: checking, storing and loading ---------------- */

// (function declarations and plain helpers: the built-in plan goes through cleanPlan at startup)
function idOf(v) { return txt(v, 60).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, ''); }
function strs(v, max = 20, len = 300) { return Array.isArray(v) ? v.map((x) => txt(x, len)).filter(Boolean).slice(0, max) : []; }
function intIn(v, lo, hi, dflt) { const n = Math.round(Number(v)); return v !== '' && v != null && Number.isFinite(n) ? clamp(n, lo, hi) : dflt; }

function cleanExercise(e, id) {
  const name = txt(e.name, 80) || prettyId(id);
  return {
    id, name, equipment: txt(e.equipment, 120), muscles: strs(e.muscles, 10, 60), steps: strs(e.steps), formCues: strs(e.formCues),
    commonMistakes: strs(e.commonMistakes), easier: txt(e.easier, 300), harder: txt(e.harder, 300), substitute: txt(e.substitute, 300),
    videoSearch: txt(e.videoSearch, 120) || `${name} proper form`, ...(e.cardio === true ? { cardio: true } : {}),
  };
}

// Turns a pasted, stored or built-in plan into one the rest of the app can rely on: every id resolves,
// every number is a number, every list is a list, and all text is plain text of a sane length.
// Returns { plan, notes } or, when it can't be used, { errors } written for a person, not a programmer.
function cleanPlan(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) && raw.plan && typeof raw.plan === 'object' ? raw.plan : raw;
  if (!src || typeof src !== 'object' || Array.isArray(src)) return { errors: ["That isn't a plan."] };
  if (src.assignment || (Array.isArray(src.main) && !Array.isArray(src.workouts))) {
    return { errors: ['That is a single workout, not a whole plan.'] };
  }
  if (!Array.isArray(src.workouts) || !src.workouts.length) return { errors: ['It has no "workouts" list.'] };
  // Some assistants write the week as { "Mon": "workout-id", … } instead of a list.
  const sched = Array.isArray(src.schedule) ? src.schedule
    : src.schedule && typeof src.schedule === 'object' ? Object.keys(src.schedule).map((day) => {
      const v = src.schedule[day];
      return v && typeof v === 'object' ? { ...v, day } : { day, workoutId: v };
    }) : [];
  if (!sched.length) return { errors: ['It has no "schedule" list.'] };
  const errors = [], notes = [], missing = [];
  // A bare number is taken the way it was most likely meant: seconds for a warm-up, pounds for a load.
  const durText = (v) => (typeof v === 'number' ? (v > 0 ? `${v} seconds` : '') : txt(v, 60));
  const loadText = (v) => (typeof v === 'number' ? (v > 0 ? `${v} lb` : '') : txt(v, 120));
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

  // Exercises the plan describes itself. Built-in ones don't need repeating; a repeat simply wins.
  const exercises = [];
  for (const e of Array.isArray(src.exercises) ? src.exercises.slice(0, 150) : []) {
    if (!e || typeof e !== 'object') continue;
    const id = idOf(e.id) || idOf(e.name);
    if (id && !exercises.some((x) => x.id === id)) exercises.push(cleanExercise(e, id));
  }
  const lib = library();
  const pool = () => [...exercises, ...lib];
  const exName = (id) => (pool().find((x) => x.id === id) || { name: id }).name;
  const timed = (id) => id === WALK_EX || (pool().find((x) => x.id === id) || {}).cardio === true;
  const resolveEx = (it, where) => {
    const id = idOf(it.exerciseId), name = txt(it.name, 80);
    const hit = (id && (pool().find((x) => x.id === id) || pool().find((x) => same(x.id, id)))) || (name && pool().find((x) => same(x.name, name)));
    if (hit) return hit.id;
    // Defined by the plan in use but left out of this one: bring the definition along.
    const mine = plan && plan !== starter ? plan.exercises : [];
    const kept = (id && mine.find((x) => same(x.id, id))) || (name && mine.find((x) => same(x.name, name)));
    if (kept) { exercises.push(JSON.parse(JSON.stringify(kept))); return kept.id; }
    if (!id && !name) { errors.push(`An exercise in "${where}" has no "exerciseId".`); return null; }
    // Used but never described: keep it so the plan still loads, and say so in the preview.
    const nid = id || 'c-' + idOf(name).toLowerCase();
    exercises.push(cleanExercise({ ...it, name: name || prettyId(nid) }, nid));
    if (!strs(it.steps).length) missing.push(name || prettyId(nid));
    return nid;
  };

  const workouts = [];
  for (const w of src.workouts.slice(0, 30)) {
    if (!w || typeof w !== 'object') continue;
    const id = idOf(w.id) || idOf(w.name);
    if (!id) { errors.push('A workout has no "id".'); continue; }
    const name = txt(w.name, 80) || prettyId(id);
    if (same(id, 'rest')) { errors.push(`The workout "${name}" uses the id "rest", which is kept for rest days. Give it another id.`); continue; }
    if (workouts.some((x) => same(x.id, id))) { errors.push(`Two workouts share the id "${id}".`); continue; }
    const o = { id, name, estMinutes: intIn(w.estMinutes, 1, 600, null), phase: txt(w.phase, 80), note: txt(w.note, 600), warmup: [], main: [], cooldown: [] };
    const range = txt(w.estRange, 12);
    if (/^\d{1,3}\s?[–-]\s?\d{1,3}$/.test(range)) o.estRange = range;
    if (idOf(w.variantOf)) { o.variantOf = idOf(w.variantOf); o.variant = idOf(w.variant).toLowerCase().slice(0, 20) || 'alt'; }
    if (txt(w.variantLabel, 40)) o.variantLabel = txt(w.variantLabel, 40);
    if (w.bodyweightOnly === true) o.bodyweightOnly = true;
    for (const part of ['warmup', 'cooldown']) {
      for (const it of Array.isArray(w[part]) ? w[part].slice(0, 12) : []) {
        if (!it || typeof it !== 'object') continue;
        const eid = resolveEx(it, name);
        if (eid) o[part].push({ exerciseId: eid, duration: durText(it.duration) || txt(it.reps, 60) || '1 minute' });
      }
    }
    for (const it of Array.isArray(w.main) ? w.main.slice(0, 20) : []) {
      if (!it || typeof it !== 'object') continue;
      const eid = resolveEx(it, name);
      if (!eid) continue;
      const reps = txt(it.reps, 40) || durText(it.duration);
      if (!/\d/.test(reps)) { errors.push(`"${exName(eid)}" in "${name}" has no reps or time.`); continue; }
      if (timed(eid) && parseReps(reps).unit === 'reps') { errors.push(`"${exName(eid)}" in "${name}" needs its length as time in "reps", like "20 minutes".`); continue; }
      const m = {
        exerciseId: eid, sets: timed(eid) ? 1 : intIn(it.sets, 1, 10, 1), reps, restSeconds: intIn(it.restSeconds, 0, 600, 60),
        startingLoad: loadText(it.load) || loadText(it.startingLoad) || 'Bodyweight', notes: txt(it.notes, 600),
      };
      if (it.weight === 'light' || it.weight === 'heavy') m.weight = it.weight;
      o.main.push(m);
    }
    if (!o.main.length) { errors.push(`"${name}" has no exercises in its "main" list.`); continue; }
    // One stopwatch per session: a second walk or cardio item would have nowhere to be logged.
    if (o.main.filter((m) => timed(m.exerciseId)).length > 1) errors.push(`"${name}" has more than one walk or timed cardio item. The app tracks one per workout, so combine them into one.`);
    workouts.push(o);
  }

  // Alternate versions must point at a real workout that is not itself an alternate.
  const unlink = (w) => { delete w.variantOf; delete w.variant; };
  for (const w of workouts) {
    if (!w.variantOf) continue;
    const base = workouts.find((x) => x.id === w.variantOf) || workouts.find((x) => same(x.id, w.variantOf));
    if (!base || base === w) { notes.push(`"${w.name}" was written as another version of "${w.variantOf}", which isn't a workout in this plan. It is listed as a workout of its own.`); unlink(w); } else w.variantOf = base.id;
  }
  for (const w of workouts) {
    const base = w.variantOf && workouts.find((x) => x.id === w.variantOf);
    if (base && base.variantOf) unlink(w);
  }

  // Exactly one entry per weekday, Monday first. Days the plan leaves out are rest days.
  const schedule = DAYS.map((day) => ({ day, workoutId: 'rest' }));
  const seen = new Set();
  for (const s of sched.slice(0, 21)) {
    if (!s || typeof s !== 'object') continue;
    const key = txt(s.day, 12).slice(0, 3).toLowerCase();
    const i = DAYS.findIndex((d) => d.toLowerCase() === key);
    if (i < 0) { errors.push(`The schedule has a day the app can't read: "${txt(s.day, 20)}". Use Mon, Tue, Wed, Thu, Fri, Sat, Sun.`); continue; }
    const want = txt(s.workoutId, 60) || txt(s.workout, 60);
    let wid = 'rest';
    if (want && !same(want, 'rest')) {
      const hit = workouts.find((x) => x.id === idOf(want)) || workouts.find((x) => same(x.id, idOf(want))) || workouts.find((x) => same(x.name, want));
      if (!hit) { errors.push(`${DAY_NAMES[i]} is set to "${want}", but no workout has that id.`); continue; }
      if (hit.variantOf) unlink(hit); // given a day of its own, so it is a regular workout
      wid = hit.id;
    }
    const had = seen.has(i) ? schedule[i].workoutId : null;
    if (had && had !== 'rest' && wid !== 'rest' && wid !== had) {
      notes.push(`${DAY_NAMES[i]} was listed with two workouts. The app runs one planned workout a day, so it kept "${exNameOrWorkout(workouts, wid)}".`);
    }
    if (wid !== 'rest' || !had) {
      schedule[i] = { day: DAYS[i], workoutId: wid };
      const tod = txt(s.timeOfDay, 60);
      if (tod && wid !== 'rest') schedule[i].timeOfDay = tod;
    }
    seen.add(i);
  }
  if (!errors.length && schedule.every((s) => s.workoutId === 'rest')) errors.push('Every day in the schedule is a rest day, so there is nothing to do.');
  if (!errors.length && seen.size < 7) notes.push(`The schedule left out ${DAYS.filter((d, i) => !seen.has(i)).join(', ')}. Those are set as rest days.`);

  const p = src.program && typeof src.program === 'object' ? src.program : {};
  const program = {
    name: txt(p.name, 40) || 'My plan', goal: txt(p.goal, 800), lengthWeeks: intIn(p.lengthWeeks, 1, 104, 8),
    phases: (Array.isArray(p.phases) ? p.phases.slice(0, 12) : []).map((f) => {
      if (!f || typeof f !== 'object') return null;
      const wk = Array.isArray(f.weeks) ? f.weeks : [f.weeks];
      const a = intIn(wk[0], 1, 104, null), b = intIn(wk[wk.length - 1], 1, 104, a);
      return a ? { name: txt(f.name, 60) || 'Phase', weeks: [Math.min(a, b), Math.max(a, b)], focus: txt(f.focus, 800) } : null;
    }).filter(Boolean),
    progressionRules: strs(p.progressionRules, 30, 400), deloadRule: txt(p.deloadRule, 800), safetyNotes: strs(p.safetyNotes, 20, 400),
    outdoorNotes: strs(p.outdoorNotes, 20, 400), equipment: strs(p.equipment || p.equipmentAvailable, 20, 200),
  };
  // Only the starter plan sets walkMinutes: its walks follow a setting that grows toward walkMaxMinutes.
  const wm = intIn(p.walkMinutes, 5, 120, null);
  if (wm) { program.walkMinutes = wm; program.walkMaxMinutes = Math.max(wm, intIn(p.walkMaxMinutes, 5, 120, wm)); }
  if (Array.isArray(p.weightsLb)) program.weightsLb = weightList(p.weightsLb);
  const gw = num(p.goalWeightLb) || num(p.startingStats && p.startingStats.initialMilestoneWeightLb);
  if (gw > 0) program.goalWeightLb = clamp(gw, 1, 1500);

  const nw = src.nonWorkout && typeof src.nonWorkout === 'object' ? src.nonWorkout : {};
  const nn = nw.nutritionNotes;
  let nutrition = '';
  if (typeof nn === 'string') nutrition = txt(nn, 1500);
  else if (nn && typeof nn === 'object') {
    nutrition = { approach: txt(nn.approach, 600), weightLossPace: txt(nn.weightLossPace, 300), guidelines: strs(nn.guidelines, 20, 300), medicalNote: txt(nn.medicalNote, 600) };
    const pr = nn.proteinTargetGramsPerDay && typeof nn.proteinTargetGramsPerDay === 'object' ? nn.proteinTargetGramsPerDay : null;
    if (pr && num(pr.minimum) > 0 && num(pr.maximum) > 0) nutrition.proteinTargetGramsPerDay = { minimum: Math.round(num(pr.minimum)), maximum: Math.round(num(pr.maximum)) };
  }
  const nonWorkout = {
    dailyHabits: strs(nw.dailyHabits, 20, 300),
    restDayGuidance: txt(nw.restDayGuidance, 800) || 'Rest days are part of the plan. No workout is needed. Easy movement is fine if you feel like it, and never double up the next session to make up for a missed one.',
    nutritionNotes: nutrition, programPhilosophy: txt(nw.programPhilosophy, 600),
  };

  if (missing.length) notes.push(`No instructions came with: ${[...new Set(missing)].slice(0, 12).join(', ')}. The plan works without them, but "How to do it" will be empty for those.`);
  if (errors.length) return { errors: [...new Set(errors)].slice(0, 12) };
  return { plan: { program, schedule, workouts, exercises, nonWorkout }, notes };
}
function exNameOrWorkout(workouts, id) { return (workouts.find((w) => w.id === id) || { name: id }).name; }

function readStoredPlan() {
  try {
    const raw = localStorage.getItem(PLAN_KEY);
    return raw ? cleanPlan(JSON.parse(raw)).plan || null : null;
  } catch (e) { return null; }
}
function storePlan(p) {
  try { localStorage.setItem(PLAN_KEY, JSON.stringify(p)); }
  catch (e) { toast('Could not save the plan — phone storage may be full'); return false; }
  customPlan = p;
  return true;
}

// Points `plan` at whatever the saved choice says. If that plan can't be found (cleared storage, a damaged
// copy), the person lands back on the welcome screen with their log untouched.
function usePlan() {
  plan = state.planSource === 'custom' ? customPlan : state.planSource === 'starter' ? starter : null;
  let changed = false;
  if (state.planSource && !plan) { state.planSource = null; changed = true; }
  if (state.active && (!plan || !workout(state.active.workoutId))) { state.active = null; changed = true; }
  if (changed) save();
}

// keepWeek: an updated version of the plan already being followed, so the week count carries on.
function installPlan(source, p, keepWeek) {
  if (source === 'custom' && !storePlan(p)) return;
  state.planSource = source;
  state.dayVariants = {};
  if (!keepWeek) state.startDate = null; // week 1 begins with the first session logged on the new plan
  usePlan();
  if (!keepWeek && plan.program.walkMinutes) state.settings.walkTarget = plan.program.walkMinutes;
  if (source === 'custom' && plan.program.weightsLb) state.settings.weights = [...plan.program.weightsLb];
  if (plan.program.goalWeightLb && !state.settings.goalWeight) state.settings.goalWeight = plan.program.goalWeightLb;
  save(); closeModal(); setTab('today');
  toast(`"${plan.program.name}" is loaded`);
}

// The plan in use, written in the format the briefing describes: for the assistant, or for a friend's copy of the app.
function exportPlan() {
  const p = JSON.parse(JSON.stringify(plan));
  const own = state.settings.weights;
  for (const w of p.workouts) for (const m of w.main) {
    // Walks that follow the "Walk length" setting are written at the length they are now.
    if (p.program.walkMinutes && m.exerciseId === WALK_EX) m.reps = `${state.settings.walkTarget} minutes`;
    m.load = m.startingLoad; delete m.startingLoad;
    // "Heavier dumbbells" becomes the actual weight when the person has told the app what they own.
    if (m.weight && own.length) { m.load = m.load.replace(/^(Heavier|Lighter) (dumbbells?)/i, `${fmtLb(startWeight(m))} lb $2`); delete m.weight; }
  }
  delete p.program.walkMinutes; delete p.program.walkMaxMinutes;
  // Built-in exercises are left out: every copy of the app already has them.
  const lib = library();
  p.exercises = p.exercises.filter((e) => { const b = lib.find((x) => x.id === e.id); return !b || JSON.stringify(b) !== JSON.stringify(e); });
  p.program.weightsLb = [...own];
  return { plan: p };
}

/* ---------------- Your assistant: the formats and the briefing ---------------- */

// The example in the request is built from a real object, so it is always valid and always loads.
const PLAN_EXAMPLE = {
  plan: {
    program: {
      name: 'Short plan name',
      goal: 'One or two sentences on what this plan is for.',
      lengthWeeks: 8,
      weightsLb: [10, 20],
      phases: [
        { name: 'Foundation', weeks: [1, 2], focus: 'What these weeks are about.' },
        { name: 'Build', weeks: [3, 8], focus: 'What changes in these weeks.' },
      ],
      progressionRules: ['When and how to make an exercise harder.'],
      deloadRule: 'What to do in a week when I am worn down.',
      safetyNotes: ['A short safety reminder.'],
    },
    schedule: [
      { day: 'Mon', workoutId: 'full-body-a', timeOfDay: 'optional, like Morning' },
      { day: 'Tue', workoutId: 'brisk-walk' },
      { day: 'Wed', workoutId: 'rest' },
      { day: 'Thu', workoutId: 'full-body-a' },
      { day: 'Fri', workoutId: 'rest' },
      { day: 'Sat', workoutId: 'brisk-walk' },
      { day: 'Sun', workoutId: 'rest' },
    ],
    workouts: [
      {
        id: 'full-body-a', name: 'Full Body A', estMinutes: 30, note: 'Optional one-line description.',
        warmup: [{ exerciseId: 'march', duration: '2 minutes' }],
        main: [
          { exerciseId: 'goblet-squat', sets: 3, reps: '8-12', restSeconds: 90, load: '20 lb', notes: 'Optional cue for this exercise.' },
          { exerciseId: 'band-pull-apart', sets: 2, reps: '12-15', restSeconds: 60, load: 'Light band', notes: '' },
        ],
        cooldown: [{ exerciseId: 'hamstring-stretch', duration: '20 seconds each leg' }],
      },
      {
        id: 'brisk-walk', name: 'Brisk Walk', estMinutes: 20, warmup: [],
        main: [{ exerciseId: WALK_EX, sets: 1, reps: '20 minutes', restSeconds: 0, load: 'Bodyweight', notes: 'Easy to brisk pace.' }],
        cooldown: [],
      },
    ],
    exercises: [
      {
        id: 'band-pull-apart', name: 'Band Pull-Apart', equipment: 'Light resistance band', muscles: ['Upper back', 'Rear shoulders'],
        steps: ['Hold the band at chest height with straight arms.', 'Pull your hands apart until the band touches your chest.', 'Return slowly.'],
        formCues: ['Shoulders down'], commonMistakes: ['Shrugging'], easier: 'Use a lighter band.', harder: 'Pause for two seconds at the chest.',
        substitute: 'Standing bent-over T raise.', videoSearch: 'band pull apart proper form',
      },
    ],
    nonWorkout: { dailyHabits: ['A short daily habit.'], restDayGuidance: 'What to do on rest days.', programPhilosophy: 'One encouraging line.' },
  },
};

// A one-off workout in the app's format. Like the plan example, it is built from a real object so it always loads.
const workoutExample = () => ({
  assignment: {
    date: today(), name: 'Short Hotel Session', note: 'Optional one-line description.', estMinutes: 20,
    warmup: [{ exerciseId: 'march', duration: '2 minutes' }],
    main: [
      { exerciseId: 'goblet-squat', sets: 3, reps: '10', restSeconds: 60, load: '20 lb', notes: 'Optional cue for this exercise.' },
      {
        name: 'Wall Sit', equipment: 'A wall', steps: ['Stand with your back against a wall.', 'Slide down until your knees are bent to about 90 degrees.', 'Hold, then stand back up.'],
        formCues: ['Back flat on the wall'], sets: 2, reps: '20-30 seconds', restSeconds: 60, load: 'Bodyweight', notes: '',
      },
    ],
    cooldown: [{ exerciseId: 'hamstring-stretch', duration: '20 seconds each leg' }],
  },
});

const COACH_QUESTIONS = `1. What is my main goal, and is there anything specific I want to improve?
2. How much experience do I have with exercise, and how active am I right now?
3. Which days of the week can I train, and how long can a session be?
4. Where will I train, and exactly what equipment do I have? (I'll give weights in lb.)
5. Do I have any injuries, pain, health conditions, or movements I need to avoid?
6. What kinds of exercise do I enjoy or dislike (walking, running, cycling and so on)?`;

// How the plan has been going: the last ten sessions as reports, plus the latest check-ins.
function recentResults() {
  const reports = doneSessions().slice(-10).map(sessionReport).join('\n\n');
  const since = addDays(today(), -28);
  const skipped = state.sessions.filter((s) => s.status === 'skipped' && s.date >= since).length;
  const ents = [...state.entries].sort((a, b) => a.date.localeCompare(b.date)).slice(-3).map((e) => {
    const bits = ENTRY_FIELDS.filter((f) => e[f[0]] != null).map((f) => `${f[1].replace(' (1–5)', ' (1 to 5)')} ${e[f[0]]}${f[2] ? ' ' + f[2] : ''}`);
    return `- ${niceDate(e.date)}: ${[...bits, e.notes].filter(Boolean).join(', ')}`;
  });
  return `I am in week ${programWeek()} of ${plan.program.lengthWeeks}.${skipped ? ` Sessions I skipped in the last four weeks: ${skipped}.` : ''}

${reports || 'No finished sessions yet.'}${ents.length ? `\n\nCheck-ins:\n${ents.join('\n')}` : ''}`;
}

// The one text a person hands to their assistant. It explains the app, sets up the coaching routine and
// gives both formats. Once there is a plan it also carries that plan and the recent results, so a brand
// new chat can pick up exactly where the last one left off.
function briefing() {
  const lib = library().map((e) => `${e.id} (${e.name})`).join(', ');
  const own = state.settings.weights;
  const custom = !!plan && state.planSource === 'custom';
  const ask = `ask me these questions in one message, then wait for my answers:\n${COACH_QUESTIONS}`;
  let now;
  if (!plan) now = `I don't have a plan yet. Please ${ask}\n\nThen design a plan that fits my answers: realistic for my level, building up gradually, with rest days. Give it to me in the plan format.`;
  else if (!custom) now = `I'm on the ready-made plan that came with the app. It is at the end of this message, with my results so far. It wasn't written for me, so please ${ask}\n\nThen tell me whether to keep it as it is or what you would change, and give me the updated plan in the plan format.`;
  else now = `I'm already following a plan in the app. It is at the end of this message, with my results so far. Ask me whether anything has changed (my schedule, equipment, aches or injuries, goals) and wait for my answer. Then tell me briefly how it is going and whether you would change anything.`;

  return `(Copied from my workout app. This message is for you, the AI assistant, so you know how the app works.)

I use a free workout app called The Long Game, and I'd like you to be my coach. The app runs a training plan on my phone: it shows me today's workout, times my sets and rests, and keeps a log. It can't talk to you. Everything between you and the app passes through me, by copy and paste.

HOW WE'LL WORK TOGETHER
1. You write my plan in the app's format, below. I paste it into the app.
2. After workouts I'll paste reports from the app into this chat. Answer with a few sentences of feedback. Don't rewrite the plan after every report.
3. When something should change, send me one of two things:
   - A SINGLE WORKOUT for one date, for a one-off: I'm travelling, short on time, sore, or want something different that day. It replaces that day only.
   - The complete UPDATED PLAN, when my regular week should change: I've progressed, a new phase is due, or my schedule or equipment changed.
4. Anything meant for the app goes in ONE JSON code block, in the formats below, with a short plain-English summary after it. I copy the whole block into the app.
5. This is general fitness guidance, not medical care. If anything I tell you means I should check with a doctor first, say so. If I report pain, ease off rather than push through.

WHERE WE ARE NOW
Today is ${niceDate(today())} (${today()}). ${now}

WHAT THE APP CAN AND CAN'T DO
- It runs one planned workout a day. Other days are rest days.
- For each exercise it shows the sets, the reps or hold time, the load, a rest timer, your note and how-to instructions.
- A workout can include one walk or other steady cardio, timed with a stopwatch.
- All weights are in lb.${own.length ? ` The only fixed weights I own are ${own.map(fmtLb).join(' lb and ')} lb.` : ''}
- It has no reminders, no heart-rate or step tracking and no link to other apps, so don't plan around those.

PLAN FORMAT
${JSON.stringify(PLAN_EXAMPLE, null, 2)}

SINGLE WORKOUT FORMAT
${JSON.stringify(workoutExample(), null, 2)}

RULES FOR BOTH FORMATS
- The app already has instructions for these exercises. Use these ids when they fit: ${lib}.
- "reps" is text: "8-12", "10 each arm", or a hold like "20-30 seconds".
- "load" is text: the weight in lb like "20 lb per hand", or "Bodyweight", or a band or machine setting. Only use equipment I have.
- Warm-up and cool-down "duration" is text like "2 minutes", "30 seconds each side" or "10 repetitions".
- For a walk, use one main item: { "exerciseId": "${WALK_EX}", "sets": 1, "reps": "20 minutes", "restSeconds": 0, "load": "Bodyweight" }. For other steady cardio done by time (running, cycling, rowing), mark the exercise with "cardio": true and write the item the same way. At most one walk or cardio item per workout.
- Inside the code block, valid JSON only: straight double quotes, no comments, no trailing commas.

RULES FOR A PLAN
- "schedule" lists all seven days, Mon to Sun, once each. Use "rest" for a rest day.
- Workout and exercise ids are short lowercase words joined by hyphens.
- Any exercise that isn't built in must be defined once under "exercises", with short, clear "steps". Don't repeat the built-in ones there.${custom ? '\n- Exercises my current plan defines under "exercises" stay defined there in an updated plan.' : ''}
- "weightsLb" lists the fixed weights I own, in lb. Use [] if I train at a gym or my weights are adjustable.
- Optional: to offer a second version of a workout, such as a no-equipment version for travel, add another workout with "variantOf": "the id of the scheduled workout", "variantLabel": "Travel - Bodyweight", and "bodyweightOnly": true if it uses no weights. Leave that version out of the schedule. I pick it in the app on the day.
- Keep it compact so it fits in one answer: no more than 8 workouts, and instructions in short sentences.
- An updated plan is always the complete plan, never just the parts that changed.

RULES FOR A SINGLE WORKOUT
- "date" is the day I'll do it, as YYYY-MM-DD. If you aren't sure of the date, leave "date" out and the app uses the day I paste it.
- There is no "exercises" list. For an exercise that isn't built in${custom ? ' or defined in my current plan' : ''}, leave out "exerciseId" and put "name", "equipment", "steps" and "formCues" on the item itself, as in the example.${plan ? `

MY RESULTS SO FAR
${recentResults()}

MY CURRENT PLAN
${JSON.stringify(exportPlan())}` : ''}`;
}

/* ---------------- Your assistant: copy the briefing out, paste its replies in ---------------- */

let pendingPlan = null, pendingAssign = null;
let coachText = '';       // what was last pasted, kept so Back and error screens don't lose it
let coachProblems = null; // { what, title, list } for the last thing that couldn't be used

// One screen for both directions. Before there is a plan it reads as three numbered steps.
function openCoach(prefill = '', problems = null) {
  pendingPlan = null; pendingAssign = null; coachProblems = problems;
  const box = `${problems ? `<div class="banner" style="border-color:var(--danger);color:var(--text)"><span>${[problems.title, ...problems.list].map(esc).join('<br>')}</span></div>
      <button class="btn block" data-act="coach-copy-problems" style="margin-bottom:12px">Copy these problems for your assistant</button>` : ''}
    <label class="field"><span>${plan ? 'What your assistant wrote' : 'The plan your assistant wrote'}</span><textarea id="coach-text" style="min-height:110px;font-size:13px" spellcheck="false" autocapitalize="off" autocomplete="off">${esc(prefill)}</textarea></label>
    <div class="btn-row"><button class="btn" data-act="coach-paste">Paste</button><button class="btn primary" data-act="coach-check">Check it</button></div>`;
  const tiny = '<p class="tiny">The app only reads what you paste. It never talks to the assistant, and nothing is sent anywhere.</p>';
  if (!plan) {
    const step = (n, title, inner) => `<div class="step"><div class="n">${n}</div><div class="s"><b>${title}</b>${inner}</div></div>`;
    openModal(`<h2>Set up with your assistant</h2>
      ${step(1, 'Copy the briefing', `<p>It tells the assistant how the app works and what to ask you. You don't need to read it.</p>
        <button class="btn block" data-act="coach-brief">Copy the briefing</button>`)}
      ${step(2, 'Paste it into an AI chat assistant', '<p>Any one you like. Answer its questions, and be specific about your equipment and anything that hurts.</p>')}
      ${step(3, 'Bring its plan back', `<p>It writes your plan as a block of code. Copy the whole block and paste it here.</p>${box}`)}
      <div class="stack"><button class="btn block" data-act="close-modal">Back</button></div>${tiny}`);
    return;
  }
  openModal(`<h2>Your assistant</h2>
    <h4>Brief it</h4><p>Starting a new chat, or has it lost the thread? The briefing catches it up: how the app works, your plan and your recent results.</p>
    <button class="btn block" data-act="coach-brief">Copy the briefing</button>
    <h4 style="margin-top:22px">Paste its reply</h4><p>A new workout or an updated plan. Copy the whole block of code it wrote and paste it here.</p>${box}
    <div class="stack" style="margin-top:10px"><button class="btn block" data-act="close-modal">Close</button></div>${tiny}`);
}

// A single workout has a "main" list and no "workouts"; anything else is treated as a plan.
const isWorkoutShape = (raw) => !!raw && typeof raw === 'object' && !Array.isArray(raw) && !raw.plan && !Array.isArray(raw.workouts) && (!!raw.assignment || Array.isArray(raw.main));

function checkCoach() {
  coachText = $('#coach-text').value;
  if (!coachText.trim()) { toast('Paste what your assistant wrote into the box first'); return; }
  const res = readPastedJson(coachText);
  if (res.errors) { openCoach(coachText, { what: 'code block', title: "That can't be read yet:", list: res.errors }); return; }
  if (isWorkoutShape(res.raw)) {
    if (!plan) {
      openCoach(coachText, { what: 'plan', title: 'That is a single workout:', list: ['Setting up needs a whole plan first. Please send the complete plan in the plan format.'] });
      return;
    }
    const out = cleanAssignment(res.raw, false);
    if (out.errors) { openCoach(coachText, { what: 'workout', title: "That workout can't be added yet:", list: out.errors }); return; }
    previewAssign(out.a);
    return;
  }
  if (state.active) { toast('Finish or discard the session in progress first'); return; }
  const out = cleanPlan(res.raw);
  if (out.errors) { openCoach(coachText, { what: 'plan', title: "That plan can't be loaded yet:", list: out.errors }); return; }
  previewPlan(out);
}

function previewAssign(a) {
  pendingAssign = a;
  const nm = (id) => (a.exercises.find((e) => e.id === id) || ex(id)).name;
  const line = (it) => `<li>${esc(nm(it.exerciseId))} — ${it.sets ? `${it.sets} × ${esc(it.reps)} · ${esc(it.startingLoad)}` : esc(it.duration)}</li>`;
  const part = (title, arr) => (arr.length ? `<h4>${title}</h4><ul>${arr.map(line).join('')}</ul>` : '');
  const clash = assignmentFor(a.date);
  openModal(`<h2>${esc(a.name)}</h2><p>A single workout for ${esc(niceDate(a.date))}${a.date === today() ? ' (today)' : ''}${a.note ? ` · ${esc(a.note)}` : ''}. It takes that day's place; your regular plan isn't changed.</p>
    ${a.date < today() ? '<div class="banner"><span>That date has already passed, so it won\'t show on Today.</span></div>' : ''}
    ${clash ? `<div class="banner"><span>You already added "${esc(clash.name)}" for that day. This one will take its place.</span></div>` : ''}
    ${a.exercises.length ? `<div class="banner"><span>New to the app: ${a.exercises.map((e) => esc(e.name)).join(', ')}</span></div>` : ''}
    ${part('Warm-up', a.warmup)}${part('Main', a.main)}${part('Cool-down', a.cooldown)}
    <div class="stack"><button class="btn primary block" data-act="assign-save">Add this workout</button>
    ${a.date !== today() ? '<button class="btn block" data-act="assign-today">Do it today instead</button>' : ''}
    <button class="btn block" data-act="coach-back">Back</button></div>`);
}

function previewPlan(out) {
  pendingPlan = out.plan;
  const p = out.plan;
  const wn = (id) => (id === 'rest' ? 'Rest' : (p.workouts.find((w) => w.id === id) || { name: id }).name);
  // A newer version of the plan being followed keeps its place; a different plan starts over. Either can be chosen.
  const keep = !!plan && !!state.startDate;
  const samePlan = keep && plan.program.name === p.program.name;
  const stay = `Use it and stay in week ${programWeek()}`, fresh = 'Use it and start at week 1';
  const btn = (k, label, primary) => `<button class="btn ${primary ? 'primary ' : ''}block" data-act="plan-use" data-keep="${k}">${label}</button>`;
  openModal(`<h2>${esc(p.program.name)}</h2>${p.program.goal ? `<p>${esc(p.program.goal)}</p>` : ''}
    ${out.notes.map((n) => `<div class="banner"><span>${esc(n)}</span></div>`).join('')}
    <h4>Your week</h4><ul>${p.schedule.map((s) => `<li><b>${s.day}</b> — ${esc(wn(s.workoutId))}${s.timeOfDay ? ` · ${esc(s.timeOfDay)}` : ''}</li>`).join('')}</ul>
    <h4>Workouts</h4><ul>${p.workouts.map((w) => `<li>${esc(w.name)} — ${w.main.length} exercise${w.main.length > 1 ? 's' : ''}${w.estMinutes ? `, about ${w.estMinutes} min` : ''}${w.variantOf ? ` (another version of ${esc(wn(w.variantOf))})` : ''}</li>`).join('')}</ul>
    <p>${p.program.lengthWeeks} weeks${p.exercises.length ? ` · ${p.exercises.length} exercise${p.exercises.length > 1 ? 's' : ''} beyond the built-in ones` : ''}.${plan ? ' Your log is kept.' : ''}</p>
    <div class="stack">${keep ? btn(samePlan ? 1 : 0, samePlan ? stay : fresh, true) + btn(samePlan ? 0 : 1, samePlan ? fresh : stay, false) : btn(0, 'Use this plan', true)}
    <button class="btn block" data-act="coach-back">Back</button></div>`);
}

function openStarterSetup() {
  const p = starter.program;
  openModal(`<h2>The ready-made plan</h2>
    <p>${p.lengthWeeks} weeks for beginners. Two strength sessions of about 25 minutes and three walks a week, starting at ${p.walkMinutes} minutes.</p>
    <label class="field"><span>Dumbbells you have, in lb, separated by commas</span><input type="text" inputmode="text" id="starter-weights" placeholder="10, 20" value="${esc(state.settings.weights.join(', '))}"></label>
    <p>The plan uses a lighter and a heavier pair. No dumbbells? Leave this blank, and the app lines up the bodyweight versions of both strength workouts. Those only need a sturdy bench or chair.</p>
    <div class="stack"><button class="btn primary block" data-act="plan-starter-go">Start this plan</button>
    <button class="btn block" data-act="close-modal">${plan ? 'Cancel' : 'Back'}</button></div>`);
}

function openPlanMenu() {
  const custom = state.planSource === 'custom';
  openModal(`<h2>Your plan</h2>
    <p><b style="color:var(--text)">${esc(plan.program.name)}</b> · ${custom ? 'your own plan' : 'the ready-made plan'}. Changing plans never deletes your log.</p>
    <div class="stack"><button class="btn primary block" data-act="coach">${custom ? 'Update it with your assistant' : 'Get a plan written for you'}</button>
    ${custom ? '<button class="btn block" data-act="plan-starter">Switch to the ready-made plan</button>' : ''}
    <button class="btn block" data-act="plan-copy">Copy my plan as text</button>
    <button class="btn block" data-act="close-modal">Close</button></div>
    <p class="tiny">Copying your plan as text is a way to hand it to a friend who uses the app. They paste it where a plan from an assistant would go.</p>`);
}

/* ---------------- Workout player ---------------- */

let steps = [];
let timer = null;   // { type: 'rest' | 'count' | 'hold', start, dur, ... }
let resting = null; // { until, total }

function startSession(workoutId, short) {
  if (!workout(workoutId)) return;
  primeAudio();
  if (modalOpen) closeModal();
  // Starting either version of today's scheduled workout makes it today's pick, so Today and Plan agree with what was done.
  if (!isAsg(workoutId) && !assignmentFor(today()) && versionsOf(schedFor(today()).workoutId).some((w) => w.id === workoutId)) setDayVersion(today(), workoutId);
  state.active = { id: uid(), workoutId, date: today(), short: !!short, start: Date.now(), idx: 0, log: {}, walk: {}, difficulty: null, notes: '' };
  save();
  resting = null; timer = null;
  showPlayer();
}

function walkTarget() {
  const a = state.active, s = a && steps[a.idx];
  const t = (s && s.minutes) || state.settings.walkTarget;
  return a && a.short ? Math.min(10, t) : t;
}

function setLog(i) {
  const a = state.active, s = steps[i];
  if (!a.log[i]) {
    const prev = lastSetFor(s.exId, s.set, trackOf(a.workoutId));
    a.log[i] = s.r.unit === 'sec'
      ? { secs: prev && prev.secs ? prev.secs : s.r.lo, done: false }
      : { weight: bodyweightOnly(a.workoutId) ? 0 : prev ? prev.weight : startWeight(s.item), reps: prev && prev.reps ? prev.reps : s.r.lo, done: false };
  }
  return a.log[i];
}

function renderPlayer() {
  const a = state.active;
  const p = $('#player');
  if (!a) { closePlayer(); return; }
  steps = buildSteps(a.workoutId, a.short);
  a.idx = clamp(a.idx, 0, steps.length);
  const pct = Math.round((a.idx / steps.length) * 100);
  const ver = versionOf(a.workoutId);
  const head = `<header class="top"><button class="icon-btn" data-act="pause" aria-label="Pause and close">✕</button>
    <h1>${esc(wName(a.workoutId))}${a.short ? ' (short)' : ''}</h1><span class="count">${Math.min(a.idx + 1, steps.length)} / ${steps.length}</span></header>
    <div class="bar"><i style="width:${pct}%"></i></div>
    ${ver ? `<div class="vbadge${trackOf(a.workoutId) ? ' alt' : ''}">${esc(ver)}</div>` : ''}`;

  if (resting) {
    const nx = steps[a.idx];
    p.innerHTML = head + `<div class="rest-wrap"><div class="part">Rest</div><div class="clock" id="clock">${fmtClock((resting.until - Date.now()) / 1000)}</div>
      <div class="next-up"><span>Next</span>${esc(ex(nx.exId).name)}${nx.kind === 'set' ? ` — set ${nx.set} of ${nx.of}` : ''}</div></div>
      <div class="p-foot"><button class="btn nav" data-act="rest-add" aria-label="Add 15 seconds">+15</button>
      <button class="btn primary big" data-act="rest-skip">Skip rest</button><span></span></div>`;
    p.querySelector('[data-act=rest-add]').style.fontSize = '18px';
    return;
  }

  if (a.idx >= steps.length) { p.innerHTML = head + finishHtml(); return; }

  const s = steps[a.idx], e = ex(s.exId);
  let body = `<div class="part">${esc(s.part)}${s.kind === 'set' ? ` · set ${s.set} of ${s.of}` : ''}</div><div class="ex-name">${esc(e.name)}</div>`;
  let primary = 'Done — next';

  if (s.kind === 'timed') {
    body += `<div class="target">${esc(s.text)}</div>`;
    if (s.dur) {
      const total = s.dur.secs * s.dur.sides;
      const running = timer && timer.type === 'count';
      body += `<div class="clock" id="clock">${fmtClock(running ? total - (Date.now() - timer.start) / 1000 : total)}</div>
        <div class="clock-sub" id="clock-sub">${s.dur.sides > 1 ? `Switch ${esc(s.dur.side)} at the halfway beep` : ''}</div>
        <button class="btn block" data-act="count-toggle">${running ? 'Stop timer' : 'Start timer'}</button>`;
    }
    body += `<div class="note">${esc((e.steps || []).join(' '))}</div>`;
  } else if (s.kind === 'set') {
    const L = setLog(a.idx), r = s.r;
    body += `<div class="target">${esc(s.item.reps)}${r.unit === 'reps' && !/rep/i.test(s.item.reps) ? ' reps' : ''}</div><div class="load">${esc(s.item.startingLoad)}</div>`;
    if (s.set === 1) {
      if (readyToProgress(a.workoutId, s.item)) {
        body += `<div class="banner tip" style="margin-top:12px"><span>Last time you hit the top of the range on every set. If that felt controlled with 2–3 reps to spare, progress one thing: fuller range, a 3-second lowering, a short pause${e.harder ? `, or: ${esc(e.harder)}` : ''}</span></div>`;
      }
      body += `<div class="note">${esc(s.item.notes)}</div>`;
    }
    body += `<button class="btn small howto" data-act="howto" data-id="${esc(e.id)}">How to do it</button>`;
    if (r.unit === 'sec') {
      const running = timer && timer.type === 'hold';
      body += `<div class="log"><div class="log-label">Hold time</div>
        <div class="stepper"><button data-act="secs" data-d="-5" aria-label="Less">−</button><output id="secs-out">${L.secs}<small>seconds</small></output><button data-act="secs" data-d="5" aria-label="More">+</button></div>
        <button class="btn block" data-act="hold-toggle" style="margin-top:10px">${running ? 'Stop — log this hold' : 'Start hold timer'}</button></div>`;
    } else {
      // Bodyweight-only versions (outdoor) have no weight to pick: every set is logged with no weight.
      let weightUi = '';
      if (!bodyweightOnly(a.workoutId)) {
        const own = state.settings.weights;
        const label = `<div class="log-label">Weight${/(each|per) hand|dumbbells/i.test(s.item.startingLoad) ? ' (each hand)' : ''}</div>`;
        if (own.length) {
          const opts = [0, ...own];
          if (!opts.includes(L.weight)) opts.push(L.weight);
          weightUi = `${label}<div class="chips">${opts.sort((x, y) => x - y).map((w) => `<button class="chip${w === L.weight ? ' on' : ''}" data-act="weight" data-w="${w}">${w ? fmtLb(w) + ' lb' : 'None'}</button>`).join('')}
          <button class="chip other" data-act="weight-other">Other</button></div>`;
        } else {
          weightUi = `${label}<div class="stepper wt"><button data-act="weight-step" data-d="-5" aria-label="Lighter">−</button>
          <output id="wt-out" data-act="weight-other">${fmtLb(L.weight)}<small>lb · tap to type</small></output><button data-act="weight-step" data-d="5" aria-label="Heavier">+</button></div>`;
        }
      }
      body += `<div class="log">${weightUi}
        <div class="log-label">Reps you did${r.per ? ` (${esc(r.per)})` : ''}</div>
        <div class="stepper"><button data-act="reps" data-d="-1" aria-label="Fewer">−</button><output id="reps-out">${L.reps}<small>target ${r.lo}${r.hi > r.lo ? '–' + r.hi : ''}</small></output><button data-act="reps" data-d="1" aria-label="More">+</button></div></div>`;
    }
    primary = a.idx === steps.length - 1 ? 'Done' : 'Set done';
  } else if (s.kind === 'walk') {
    const tgt = walkTarget(), wk = a.walk;
    const running = wk.startTs && !wk.endTs;
    const walking = s.exId === WALK_EX; // other timed cardio gets the same stopwatch with neutral wording
    body += `<div class="target">${tgt} minutes</div><div class="load">${esc(walkPlanText(tgt, walking))}</div>`;
    if (running) {
      body += `<div class="clock" id="clock">${fmtClock((Date.now() - wk.startTs) / 1000)}</div><div class="clock-sub" id="clock-sub"></div>
        <button class="btn primary big block" data-act="walk-stop">${walking ? 'Finish walk' : 'Finish'}</button>`;
    } else {
      body += `<button class="btn block big" data-act="walk-start" style="margin:14px 0">${wk.endTs ? 'Restart stopwatch' : walking ? 'Start walk stopwatch' : 'Start stopwatch'}</button>
        <div class="log"><div class="grid2">
        <label class="field"><span>${walking ? 'Minutes walked' : 'Minutes done'}</span><input type="number" inputmode="decimal" min="0" step="1" id="walk-min" value="${wk.minutes ?? ''}"></label>
        <label class="field"><span>Miles (optional)</span><input type="number" inputmode="decimal" min="0" step="0.01" id="walk-mi" value="${wk.miles ?? ''}"></label></div>
        <div class="muted" style="font-size:13px">Used another tracker? Just type the numbers in.</div></div>`;
    }
    body += `<div class="note">${esc(s.item.notes)}</div><button class="btn small howto" data-act="howto" data-id="${esc(e.id)}">${walking ? 'Walking tips' : 'How to do it'}</button>`;
  }

  p.innerHTML = head + `<div class="p-body">${body}</div><div class="p-foot">
    <button class="btn nav" data-act="prev" ${a.idx === 0 ? 'disabled' : ''} aria-label="Previous">‹</button>
    <button class="btn primary big" data-act="next">${primary}</button>
    <button class="btn nav" data-act="skip-step" aria-label="Skip this step" style="font-size:14px">Skip</button></div>`;
  tick();
}

function walkPlanText(tgt, walking = true) {
  const easy = Math.max(1, Math.round(tgt * 0.2));
  return `${easy} min easy · ${Math.max(1, tgt - 2 * easy)} min ${walking ? 'brisk' : 'steady'} · ${easy} min easy`;
}

function finishHtml() {
  const a = state.active;
  const chip = (k, label) => `<button class="chip${a.difficulty === k ? ' on' : ''}" data-act="diff" data-k="${k}">${label}</button>`;
  return `<div class="p-body"><div class="part">Last step</div><div class="ex-name">How did that feel?</div>
    <div class="chips">${chip('easy', 'Easy')}${chip('right', 'About right')}${chip('hard', 'Hard')}</div>
    <label class="field"><span>Notes (optional) — energy, anything sore, equipment issues</span><textarea id="fin-notes" maxlength="1000">${esc(a.notes)}</textarea></label></div>
    <div class="p-foot"><button class="btn nav" data-act="prev" aria-label="Previous">‹</button>
    <button class="btn primary big" data-act="finish">Save workout</button><span></span></div>`;
}

function readWalkInputs() {
  const a = state.active;
  if (!a || !$('#walk-min')) return;
  a.walk.minutes = num($('#walk-min').value);
  a.walk.miles = num($('#walk-mi').value);
}

function advance(markDone) {
  const a = state.active, s = steps[a.idx];
  timer = null;
  if (s && s.kind === 'walk') {
    readWalkInputs();
    const walking = s.exId === WALK_EX;
    if (markDone && a.walk.startTs && !a.walk.endTs) { toast(walking ? 'Tap Finish walk first' : 'Tap Finish first'); return; }
    if (markDone && !(a.walk.minutes > 0)) { toast(walking ? 'Enter how many minutes you walked' : 'Enter how many minutes you did'); return; }
    if (!markDone) { a.walk = {}; }
  }
  if (s && s.kind === 'set') {
    setLog(a.idx).done = markDone;
    const nx = steps[a.idx + 1];
    if (markDone && nx && nx.kind === 'set' && s.item.restSeconds > 0) {
      resting = { until: Date.now() + s.item.restSeconds * 1000, total: s.item.restSeconds };
    }
  }
  a.idx++;
  save(); renderPlayer();
}

function finishSession() {
  const a = state.active;
  if ($('#fin-notes')) a.notes = $('#fin-notes').value.trim();
  const before = bests();
  const sess = {
    id: a.id, date: a.date, workoutId: a.workoutId, name: wName(a.workoutId), status: 'done', variant: trackOf(a.workoutId), short: a.short, start: a.start, end: Date.now(),
    difficulty: a.difficulty, notes: a.notes, sets: [], walk: null,
  };
  steps.forEach((s, i) => {
    const L = a.log[i];
    if (s.kind === 'set' && L && L.done) sess.sets.push({ ex: s.exId, set: s.set, weight: L.weight || 0, reps: L.reps ?? null, secs: L.secs ?? null });
  });
  if (a.walk.minutes > 0) sess.walk = { minutes: Math.round(a.walk.minutes * 10) / 10, miles: a.walk.miles || null };
  if (!sess.sets.length && !sess.walk) { toast('Nothing was logged — finish at least one step, or discard'); return; }
  state.sessions.push(sess);
  state.active = null;
  if (!state.startDate) state.startDate = sess.date;
  save();

  const after = bests(), cw = cardioWords();
  const pbs = Object.keys(after).filter((k) => before[k] && bestText(k, after[k]) !== bestText(k, before[k]))
    .map((k) => `${k === '_walk' ? cw.best : ex(k).name}: ${bestText(k, after[k])}`);
  const ws = weekStats(mondayOf(sess.date)), wt = weekTargets();
  let extra = '';
  // Only a plan whose walks follow the "Walk length" setting (the starter plan) offers to lengthen them.
  const tgt = state.settings.walkTarget, walkMax = usesWalkSetting() ? plan.program.walkMaxMinutes : 0;
  if (sess.walk && !isAsg(sess.workoutId) && !sess.short && sess.difficulty !== 'hard' && sess.difficulty && programWeek(sess.date) >= 3 && tgt < walkMax && sess.walk.minutes >= tgt) {
    extra = `<div class="card" style="text-align:left"><h3>Ready for a longer walk?</h3><p>That one felt ${sess.difficulty === 'easy' ? 'easy' : 'about right'}. The plan builds gradually toward ${walkMax} minutes — only move up if ${tgt} minutes feels comfortable.</p>
      <button class="btn block" data-act="walk-up">Make my walks ${Math.min(walkMax, tgt + 5)} minutes</button></div>`;
  }
  closePlayer();
  openModal(`<div class="celebrate"><div class="tick">✓</div><h2>${sess.short ? 'Short session done' : 'Workout complete'}</h2>
    <p>${esc(sName(sess))} · ${esc(sessionLine(sess))}</p>
    ${pbs.length ? `<p class="pb">New personal best${pbs.length > 1 ? 's' : ''}:<br>${pbs.map(esc).join('<br>')}</p>` : ''}
    <div class="stat-row" style="margin-bottom:14px">${wt.strength || ws.strength ? `<div class="stat"><b>${ws.strength}/${wt.strength}</b><span>Strength this week</span></div>` : ''}
    ${wt.walks || ws.walks ? `<div class="stat"><b>${ws.walks}/${wt.walks}</b><span>${cw.many} this week</span></div>` : ''}</div>
    ${extra}<div class="stack"><button class="btn primary block" data-act="copy-report" data-id="${esc(sess.id)}">Copy report for your assistant</button>
    <button class="btn block" data-act="close-modal">Done</button></div>
    <p class="tiny">Paste the report into your assistant's chat. That is how it keeps your plan on track.</p></div>`);
  beep(3);
}

// One ticker drives every clock on screen. Times come from timestamps, so they stay right if the screen sleeps.
function tick() {
  if (!playerOpen || !state.active) return;
  const c = $('#clock'), sub = $('#clock-sub'), now = Date.now();
  if (resting) {
    const left = (resting.until - now) / 1000;
    if (left <= 0) { resting = null; beep(2); renderPlayer(); return; }
    if (c) c.textContent = fmtClock(left);
    return;
  }
  const s = steps[state.active.idx];
  if (!s) return;
  if (timer && timer.type === 'count' && s.kind === 'timed' && s.dur) {
    const total = s.dur.secs * s.dur.sides, el = (now - timer.start) / 1000;
    if (s.dur.sides > 1 && !timer.half && el >= s.dur.secs) { timer.half = true; beep(1); }
    if (el >= total) { timer = null; beep(2); advance(true); return; }
    if (c) c.textContent = fmtClock(total - el);
    if (sub && s.dur.sides > 1) sub.innerHTML = timer.half ? `<b>Second ${esc(s.dur.side)}</b>` : `First ${esc(s.dur.side)}`;
  } else if (timer && timer.type === 'hold' && s.kind === 'set') {
    const el = Math.floor((now - timer.start) / 1000), out = $('#secs-out');
    if (!timer.lo && el >= s.r.lo) { timer.lo = true; beep(1); }
    if (!timer.hi && s.r.hi > s.r.lo && el >= s.r.hi) { timer.hi = true; beep(2); }
    if (out) out.firstChild.textContent = el;
  } else if (s.kind === 'walk' && state.active.walk.startTs && !state.active.walk.endTs) {
    const el = (now - state.active.walk.startTs) / 1000, tgt = walkTarget() * 60;
    const easy = Math.max(60, Math.round(walkTarget() * 0.2) * 60);
    const stage = el < easy ? 0 : el < tgt - easy ? 1 : el < tgt ? 2 : 3;
    if (timer && timer.stage !== stage) { beep(stage === 3 ? 3 : 1); }
    timer = { type: 'walk', stage };
    if (c) c.textContent = fmtClock(el);
    if (sub) sub.innerHTML = (s.exId === WALK_EX
      ? ['Easy pace', '<b>Brisk but comfortable</b>', 'Easy pace to finish', '<b>Target reached</b> — finish when you like']
      : ['Easy to start', '<b>Steady effort</b>', 'Ease off to finish', '<b>Target reached</b> — finish when you like'])[stage];
  }
}
setInterval(tick, 250);

/* ---------------- Click routing ---------------- */

document.addEventListener('click', (e) => {
  if (e.target.id === 'modal') { closeModal(); return; }
  const tabBtn = e.target.closest('[data-tab]');
  if (tabBtn) { setTab(tabBtn.dataset.tab); return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  if (el.tagName === 'A' && el.getAttribute('href') === '#') e.preventDefault();
  const id = el.dataset.id, a = state.active;

  switch (el.dataset.act) {
    case 'settings': openSettings(); break;
    case 'save-settings': saveSettings(); break;
    case 'close-modal': closeModal(); break;
    case 'export': exportBackup(); break;
    case 'import': $('#import-file').click(); break;
    case 'confirm-import':
      if (pendingImport) {
        if (pendingImport.plan && !storePlan(pendingImport.plan)) break;
        state = pendingImport.state; pendingImport = null;
        save(); usePlan(); closeModal(); setTab('today'); toast('Backup restored');
      }
      break;

    case 'start': startSession(id, false); break;
    case 'start-short': startSession(id, true); break;
    case 'resume': primeAudio(); resting = null; showPlayer(); break;
    case 'discard':
      openModal(`<h2>Discard this session?</h2><p>Anything logged in it will be lost.</p><div class="stack">
        <button class="btn danger block" data-act="discard-yes">Discard</button><button class="btn block" data-act="close-modal">Keep it</button></div>`);
      break;
    case 'discard-yes': state.active = null; save(); closeModal(); render(); break;
    case 'skip':
      state.sessions.push({ id: uid(), date: today(), workoutId: id, name: wName(id), status: 'skipped', variant: trackOf(id), short: false, start: null, end: Date.now(), difficulty: null, notes: '', sets: [], walk: null });
      if (!state.startDate) state.startDate = today();
      save(); render(); toast('Marked as skipped. Back at it next session.');
      break;
    case 'pick': openPick(); break;
    case 'preview': openPreview(id); break;
    case 'howto': openModal(howtoHtml(ex(id))); break;
    case 'session': openSession(id); break;
    case 'delete-session': state.sessions = state.sessions.filter((s) => s.id !== id); save(); closeModal(); render(); toast('Entry deleted'); break;
    case 'checkin': openCheckin(id); break;
    case 'save-checkin': saveCheckin(); break;
    case 'delete-checkin': state.entries = state.entries.filter((s) => s.id !== id); save(); closeModal(); render(); break;
    // the assistant: briefing out, replies in
    case 'coach': openCoach(); break;
    case 'coach-brief': copyText(briefing(), 'Briefing copied. Paste it into your assistant.'); break;
    case 'coach-paste':
      if (navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard.readText().then((t) => { if (t && $('#coach-text')) $('#coach-text').value = t; else toast('Clipboard is empty'); })
          .catch(() => toast('Long-press the box and choose Paste'));
      } else toast('Long-press the box and choose Paste');
      break;
    case 'coach-check': checkCoach(); break;
    case 'coach-back': openCoach(coachText); break;
    case 'coach-copy-problems':
      if (coachProblems) copyText(`The app could not use that ${coachProblems.what}. Please fix these problems and send me the complete ${coachProblems.what} again, in the same format:\n${coachProblems.list.map((x) => '- ' + x).join('\n')}`, 'Problems copied');
      break;
    case 'assign-today': if (pendingAssign) { pendingAssign.date = today(); previewAssign(pendingAssign); } break;
    case 'assign-save':
      if (pendingAssign) {
        state.assignments.push(pendingAssign);
        if (state.assignments.length > 60) state.assignments = state.assignments.slice(-60);
        const d = pendingAssign.date; pendingAssign = null; coachText = '';
        save(); closeModal(); render(); toast(d === today() ? 'Added. It is on Today now.' : `Added for ${niceDate(d)}`);
      }
      break;
    case 'assign-delete':
      if (a && a.workoutId === id) { toast('Finish or discard the session in progress first'); break; }
      state.assignments = state.assignments.filter((x) => 'asg:' + x.id !== id);
      save(); closeModal(); render(); toast('Workout removed');
      break;
    case 'copy-report': { const s = state.sessions.find((x) => x.id === id); if (s) copyText(sessionReport(s), 'Report copied. Paste it to your assistant.'); break; }
    case 'walk-up': state.settings.walkTarget = Math.min(plan.program.walkMaxMinutes || state.settings.walkTarget, state.settings.walkTarget + 5); save(); closeModal(); render(); toast(`Walks are now ${state.settings.walkTarget} minutes`); break;

    // choosing, loading and sharing a plan
    case 'plan-menu': case 'plan-starter':
      if (a) { toast('Finish or discard the session in progress first'); break; }
      if (el.dataset.act === 'plan-menu') openPlanMenu(); else openStarterSetup();
      break;
    case 'plan-starter-go': {
      const w = weightList($('#starter-weights').value.split(/[,;\s]+/).filter(Boolean));
      state.settings.weights = w;
      state.settings.preferBodyweight = !w.length; // no dumbbells: line up the bodyweight versions
      installPlan('starter', null, false);
      break;
    }
    case 'plan-copy': copyText(JSON.stringify(exportPlan()), 'Plan copied'); break;
    case 'plan-use': if (pendingPlan) { const p = pendingPlan; pendingPlan = null; coachText = ''; installPlan('custom', p, el.dataset.keep === '1'); } break;

    // the tour
    case 'tour-next': tourNext(); break;
    case 'tour-skip': tourEnd(); break;
    case 'tour-open': openTour(); break;
    case 'tour-again': state.settings.tourDone = false; tourIdx = 0; save(); render(); break;

    case 'install':
      if (installEvt) { const evt = installEvt; installEvt = null; evt.prompt(); if (evt.userChoice) evt.userChoice.then(() => render()).catch(() => {}); }
      else openInstallHelp();
      break;
    case 'install-hide': state.settings.hideInstall = true; save(); render(); break;
    case 'share': {
      const url = location.href.split(/[?#]/)[0];
      if (navigator.share) navigator.share({ title: 'The Long Game', text: 'A free workout app that runs a plan built around you. No ads, no account.', url }).catch(() => {});
      else copyText(url, 'Link copied');
      break;
    }
    case 'erase':
      openModal(`<h2>Erase everything?</h2><p>This removes your plan, your ${state.sessions.length} sessions and ${state.entries.length} check-ins from this phone. It can't be undone. Save a backup file first if you might want them back.</p>
        <div class="stack"><button class="btn danger block" data-act="erase-yes">Erase everything</button><button class="btn block" data-act="close-modal">Keep it</button></div>`);
      break;
    case 'erase-yes':
      try { localStorage.removeItem(STORE_KEY); localStorage.removeItem(PLAN_KEY); } catch (err) { /* ignore */ }
      state = blank(); customPlan = null; usePlan(); closeModal(); setTab('today'); toast('Everything on this phone was erased');
      break;

    // player
    case 'pause': readWalkInputs(); save(); closePlayer(); break;
    case 'next': advance(true); break;
    case 'skip-step': advance(false); break;
    case 'prev': if (a && a.idx > 0) { readWalkInputs(); timer = null; a.idx--; save(); renderPlayer(); } break;
    case 'rest-skip': resting = null; renderPlayer(); break;
    case 'rest-add': if (resting) { resting.until += 15000; tick(); } break;
    case 'count-toggle': timer = timer && timer.type === 'count' ? null : { type: 'count', start: Date.now() }; renderPlayer(); break;
    case 'hold-toggle': {
      const L = setLog(a.idx);
      if (timer && timer.type === 'hold') { L.secs = Math.max(1, Math.floor((Date.now() - timer.start) / 1000)); timer = null; save(); }
      else timer = { type: 'hold', start: Date.now() };
      renderPlayer();
      break;
    }
    case 'weight': setLog(a.idx).weight = Number(el.dataset.w); save(); renderPlayer(); break;
    case 'weight-step': { const L = setLog(a.idx); L.weight = clamp(L.weight + Number(el.dataset.d), 0, 1000); $('#wt-out').firstChild.textContent = fmtLb(L.weight); save(); break; }
    case 'weight-other':
      openModal(`<h2>Weight for this set</h2><label class="field"><span>Weight in lb</span><input type="number" inputmode="decimal" min="0" max="1000" step="any" id="wt-input" value="${setLog(a.idx).weight || ''}"></label>
        <div class="stack"><button class="btn primary block" data-act="weight-save">Use this weight</button><button class="btn block" data-act="close-modal">Cancel</button></div>`);
      break;
    case 'weight-save': { const v = num($('#wt-input').value); setLog(a.idx).weight = v > 0 ? clamp(Math.round(v * 4) / 4, 0, 1000) : 0; save(); closeModal(); renderPlayer(); break; }
    case 'reps': { const L = setLog(a.idx); L.reps = clamp(L.reps + Number(el.dataset.d), 0, 200); $('#reps-out').firstChild.textContent = L.reps; save(); break; }
    case 'secs': { const L = setLog(a.idx); timer = null; L.secs = clamp(L.secs + Number(el.dataset.d), 0, 3600); $('#secs-out').firstChild.textContent = L.secs; save(); break; }
    case 'walk-start': a.walk = { startTs: Date.now() }; timer = null; save(); renderPlayer(); break;
    case 'walk-stop':
      a.walk.endTs = Date.now();
      a.walk.minutes = Math.max(1, Math.round((a.walk.endTs - a.walk.startTs) / 60000));
      timer = null; save(); renderPlayer();
      break;
    case 'diff': a.notes = $('#fin-notes').value; a.difficulty = el.dataset.k; save(); renderPlayer(); break;
    case 'finish': finishSession(); break;
  }
});

// Version pickers (Today card and Plan schedule). The pick is saved for that one date only.
document.addEventListener('change', (e) => {
  const el = e.target.closest ? e.target.closest('[data-change="version"]') : null;
  if (!el || !isYmd(el.dataset.date)) return;
  const d = el.dataset.date;
  setDayVersion(d, el.value);
  save(); render();
  toast(`${versionOf(plannedId(d))} for ${d === today() ? 'today' : niceDate(d)}. Other days are unchanged.`);
});

/* ---------------- Start ---------------- */

async function boot() {
  try {
    const res = await fetch('plan.json');
    if (!res.ok) throw new Error(res.status);
    starter = cleanPlan(await res.json()).plan;
    if (!starter) throw new Error('bad plan');
  } catch (e) {
    $('#view').innerHTML = '<div class="empty">Could not load the app. Open it once with signal, then it works offline.</div>';
    return;
  }
  customPlan = readStoredPlan(); // checked against the built-in library, so it has to come after the starter
  usePlan();
  depth = landedDepth(); queueSync(); // tidy up if the page was reloaded with a layer open
  render();
}
boot();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
