/*! For the licences see ucm.js.LICENSE.txt */
// Unhappy Condiment Marriage in a web page: the whole game as WebAssembly (glue.c), and here the little that it needs around it.
//
// All that a page has to have is a canvas, and bare.html has nothing else: there the game begins as soon as it is loaded, and is
// heard from the first key, click or touch on. page.html has more, which is used here if it is there: #packed, the program itself,
// #start for loading and direct demo/dam launches, #hands to play with on a touch screen, and #log.
//
// The options are those of the desktop program: ?demo, ?dam, ?mute, ?scale=1.5, ?hand-at=2. For tests, ?frames=60&seed=5.
const options = new URLSearchParams(location.search);
const $ = id => document.getElementById(id);
const canvas = document.querySelector('canvas'), waits = $('start'), hands = $('hands');
const say = text => { if ($('log')) $('log').textContent += text + '\n'; else console.log(text); };

let game, running = false, last = 0, time = 0;
const bytes = (at, n) => new Uint8Array(game.memory.buffer, at, n);
function text(at) { const b = new Uint8Array(game.memory.buffer); let end = at; while (b[end]) end++; return new TextDecoder().decode(b.subarray(at, end)); }

const unpack = async data => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
async function load() { // out of the page, or from ucm.wasm next to this file
  const packed = $('packed')?.textContent;
  if (packed) return unpack(Uint8Array.from(atob(packed), c => c.charCodeAt(0)));
  const answer = await fetch(new URL('ucm.wasm' + new URL(import.meta.url).search, import.meta.url)); // that of the same version
  if (!answer.ok) throw Error(`${answer.url}: ${answer.status}`);
  return answer.arrayBuffer();
}

async function start() {
  const { module, instance } = await WebAssembly.instantiate(await load(), { env: { host_throw() { throw Error(text(game.dam_error())); } } });
  game = instance.exports;
  const [hog, pig] = await Promise.all(['damrun.hog', 'damrun.pig'].map(name => unpack(WebAssembly.Module.customSections(module, name)[0]))); // build.sh has put them in there
  const put = data => { const at = game.malloc(data.length); bytes(at, data.length).set(data); return at; };
  const seed = +(options.get('seed') ?? Date.now() % 1e9);
  if (options.has('scale')) scales.splice(0, Infinity, Math.min(3, Math.max(0.5, +options.get('scale') || 1)));
  const failed = game.ucm_start(scales[0], seed, put(hog), hog.length, put(pig), pig.length);
  if (failed < 0) throw Error('There is not enough memory for the game.');
  if (options.has('demo')) game.ucm_demo();
  else if (options.has('dam')) game.ucm_dam(seed);
  show();
  syncTouchControls();
  if (options.has('frames')) return record(+options.get('frames'));
  if (waits && !game.ucm_on_title()) {
    $('go').textContent = byHand() ? 'Tap to begin' : 'Click or press Enter';
    $('also').hidden = false;
    waits.onclick = begin;
  } else {
    if (waits) waits.hidden = true;
    running = true;
    last = performance.now();
  }
  requestAnimationFrame(frame);
}

function begin() { // with a key, a click or a touch, or else the browser allows no sound
  if (!game || options.has('frames')) return;
  if (!audio && !options.has('mute')) {
    audio = new AudioContext({ sampleRate: RATE });
    loud = new GainNode(audio);
    loud.connect(audio.destination);
  }
  audio?.resume();
  if (running) return;
  if (game.ucm_wants_mouse()) lock();
  waits.hidden = true;
  running = true;
}

// ---- picture: it is drawn smaller where that would otherwise take longer than there is time for ----
const scales = [1, 0.875, 0.75, 0.625, 0.5], ENOUGH = 14, PLENTY = 8.5; // so many milliseconds for everything
let size = 0, took = [], easy = 0, image, context;
function show() {
  const at = game.ucm_picture(), w = game.ucm_width(), h = game.ucm_height();
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  if (image?.data.buffer !== game.memory.buffer || image.data.byteOffset !== at || image.width !== w) image = new ImageData(new Uint8ClampedArray(game.memory.buffer, at, w * h * 4), w, h);
  context ??= canvas.getContext('2d', { alpha: false }); // from then on it is black where there is nothing yet
  context.putImageData(image, 0, 0);
}
function watch(milliseconds) { // the middle one of every two dozen counts, not one that something else has held up
  if (took.push(milliseconds) < 24) return;
  const middle = took.sort((a, b) => a - b)[12], would = to => middle * (scales[to] / scales[size]) ** 2;
  let to = size;
  took = [];
  while (to < scales.length - 1 && would(to) > ENOUGH) to++;
  easy = size && would(size - 1) < PLENTY ? easy + 1 : 0;
  if (easy === 10) to = size - 1;
  if (to === size || game.ucm_scale(scales[to])) return;
  size = to;
  easy = 0;
}

// ---- sound: blocks of it, kept a little ahead; further where a block has come too late ----
const RATE = 44100, BLOCK = 512;
let audio = null, loud = null, soundAt = 0, ahead = 0.045, quiet = 0;
function play(seconds) {
  if (audio?.state !== 'running') { // the music keeps going, because the dam run goes by it
    for (quiet = Math.min(quiet + seconds * RATE, 2 * RATE); quiet >= BLOCK; quiet -= BLOCK) game.ucm_sound(BLOCK);
    return;
  }
  const late = audio.currentTime - soundAt;
  if (late > 0) {
    if (late < 0.3) ahead = Math.min(0.12, ahead + 0.01); // more than that, and the page was out of sight
    soundAt = audio.currentTime + 0.02;
  }
  for (; soundAt < audio.currentTime + ahead; soundAt += BLOCK / RATE) {
    const buffer = audio.createBuffer(2, BLOCK, RATE), left = buffer.getChannelData(0), right = buffer.getChannelData(1);
    const s = new Float32Array(game.memory.buffer, game.ucm_sound(BLOCK), BLOCK * 2);
    for (let i = 0; i < BLOCK; i++) { left[i] = s[i * 2]; right[i] = s[i * 2 + 1]; }
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(loud);
    source.start(soundAt);
  }
}

// ---- time ----
function frame(now) {
  requestAnimationFrame(frame);
  if (!running) { last = now; if (gamepad()?.buttons.some(b => b.pressed)) begin(); return; }
  if (now - last < 10.5) return; // a screen that is faster than that gets every second picture
  const seconds = Math.min(0.25, (now - last) / 1000), from = performance.now();
  last = now;
  try {
    step(seconds);
    play(seconds);
    show();
    syncTouchControls();
  } catch (e) { running = false; say(e.message); throw e; }
  watch(performance.now() - from);
}
function step(seconds) {
  time += seconds;
  const wants = game.ucm_wants_mouse(), p = controls(game.ucm_in_run());
  game.ucm_update(seconds, p.keys, p.pad, p.back, p.shows, p.hand, p.run, buttons, p.x, p.y, ...p.sticks, p.roll);
  if (game.ucm_wants_mouse() && !wants) lock();
  else if (!game.ucm_wants_mouse() && document.pointerLockElement) { letGo = true; document.exitPointerLock(); }
}

// ---- keyboard, mouse and gamepad, as in frontend/raylib/main.c, but for Ctrl: with W that would close the page ----
const [RIGHT, LEFT, UP, DOWN, KICK, PUNCH, SELECT, START] = [1, 2, 4, 8, 16, 32, 64, 128]; // DD_KEY_* in core/include/dojoduel.h
const FIGHT = { KeyD: RIGHT, KeyA: LEFT, KeyW: UP, KeyS: DOWN, KeyJ: PUNCH, KeyZ: PUNCH, Comma: PUNCH, KeyL: KICK, KeyX: KICK, Period: KICK, Enter: START, NumpadEnter: START, ShiftRight: SELECT, Tab: SELECT };
const ARROWS = { ArrowRight: RIGHT, ArrowLeft: LEFT, ArrowUp: UP, ArrowDown: DOWN }, RUN = { Space: PUNCH, ShiftLeft: KICK };
const OTHERS = ['Escape', 'KeyK', 'F1', 'F9', 'KeyF', 'KeyM', 'KeyQ', 'KeyE']; // the rest of those that do something here
const down = new Set(), fresh = new Set(); // what is held, and what has gone down since the last step
const BUTTON = [1, 0, 2]; // left, middle and right
const gamepad = () => [...navigator.getGamepads?.() ?? []].find(g => g?.connected && g.mapping === 'standard');
let escaped = false, has = false, letGo = false, buttons = 0, moveX = 0, moveY = 0, handAt = +(options.get('hand-at') ?? NaN);

function controls(run) {
  const held = code => down.has(code) || fresh.has(code), of = keys => Object.keys(keys).reduce((k, code) => held(code) ? k | keys[code] : k, 0);
  const p = { keys: of(FIGHT) | of(run ? RUN : ARROWS), pad: 0, back: held('Escape') || escaped, shows: held('KeyK') || held('F1'), hand: fresh.has('F9') || time >= handAt, run: fresh.has('KeyD'), roll: held('KeyE') - held('KeyQ') };
  p.x = Math.trunc(moveX); p.y = Math.trunc(moveY); // less than one is kept for later
  moveX -= p.x; moveY -= p.y;
  if (time >= handAt) handAt = NaN;
  let fly = [0, 0], turn = [held('ArrowRight') - held('ArrowLeft'), held('ArrowDown') - held('ArrowUp')];
  const pad = gamepad();
  if (pad) {
    const on = pad.buttons.map(b => b.pressed), [x = 0, y = 0, x2 = 0, y2 = 0] = pad.axes;
    p.pad = (on[15] || x > 0.5 ? RIGHT : 0) | (on[14] || x < -0.5 ? LEFT : 0) | (on[12] || y < -0.5 ? UP : 0) | (on[13] || y > 0.5 ? DOWN : 0) | (on[0] || on[2] || run && on[7] ? PUNCH : 0) |
      (on[1] || on[3] || run && on[6] ? KICK : 0) | (on[9] ? START : 0);
    if (!audio && (p.pad & (START | PUNCH | KICK)) && game.ucm_on_title()) begin();
    p.back ||= on[8];
    if (!p.roll) p.roll = on[5] - on[4];
    if (!turn[0] && !turn[1]) turn = [x2, y2];
    fly = [x, y];
  }
  if (run) {
    if (finger) fly = finger;
    p.keys |= [...fingers.values()].reduce((k, button) => k | button.key, 0) | tapped;
    p.back ||= tapped === 'back';
  } else if (game.ucm_on_title()) {
    p.keys |= tapped;
  }
  tapped = 0;
  p.sticks = [...fly, ...turn];
  fresh.clear();
  escaped = false;
  return p;
}
function lock() {
  if (byHand()) return; // it would hold the fingers, too
  try { document.body.requestPointerLock()?.catch?.(() => {}); } catch {} // where it is not allowed, the arrow keys turn the ship as well
}
function release() {
  down.clear();
  buttons = 0;
  releaseTouches();
}
function fill() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().then(() => navigator.keyboard?.lock?.(['Escape'])).catch(() => {}); // or Esc would only leave the full screen
}

// ---- Tap to start. Only the dam run uses the stick and weapon buttons. ----
const byHand = on => { if (on !== undefined) document.body.classList.toggle('touch', on); return document.body.classList.contains('touch'); };
const fingers = new Map(); // which of them holds which button: its key, and what one sees of it
const reactorPresses = new Map();
let finger = null, thumb = null, base, tapped = 0;
function reactor(e, tap) {
  const box = canvas.getBoundingClientRect();
  return box.width && box.height && game.ucm_reactor((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height, tap);
}
// Give the reactor priority over the invisible stick and weapon regions, including on the bare page.
addEventListener('pointerdown', e => {
  if (!running || e.button !== 0 || !game.ucm_in_run() || game.ucm_wants_mouse() || e.target.closest?.('[data-key]')) return;
  if (!reactor(e, 0)) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.pointerType === 'touch') byHand(true);
  reactorPresses.set(e.pointerId, { x: e.clientX, y: e.clientY });
  e.target.setPointerCapture?.(e.pointerId);
}, true);
function trackReactor(e) {
  const start = reactorPresses.get(e.pointerId);
  if (!start) return;
  const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12;
  if (moved || e.type !== 'pointermove') reactorPresses.delete(e.pointerId);
  if (!moved && e.type === 'pointerup' && running) reactor(e, 1);
}
for (const action of ['pointermove', 'pointerup', 'pointercancel']) addEventListener(action, trackReactor);
byHand(matchMedia('(hover: none) and (pointer: coarse)').matches);
addEventListener('pointerdown', e => {
  if (e.pointerType === 'touch') byHand(true);
  if (!running) return;
  if (game.ucm_on_title() && e.button === 0) {
    e.preventDefault();
    begin();
    tapped = START;
  } else if (e.pointerType === 'touch' && !game.ucm_in_run()) {
    e.preventDefault(); // suppress the synthetic mouse press too
  } else if (!hands && e.pointerType === 'touch') {
    const x = e.clientX / innerWidth;
    hold(e, x < 0.5 ? undefined : x < 0.75 ? PUNCH : KICK);
  }
});
function place(x, y) {
  const reach = 0.54 * Math.min(0.25 * Math.min(innerWidth, innerHeight), 132); // --size in page.html
  let dx = x - base[0], dy = y - base[1];
  const far = Math.hypot(dx, dy) / reach;
  if (far > 1) { base = [x - dx / far, y - dy / far]; dx /= far; dy /= far; } // it comes along, so that the way back is never long
  finger = [dx / reach, dy / reach];
  if (hands) $('knob').style.transform = `translate(${dx}px, ${dy}px)`;
}
function hold(e, key, seen) { // a button, or else the stick
  e.preventDefault();
  begin();
  if (key !== undefined) {
    fingers.set(e.pointerId, { key, seen });
    seen?.classList.add('down');
    tapped = seen?.id === 'leave' ? 'back' : tapped | key;
  } else if (thumb === null) {
    thumb = e.pointerId;
    base = [e.clientX, e.clientY];
    place(...base);
  }
}
function lift(id) {
  const button = fingers.get(id);
  fingers.delete(id);
  if (button?.seen && ![...fingers.values()].some(b => b.seen === button.seen)) button.seen.classList.remove('down');
  if (id === thumb) { finger = thumb = null; if (hands) $('knob').style.transform = ''; }
}
hands?.addEventListener('pointerdown', e => {
  if (!running || !game.ucm_in_run()) return;
  const button = e.target.closest('[data-key]');
  hold(e, button ? +button.dataset.key : undefined, button);
});
addEventListener('pointermove', e => { if (e.pointerId === thumb) place(e.clientX, e.clientY); });
for (const end of ['pointerup', 'pointercancel']) addEventListener(end, e => lift(e.pointerId));
addEventListener('pointerup', () => { if (running) begin(); }); // it is only as a finger is lifted that some browsers allow the sound
function releaseTouches() {
  reactorPresses.clear();
  for (const id of [thumb, ...fingers.keys()]) lift(id);
  tapped = 0;
}
let shown = -1;
function syncTouchControls() {
  const run = game.ucm_in_run();
  if (shown === run) return;
  shown = run;
  if (!run) releaseTouches();
  if (hands) hands.hidden = !run;
}

addEventListener('keydown', e => {
  if (!game || e.metaKey || e.ctrlKey || e.altKey) return;
  if (!running && e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
  if (game.ucm_in_run()) byHand(false);
  begin();
  if (e.code in FIGHT || e.code in ARROWS || e.code in RUN || OTHERS.includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  down.add(e.code);
  fresh.add(e.code);
  if (e.code === 'KeyM' && loud) loud.gain.value = loud.gain.value ? 0 : 1;
  if (e.code === 'KeyF') fill();
  if (game.ucm_wants_mouse() && !document.pointerLockElement && e.code !== 'Escape') lock();
});
addEventListener('keyup', e => { if (e.key === 'Meta') release(); else down.delete(e.code); }); // while that one is held a Mac doesn't say when others are let go
addEventListener('blur', release);
addEventListener('mousedown', e => {
  if (!running) return;
  begin();
  buttons |= BUTTON[e.button];
  if (game.ucm_wants_mouse() && !document.pointerLockElement) lock();
});
addEventListener('mouseup', e => { buttons &= ~BUTTON[e.button]; });
addEventListener('mousemove', e => { if (document.pointerLockElement) { moveX += e.movementX; moveY += e.movementY; } });
addEventListener('contextmenu', e => e.preventDefault());
// Esc never gets here while the page has the mouse: the browser only takes that away
document.addEventListener('pointerlockchange', () => {
  const lost = has && !document.pointerLockElement; // where a page never gets it, there can be such an event all the same
  has = !!document.pointerLockElement;
  moveX = moveY = 0;
  if (lost && !letGo) setTimeout(() => { escaped ||= document.hasFocus() && !has; }, 50); // or it has gone because something else has come to the front
  letGo = false;
});

// ---- for tests: so many frames in even steps without anyone there, and what the picture comes to ----
function record(frames) {
  for (let i = 0; i < frames; i++) { step(1 / 60); play(1 / 60); show(); }
  let sum = 2166136261;
  for (const b of image.data) sum = Math.imul(sum ^ b, 16777619);
  if (waits) waits.hidden = true;
  say(`frame ${frames}: picture ${(sum >>> 0).toString(16).padStart(8, '0')}`);
}

start().catch(e => {
  if (!waits) throw e;
  $('go').textContent = 'Something went wrong';
  say(e.message);
});
