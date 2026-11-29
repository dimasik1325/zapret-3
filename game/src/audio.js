// Procedural WebAudio engine — no external audio files needed.
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.masterVol = 0.8;
    this.sfxVol = 0.85;
    this.ambVol = 0.6;
    this._growlTimer = 0;
    this._ambientStarted = false;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const c = this.ctx;

    this.master = c.createGain();
    this.master.gain.value = this.masterVol;
    this.master.connect(c.destination);

    this.sfx = c.createGain();
    this.sfx.gain.value = this.sfxVol;
    this.sfx.connect(this.master);

    this.amb = c.createGain();
    this.amb.gain.value = this.ambVol;
    this.amb.connect(this.master);

    // shared noise buffer (2 s white noise)
    const len = c.sampleRate * 2;
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    this.ready = true;
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }

  setVolumes(master, sfx, amb) {
    this.masterVol = master; this.sfxVol = sfx; this.ambVol = amb;
    if (!this.ctx) return;
    this.master.gain.value = master;
    this.sfx.gain.value = sfx;
    this.amb.gain.value = amb;
  }

  _noise({ dur = 0.2, type = 'bandpass', freq = 1800, q = 1, gain = 0.5, dest = null, when = 0, attack = 0.001, decay = null }) {
    const c = this.ctx; const t = c.currentTime + when;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = c.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (decay ?? dur));
    src.connect(f); f.connect(g); g.connect(dest || this.sfx);
    src.start(t, Math.random() * 1.5);
    src.stop(t + (decay ?? dur) + 0.05);
    return { src, filter: f, gain: g };
  }

  _osc({ freq = 220, type = 'sine', dur = 0.3, gain = 0.3, dest = null, when = 0, slideTo = null, attack = 0.005 }) {
    const c = this.ctx; const t = c.currentTime + when;
    const o = c.createOscillator();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest || this.sfx);
    o.start(t); o.stop(t + dur + 0.05);
    return o;
  }

  // ---------- SFX ----------
  shoot(rate = 1) {
    if (!this.ready) return;
    const r = Math.max(0.5, Math.min(2, rate));
    this._noise({ dur: 0.16 / r, type: 'lowpass', freq: 5200 * r, q: 0.6, gain: 0.9, decay: 0.14 / r });
    this._noise({ dur: 0.05 / r, type: 'highpass', freq: 3800 * r, gain: 0.5, decay: 0.05 });
    this._osc({ freq: 150 * r, type: 'square', dur: 0.09 / r, gain: 0.55, slideTo: 55 * r });
    this._osc({ freq: 62 * r, type: 'sine', dur: 0.16 / r, gain: 0.7, slideTo: 38 });
  }

  dryFire() {
    if (!this.ready) return;
    this._noise({ dur: 0.04, type: 'highpass', freq: 2600, gain: 0.35, decay: 0.04 });
  }

  reloadClick(pitch = 1) {
    if (!this.ready) return;
    this._noise({ dur: 0.05, type: 'bandpass', freq: 2400 * pitch, q: 4, gain: 0.4, decay: 0.05 });
  }

  hitmark(kill = false) {
    if (!this.ready) return;
    this._osc({ freq: kill ? 880 : 1320, type: 'square', dur: 0.06, gain: 0.16, slideTo: kill ? 440 : 990 });
  }

  fleshHit() {
    if (!this.ready) return;
    this._noise({ dur: 0.09, type: 'lowpass', freq: 900, q: 1.2, gain: 0.6, decay: 0.09 });
    this._osc({ freq: 190, type: 'triangle', dur: 0.08, gain: 0.3, slideTo: 90 });
  }

  worldHit() {
    if (!this.ready) return;
    this._noise({ dur: 0.07, type: 'bandpass', freq: 3200, q: 2, gain: 0.35, decay: 0.07 });
  }

  playerHurt() {
    if (!this.ready) return;
    this._osc({ freq: 95, type: 'sawtooth', dur: 0.3, gain: 0.5, slideTo: 48 });
    this._noise({ dur: 0.2, type: 'lowpass', freq: 700, gain: 0.5, decay: 0.2 });
  }

  zombieDie() {
    if (!this.ready) return;
    this._osc({ freq: 220, type: 'sawtooth', dur: 0.5, gain: 0.3, slideTo: 60 });
    this._noise({ dur: 0.35, type: 'lowpass', freq: 1200, gain: 0.5, decay: 0.35 });
  }

  growl(vol = 0.5, pan = 0) {
    if (!this.ready) return;
    const c = this.ctx;
    const p = c.createStereoPanner ? c.createStereoPanner() : null;
    const dest = p || this.sfx;
    if (p) { p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(this.sfx); }
    const base = 70 + Math.random() * 55;
    this._osc({ freq: base, type: 'sawtooth', dur: 0.9 + Math.random() * 0.7, gain: 0.16 * vol, dest, slideTo: base * 0.7, attack: 0.18 });
    this._osc({ freq: base * 1.51, type: 'sawtooth', dur: 0.8, gain: 0.07 * vol, dest, attack: 0.2 });
    this._noise({ dur: 0.9, type: 'lowpass', freq: 500, gain: 0.10 * vol, dest, attack: 0.25, decay: 0.95 });
  }

  waveStinger() {
    if (!this.ready) return;
    [55, 58.3, 82.5].forEach((f, i) => this._osc({ freq: f, type: 'sawtooth', dur: 2.4, gain: 0.12, dest: this.amb, when: i * 0.06, attack: 0.7 }));
    this._noise({ dur: 2.0, type: 'lowpass', freq: 320, gain: 0.2, dest: this.amb, attack: 0.5, decay: 2.0 });
  }

  uiClick() {
    if (!this.ready) return;
    this._noise({ dur: 0.04, type: 'bandpass', freq: 1900, q: 3, gain: 0.25, decay: 0.04 });
  }

  uiHover() {
    if (!this.ready) return;
    this._noise({ dur: 0.02, type: 'highpass', freq: 3000, gain: 0.08, decay: 0.02 });
  }

  // ---------- ambient loop ----------
  startAmbient() {
    if (!this.ready || this._ambientStarted) return;
    this._ambientStarted = true;
    const c = this.ctx;

    // wind
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf; src.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 340; lp.Q.value = 0.4;
    const g = c.createGain(); g.gain.value = 0.12;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.07;
    const lfoG = c.createGain(); lfoG.gain.value = 0.05;
    lfo.connect(lfoG); lfoG.connect(g.gain);
    src.connect(lp); lp.connect(g); g.connect(this.amb);
    src.start(); lfo.start();

    // low drone
    const dr = c.createOscillator(); dr.type = 'sine'; dr.frequency.value = 47;
    const dg = c.createGain(); dg.gain.value = 0.045;
    dr.connect(dg); dg.connect(this.amb); dr.start();

    this._windGain = g;
  }

  setAmbientLevel(v) { if (this._windGain) this._windGain.gain.value = 0.12 * v; }
}
