// Bootstrap: renderer, screens, menu cinematic, settings UI, HUD, main loop.
import * as THREE from 'three';
import { Environment } from './environment.js';
import { PostFX } from './postfx.js';
import { Game } from './game.js';
import { AudioEngine } from './audio.js';
import { loadSettings, getSettings, setSetting, resetSettings, onSettingsChange, PRESETS } from './settings.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

// ---------------------------------------------------------------- state
const settings = loadSettings();
const audio = new AudioEngine();

let mode = 'loading'; // loading | menu | settings | controls | credits | game | pause | gameover
let settingsReturn = 'menu';
let cinematicActive = true; // orbit camera only when not in a paused session
let time = 0;
let fpsAcc = 0, fpsN = 0, fpsVal = 60;

// ---------------------------------------------------------------- renderer
const canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({
  canvas, antialias: false, powerPreference: 'high-performance', stencil: false,
});
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(settings.fov, 1, 0.05, 500);
camera.rotation.order = 'YXZ';

const env = new Environment(scene, renderer);
const postfx = new PostFX(renderer, scene, camera);

const hooks = {
  lockTarget: () => canvas,
  onStats: (s) => hudUpdate(s),
  onHitmarker: (kill) => showHitmarker(kill),
  onDamage: () => damageFlash(),
  onAnnounce: (text, dur) => announce(text, dur),
  onWaveBanner: (n) => waveBanner(n),
  onGameOver: (stats) => gameOver(stats),
  onFlash: () => {},
  onWaveCleared: () => { if (!game.gameOver) openShop(true); },
};

const game = new Game({ scene, camera, env, audio, settings, hooks });

// apply initial graphics settings
applyGraphics();

// ---------------------------------------------------------------- resize
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  const dpr = Math.min((window.devicePixelRatio || 1) * (getSettings().scale / 100), 2.5);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  postfx.resize();
}
window.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- screens
function showScreen(id) {
  $$('.screen').forEach((el) => {
    if (el.id === id) el.classList.add('active');
    else el.classList.remove('active');
  });
}

function setMode(m) {
  mode = m;
  const session = !cinematicActive; // an active run (not menu browsing)
  $('#hud').classList.toggle('hidden', m !== 'game');
  // keep viewmodel visible during the whole run (pause, gameover, settings-from-pause)
  if (game.gunMount) game.gunMount.visible = session && m !== 'menu';
  if (game.flashlight) {
    const want = session && m !== 'menu' && game.flashOn;
    game.flashlight.intensity = want ? 70 : 0;
  }
}

// ---------------------------------------------------------------- settings UI
function bindSettingsUI() {
  const s = getSettings();

  const segs = {
    'seg-preset': 'preset',
    'seg-shadows': 'shadows',
  };
  for (const [id, key] of Object.entries(segs)) {
    const root = $('#' + id);
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      audio.uiClick();
      let v = b.dataset.val;
      if (key === 'shadows') v = parseInt(v, 10);
      setSetting(key, v);
    });
  }

  const sliders = {
    'set-scale': ['scale', (v) => `${v}%`],
    'set-bloom': ['bloom', (v) => `${v}%`],
    'set-fog': ['fog', (v) => `${v}%`],
    'set-fov': ['fov', (v) => `${v}°`],
    'set-sens': ['sens', (v) => `${(v / 100).toFixed(2)}×`],
    'set-vol': ['vol', (v) => `${v}%`],
    'set-sfx': ['sfx', (v) => `${v}%`],
    'set-amb': ['amb', (v) => `${v}%`],
  };
  for (const [id, [key, fmt]] of Object.entries(sliders)) {
    const el = $('#' + id);
    el.addEventListener('input', () => setSetting(key, parseInt(el.value, 10)));
    el._fmt = fmt; el._key = key;
  }

  const toggles = {
    'set-fxaa': 'fxaa',
    'set-env': 'env',
    'set-fps': 'showFps',
    'set-invy': 'invY',
    'set-shake': 'shake',
    'set-autoreload': 'autoReload',
  };
  for (const [id, key] of Object.entries(toggles)) {
    $('#' + id).addEventListener('click', () => {
      audio.uiClick();
      setSetting(key, !getSettings()[key]);
    });
  }

  // tabs
  $$('.tab').forEach((t) => t.addEventListener('click', () => {
    audio.uiClick();
    $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
    $$('.tab-pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === t.dataset.tab));
  }));

  $('#btn-settings-back').addEventListener('click', () => {
    audio.uiClick();
    if (settingsReturn === 'pause') { showScreen('screen-pause'); setMode('pause'); }
    else { showScreen('screen-menu'); setMode('menu'); }
  });
  $('#btn-settings-reset').addEventListener('click', () => {
    audio.uiClick();
    resetSettings();
  });

  onSettingsChange(() => syncSettingsUI());
  syncSettingsUI();
}

function syncSettingsUI() {
  const s = getSettings();
  // segments
  for (const [id, key] of [['seg-preset', 'preset'], ['seg-shadows', 'shadows']]) {
    $('#' + id).querySelectorAll('button').forEach((b) => {
      const v = key === 'shadows' ? parseInt(b.dataset.val, 10) : b.dataset.val;
      b.classList.toggle('active', s[key] === v);
    });
  }
  // sliders
  $$('.panel input[type=range]').forEach((el) => {
    if (!el._key) return;
    el.value = s[el._key];
    const min = +el.min, max = +el.max;
    el.style.setProperty('--fill', `${((s[el._key] - min) / (max - min)) * 100}%`);
    const out = $('#out-' + el._key.replace(/^set-/, '').replace('set-', ''));
    // outputs are named out-scale, out-bloom… keyed by slider id minus 'set-'
    const outId = 'out-' + el.id.replace('set-', '');
    const o = $('#' + outId);
    if (o) o.textContent = el._fmt ? el._fmt(s[el._key]) : s[el._key];
  });
  // toggles
  for (const [id, key] of [
    ['set-fxaa', 'fxaa'], ['set-env', 'env'], ['set-fps', 'showFps'],
    ['set-invy', 'invY'], ['set-shake', 'shake'], ['set-autoreload', 'autoReload'],
  ]) $('#' + id).classList.toggle('on', !!s[key]);

  applyGraphics();
}

function applyGraphics() {
  const s = getSettings();
  env.applyGraphics(s);
  postfx.applyGraphics(s);
  game && (game.settings = s);
  resize();
}

// ---------------------------------------------------------------- HUD
let lastStats = null;
function hudUpdate(s) {
  lastStats = s;
  $('#hp-num').textContent = s.hp;
  const fill = $('#hp-fill');
  fill.style.width = s.hp + '%';
  fill.classList.toggle('warn', s.hp <= 60 && s.hp > 30);
  fill.classList.toggle('crit', s.hp <= 30);
  $('#ammo-mag').textContent = String(s.mag).padStart(2, '0');
  $('#ammo-reserve').textContent = s.reserve;
  if (s.ammoLabel) $('#ammo-label').textContent = s.ammoLabel;
  $('#hud-score').textContent = s.score;
  $('#hud-wave').textContent = s.wave;
  $('#hud-alive').textContent = s.alive;
  $('#reload-hint').classList.toggle('hidden', !s.reloading);
  $('#crosshair').style.setProperty('--gap', `${7 + s.spread * 26}px`);
  $('#vignette-low').classList.toggle('on', s.lowHp > 0);
}

function showHitmarker(kill) {
  const hm = $('#hitmarker');
  hm.classList.remove('show', 'kill');
  void hm.offsetWidth; // restart animation
  if (kill) hm.classList.add('kill');
  hm.classList.add('show');
}

function damageFlash() {
  const v = $('#vignette-damage');
  v.classList.add('hit');
  setTimeout(() => v.classList.remove('hit'), 90);
}

let announceTimer = null;
function announce(text, dur = 2.5) {
  const el = $('#announce');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => el.classList.add('hidden'), dur * 1000);
}

function waveBanner(n) {
  $('#wb-num').textContent = n;
  const b = $('#wave-banner');
  b.classList.remove('hidden');
  // re-trigger animation
  const t = b.querySelector('.wb-title');
  t.style.animation = 'none';
  void t.offsetWidth;
  t.style.animation = '';
  setTimeout(() => b.classList.add('hidden'), 2600);
}

// ---------------------------------------------------------------- records
function loadRecords() {
  try { return JSON.parse(localStorage.getItem('dead-sector-records')) || { wave: 0, score: 0 }; }
  catch { return { wave: 0, score: 0 }; }
}
function saveRecords(stats) {
  const r = loadRecords();
  r.wave = Math.max(r.wave || 0, stats.wave);
  r.score = Math.max(r.score || 0, stats.score);
  try { localStorage.setItem('dead-sector-records', JSON.stringify(r)); } catch {}
  $('#stat-best').textContent = r.wave;
  $('#stat-score').textContent = r.score;
}

function gameOver(stats) {
  setMode('gameover');
  $('#go-score').textContent = stats.score;
  $('#go-wave').textContent = stats.wave;
  $('#go-kills').textContent = stats.kills;
  $('#go-headshots').textContent = stats.headshots;
  saveRecords(stats);
  showScreen('screen-gameover');
}

// ---------------------------------------------------------------- menu cinematic
const cine = { angle: Math.PI * 0.25, height: 9, radius: 34 };
const lookTarget = new THREE.Vector3(0, 1.5, 0);
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

function updateCinematic(dt) {
  cine.angle += dt * 0.045;
  const x = Math.sin(cine.angle) * cine.radius;
  const z = Math.cos(cine.angle) * cine.radius;
  const y = cine.height + Math.sin(time * 0.3) * 1.2;

  game.playerObj.position.set(x, y, z);
  game.playerObj.rotation.y = 0;
  camera.position.set(0, 0, 0);
  _m.lookAt(game.playerObj.position, lookTarget, new THREE.Vector3(0, 1, 0));
  _q.setFromRotationMatrix(_m);
  _e.setFromQuaternion(_q, 'YXZ');
  game.playerObj.rotation.y = _e.y;
  camera.rotation.x = _e.x;
  camera.rotation.z = 0;
  camera.fov += (70 - camera.fov) * Math.min(1, dt * 2);
  camera.updateProjectionMatrix();
}

// ---------------------------------------------------------------- actions
function lockPointer() {
  try {
    const p = canvas.requestPointerLock?.();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch { /* ignore */ }
}

async function startGame() {
  audio.resume();
  cinematicActive = false;
  setMode('game');
  showScreen('');
  game.start();
  game.gunMount.visible = true;
  lockPointer();
}

function resumeGame() {
  setMode('game');
  showScreen('');
  game.paused = false;
  audio.resume();
  lockPointer();
}

// ---------------------------------------------------------------- shop
let shopFrom = 'pause';

function openShop(auto = false) {
  if (game.gameOver) return;
  if (!auto && mode !== 'pause' && mode !== 'game') return;
  if (mode === 'shop') return;
  shopFrom = mode === 'game' ? 'game' : 'pause';
  game.paused = true;
  setMode('shop');
  showScreen('screen-shop');
  renderShop();
  $('#shop-hint').textContent = 'Оружие покупается один раз. Патроны и аптечки — за каждый выкуп.';
  document.exitPointerLock?.();
}

function closeShop() {
  showScreen('');
  if (shopFrom === 'game' && !game.gameOver) {
    setMode('game');
    game.paused = false;
    audio.resume();
    lockPointer();
  } else {
    setMode('pause');
    $('#pause-wave').textContent = game.wave || 1;
    $('#pause-score').textContent = game.score;
    $('#pause-kills').textContent = game.kills;
    showScreen('screen-pause');
  }
}

function renderShop() {
  $('#shop-score').textContent = game.score;
  const box = $('#shop-items');
  box.innerHTML = '';
  for (const item of game.shopItems()) {
    const el = document.createElement('button');
    const poor = game.score < item.price;
    el.className = 'shop-item' + (item.owned ? ' owned' : '') + (poor ? ' poor' : '');
    el.innerHTML = `<b>${item.name}</b><span>${item.desc}</span>` +
      `<em>${item.owned ? 'КУПЛЕНО' : item.price + ' очков'}</em>`;
    el.addEventListener('click', () => {
      audio.uiClick();
      const res = game.buy(item);
      if (!res.ok) $('#shop-hint').textContent = res.reason || 'недоступно';
      else if (res.bought) $('#shop-hint').textContent = `${item.name} куплено — переключение: клавиши 1-4`;
      else $('#shop-hint').textContent = 'Готово';
      renderShop();
    });
    box.appendChild(el);
  }
}

function quitToMenu() {
  game.stop();
  cinematicActive = true;
  setMode('menu');
  showScreen('screen-menu');
  $('#stat-best').textContent = loadRecords().wave;
  $('#stat-score').textContent = loadRecords().score;
}

// clicking the canvas while in game re-acquires pointer lock
canvas.addEventListener('click', () => {
  if (mode === 'game' && document.pointerLockElement !== canvas) lockPointer();
});

function openSettings(from) {
  settingsReturn = from;
  setMode('settings');
  showScreen('screen-settings');
}

// menu / modal buttons
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const a = btn.dataset.action;
  audio.init(); audio.resume(); audio.uiClick();
  switch (a) {
    case 'play': startGame(); break;
    case 'settings': openSettings(mode === 'pause' ? 'pause' : 'menu'); break;
    case 'controls': setMode('controls'); showScreen('screen-controls'); break;
    case 'credits': setMode('credits'); showScreen('screen-credits'); break;
    case 'back-menu': setMode('menu'); showScreen('screen-menu'); break;
    case 'resume': resumeGame(); break;
    case 'restart': startGame(); break;
    case 'quit-to-menu': quitToMenu(); break;
    case 'quit': window.close(); break;
    case 'open-shop': openShop(); break;
    case 'close-shop': closeShop(); break;
  }
});
document.addEventListener('pointerover', (e) => {
  if (e.target.closest('.mbtn, .fbtn, .tab, .seg button')) audio.uiHover();
});

// Esc / B handling outside pointer lock (menus)
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (mode === 'settings') $('#btn-settings-back').click();
    else if (mode === 'controls' || mode === 'credits') { setMode('menu'); showScreen('screen-menu'); }
    else if (mode === 'shop') closeShop();
  }
  if (e.code === 'KeyB') {
    if (mode === 'pause') openShop();
    else if (mode === 'shop') closeShop();
  }
});

// pointer lock lifecycle
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (!locked && mode === 'game' && !game.gameOver) {
    // user pressed Esc → pause
    game.paused = true;
    setMode('pause');
    $('#pause-wave').textContent = game.wave || 1;
    $('#pause-score').textContent = game.score;
    $('#pause-kills').textContent = game.kills;
    showScreen('screen-pause');
  }
});

// ---------------------------------------------------------------- boot
async function boot() {
  const fill = $('#load-fill');
  const status = $('#load-status');
  const prog = (p, txt) => {
    fill.style.width = Math.round(p * 100) + '%';
    if (txt) status.textContent = txt;
  };
  prog(0.05, 'создание мира…');
  await new Promise((r) => setTimeout(r, 60));
  try {
    await game.load(prog);
  } catch (err) {
    console.error(err);
    status.textContent = 'ошибка загрузки моделей: ' + err.message;
    return;
  }
  prog(1, 'готово');
  bindSettingsUI();
  const rec = loadRecords();
  $('#stat-best').textContent = rec.wave;
  $('#stat-score').textContent = rec.score;

  audio.init();
  audio.setVolumes(settings.vol / 100, settings.sfx / 100, settings.amb / 100);
  audio.startAmbient();

  setTimeout(() => {
    setMode('menu');
    showScreen('screen-menu');
  }, 350);
}

onSettingsChange((s) => {
  audio.setVolumes(s.vol / 100, s.sfx / 100, s.amb / 100);
});

// ---------------------------------------------------------------- loop
const clock = new THREE.Clock();

function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(clock.getDelta(), 0.1);
  time += dt;

  const cineModes = mode === 'menu' || mode === 'settings' || mode === 'controls' || mode === 'credits' || mode === 'loading';
  if (cinematicActive && cineModes) {
    updateCinematic(dt);
  } else if (mode === 'game') {
    game.update(dt);
  }
  // pause/gameover: world frozen but rendered

  env.update(dt, camera.position);
  postfx.update(dt, time);
  postfx.render(dt);

  // fps
  if (getSettings().showFps) {
    fpsAcc += dt; fpsN++;
    if (fpsAcc >= 0.5) {
      fpsVal = Math.round(fpsN / fpsAcc);
      fpsAcc = 0; fpsN = 0;
      const el = $('#fps');
      el.classList.remove('hidden');
      el.textContent = fpsVal + ' FPS';
    }
  } else $('#fps').classList.add('hidden');
}

boot();
tick();

// debug handle (harmless in production)
window.__ds = {
  game,
  env,
  THREE,
  get mode() { return mode; },
  stats: () => ({ mode, paused: game.paused, enabled: game.enabled, t: time, lock: !!document.pointerLockElement }),
  cineOff: () => { cinematicActive = false; },
  shopOpen: (auto) => openShop(!!auto),
  // in-page capture: Page.captureScreenshot kills SwiftShader on this scene,
  // reading the WebGL canvas right after a render is safe
  grab: () => {
    if (new URLSearchParams(location.search).has('plain')) {
      renderer.render(scene, camera); // bypass postfx (its readback crashes SwiftShader)
    } else {
      postfx.render(1 / 60);
    }
    return renderer.domElement.toDataURL('image/png');
  },
};
