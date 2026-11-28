// Settings store — persisted in localStorage, applied live.
const KEY = 'dead-sector-settings-v1';

export const DEFAULTS = {
  // graphics
  preset: 'high',
  scale: 100,        // resolution scale %
  shadows: 2048,     // 0 | 1024 | 2048 | 4096
  bloom: 65,         // 0..100
  fog: 55,           // 0..100
  fxaa: true,
  env: true,
  fov: 75,
  showFps: false,
  // game
  sens: 100,         // 10..300  (÷100 → multiplier)
  invY: false,
  shake: true,
  autoReload: true,
  vol: 80,           // master %
  sfx: 85,
  amb: 60,
};

export const PRESETS = {
  low:    { scale: 60,  shadows: 0,    bloom: 25, fog: 40, fxaa: false, env: false },
  medium: { scale: 80,  shadows: 1024, bloom: 45, fog: 50, fxaa: false, env: false },
  high:   { scale: 100, shadows: 2048, bloom: 65, fog: 55, fxaa: true,  env: true  },
  ultra:  { scale: 135, shadows: 4096, bloom: 85, fog: 62, fxaa: true,  env: true  },
};

let state = { ...DEFAULTS };
const listeners = new Set();

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) state = { ...DEFAULTS, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return state;
}

export function getSettings() { return state; }

export function setSetting(key, value) {
  state[key] = value;
  if (key === 'preset') Object.assign(state, PRESETS[value]);
  save();
  listeners.forEach((fn) => fn(state, key));
}

export function resetSettings() {
  state = { ...DEFAULTS };
  save();
  listeners.forEach((fn) => fn(state, '*'));
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ }
}

export function onSettingsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Map UI fog 0..100 → FogExp2 density. */
export function fogDensity(s) {
  return 0.002 + (s / 100) * 0.030;
}

/** Map UI bloom 0..100 → UnrealBloomPass strength. */
export function bloomStrength(s) {
  return (s / 100) * 1.25;
}
