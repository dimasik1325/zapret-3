// Core gameplay: player controller, AK-74M, zombie AI, waves, effects, HUD hooks.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import zombieUrl from './assets/zombie.glb?url';
import gunUrl from './assets/pistol.glb?url';
import { bloodDecalTexture, softDotTexture, glowSpriteTexture } from './textures.js';

const EYE = 1.68;
const GRAVITY = 24;
const JUMP_V = 8.4;
const WALK_SPEED = 5.4;
const RUN_SPEED = 8.4;
const PLAYER_R = 0.42;

const SUIT_COLORS = [0xc8b53a, 0x4a7a3c, 0x8a5a2a, 0x3d5f7e, 0x7a3030, 0x6a6a4a];
const HEAD_COLORS = [0x6d8a4e, 0x7d8f5c, 0x5d7a45, 0x86905a];

// ---------------- content tables ----------------
const WEAPONS = [
  {
    id: 'ak', name: 'АК-74М', ammo: '7.62 × 39 · АК-74М', owned: true, kind: 'auto',
    dmg: 34, headMult: 3.53, magSize: 30, fire: 0.1, reloadTime: 2.4, sound: 1,
    spreadK: 1, recoilK: 1,
    mount: { pos: [0.2, -0.5, -0.3], rotY: -180, scale: 0.8 },
    muzzle: [0.05, 0.30, 0.69],
    clips: { idle: 'idle', walk: 'walk', shot: 'shot', reload: 'reload', draw: 'draw' },
  },
  {
    id: 'pistol', name: 'Пистолет', ammo: '9 × 19 · Пистолет', owned: true, kind: 'semi',
    dmg: 46, headMult: 3.3, magSize: 15, fire: 0.18, reloadTime: 2.0, sound: 1.35,
    spreadK: 0.7, recoilK: 0.7,
    mount: { pos: [0.26, -0.44, -0.40], rotY: -180, scale: 0.62 },
    muzzle: [0.02, 0.22, 0.55],
    clips: { idle: 'FPS_Pistol_Idle', shot: 'FPS_Pistol_Fire', reload: 'FPS_Pistol_Reload_full' },
  },
  {
    id: 'mp5', name: 'MP5', ammo: '9 × 19 · MP5', owned: false, price: 1400, kind: 'auto',
    dmg: 22, headMult: 3.0, magSize: 30, fire: 0.075, reloadTime: 2.1, sound: 1.5,
    spreadK: 1.2, recoilK: 0.5,
    mount: { pos: [0.27, -0.40, -0.46], rotY: -90, scale: 0.13 },
    muzzle: [-1.9, 1.15, 0],
    clips: {},
  },
  {
    id: 'awm', name: 'AWM', ammo: '.308 Lapua · AWM', owned: false, price: 2600, kind: 'bolt',
    dmg: 115, headMult: 4, magSize: 5, fire: 1.4, reloadTime: 3.0, sound: 0.72,
    spreadK: 0.3, recoilK: 1.7,
    mount: { pos: [0.30, -0.36, -0.52], rotY: 90, scale: 0.115 },
    muzzle: [3.1, 0.9, 0],
    clips: {},
  },
];

const ZOMBIE_KINDS = [
  {
    id: 'hazmat', url: null, scale: 1.15, hp: 100, dmg: 11, speed: [2.3, 3.0],
    tint: true, eyes: true, minWave: 1, w: 55, score: 100,
    clips: { idle: 'idle', walk: 'walk', roar: 'spotted', attack: 'skill' },
  },
  {
    id: 'runner', url: 'models/zombie_kenney.glb', scale: 1.9, hp: 55, dmg: 7, speed: [3.9, 4.7],
    tint: false, eyes: true, minWave: 1, w: 38, score: 120,
    clips: { idle: 'idle', walk: 'sprint', attack: 'attack-melee-right', die: 'die' },
  },
  {
    id: 'mutant', url: 'models/zombie_mutant.glb', scale: 0.6, hp: 85, dmg: 10, speed: [2.6, 3.3],
    tint: false, eyes: false, minWave: 2, w: 30, score: 150,
    clips: { walk: 'walk' },
  },
  {
    id: 'ripper', url: 'models/ripper.glb', scale: 0.46, hp: 280, dmg: 18, speed: [1.8, 2.3],
    tint: false, eyes: true, minWave: 4, w: 16, score: 400, boss: true,
    clips: { idle: 'idle', walk: 'walk', attack: 'attack', roar: 'target' },
  },
];

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

/** Remove hips/root XZ translation so locomotion is driven by our AI. */
function stripRootMotion(clips) {
  for (const clip of clips) {
    for (const tr of clip.tracks) {
      if (!tr.name.endsWith('.position')) continue;
      if (tr.name.includes('Hips') || tr.name.includes('_rootJoint') || tr.name.includes('Root_01')) {
        const v = tr.values;
        for (let i = 0; i < v.length; i += 3) { v[i] = 0; v[i + 2] = 0; }
      }
    }
  }
}

// ------------------------------------------------------------------ zombie
class Zombie {
  constructor(game, model, clips, pos, kind = ZOMBIE_KINDS[0]) {
    this.game = game;
    this.kind = kind;
    this.root = new THREE.Group();
    this.root.position.copy(pos);
    this.model = model;
    this.root.add(model);

    // materials: tinted clones (hazmat) or original-color clones (others)
    this.materials = [];
    const suit = SUIT_COLORS[(Math.random() * SUIT_COLORS.length) | 0];
    const head = HEAD_COLORS[(Math.random() * HEAD_COLORS.length) | 0];
    model.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        const src = Array.isArray(o.material) ? o.material[0] : o.material;
        const m = src.clone();
        if (kind.tint) {
          if (m.name && m.name.toLowerCase().includes('head')) m.color.setHex(head);
          else if (m.color) m.color.setHex(suit);
        }
        if (m.emissive) m.emissive.setHex(0x141210); // subtle lift so they read at night
        o.material = m;
        this.materials.push(m);
      }
    });

    // glowing eyes attached to head bone (or near the top of the body)
    this.headBone = null;
    model.traverse((o) => { if (o.isBone && /head/i.test(o.name)) this.headBone = o; });
    if (kind.eyes) {
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff2233, fog: false });
      const eyeGeo = new THREE.SphereGeometry(0.03, 6, 6);
      const atHead = !this.headBone;
      for (const sx of [-1, 1]) {
        const eye = new THREE.Mesh(eyeGeo, eyeMat);
        eye.position.set(0.052 * sx, 0.10, 0.085);
        (atHead ? model : this.headBone).add(eye);
      }
      this.eyeMat = eyeMat;
      if (atHead) this._pendingEyes = true; // repositioned after bbox is known
    }

    // hitboxes (layer 1 → invisible to camera, visible to raycast)
    model.updateMatrixWorld(true);
    const bbox = new THREE.Box3().setFromObject(model);
    const size = bbox.getSize(new THREE.Vector3());
    this.bodyHit = new THREE.Mesh(
      new THREE.BoxGeometry(size.x * 0.6, size.y * 0.9, Math.max(size.z * 0.75, 0.45)),
      new THREE.MeshBasicMaterial()
    );
    this.bodyHit.position.y = bbox.min.y - this.root.position.y + size.y * 0.45;
    this.bodyHit.layers.set(1);
    this.bodyHit.userData.zombie = this;
    this.bodyHit.userData.part = 'body';
    this.root.add(this.bodyHit);

    this.headHit = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), new THREE.MeshBasicMaterial());
    this.headHit.position.set(0, 0.115, 0.07);
    this.headHit.layers.set(1);
    this.headHit.userData.zombie = this;
    this.headHit.userData.part = 'head';
    if (this.headBone) this.headBone.add(this.headHit);
    else { this.headHit.position.y = size.y * 0.9; this.root.add(this.headHit); }
    if (this._pendingEyes && !this.headBone) {
      // eyes for headless models: near the top of the body, facing forward
      for (const eye of model.children.filter((c) => c.isMesh && c.geometry.type === 'SphereGeometry')) {
        eye.position.set(eye.position.x, size.y * 0.88, size.z * 0.18);
      }
    }

    // animation — clip names come from the kind table
    this.mixer = new THREE.AnimationMixer(model);
    this.actions = {};
    const find = (sub) => sub ? clips.find((c) => c.name.toLowerCase().includes(sub.toLowerCase())) : null;
    const mk = (clip, opts = {}) => {
      if (!clip) return null;
      const a = this.mixer.clipAction(clip);
      if (opts.loop) a.setLoop(THREE.LoopRepeat, Infinity);
      else { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      return a;
    };
    const c = kind.clips || {};
    this.actions.idle = mk(find(c.idle), { loop: true });
    this.actions.walk = mk(find(c.walk), { loop: true });
    this.actions.roar = mk(find(c.roar));
    this.actions.attack = mk(find(c.attack));
    this.actions.die = mk(find(c.die));
    for (const k of Object.keys(this.actions)) {
      const a = this.actions[k];
      if (a) { a.enabled = true; a.play(); if (k !== 'idle') a.setEffectiveWeight(0); }
    }
    if (this.actions.walk) this.actions.walk.time = Math.random() * 2;

    // spawn state
    this.hp = kind.hp;
    this.speed = kind.speed[0] + Math.random() * (kind.speed[1] - kind.speed[0]);
    this.state = 'spawn';
    this.spawnT = 0;
    this.attackCd = 0;
    this.attackAnimT = -1;
    this.hitFlash = 0;
    this.deadT = 0;
    this.growlT = 2 + Math.random() * 5;
    this.strafeDir = 0;
    this.strafeT = 0;
    this.stuckT = 0;
    this._prevPos = pos.clone();
    this._scaleIn = 0;
    this.scaleTarget = 1.0;
    this.root.scale.setScalar(0.01);
    this._prevDist = 1e9;
  }

  takeDamage(dmg, part, point) {
    if (this.state === 'dead') return false;
    this.hp -= dmg;
    this.hitFlash = 0.14;
    if (this.hp <= 0) { this.die(part === 'head'); return true; }
    return false;
  }

  die(headshot) {
    this.state = 'dead';
    this.deadT = 0;
    this.headHit.visible = false;
    this.bodyHit.visible = false;
    this.fallDir = Math.random() < 0.5 ? -1 : 1;
    this.fallAxis = Math.random() < 0.7 ? 'x' : 'z';
    if (this.actions) {
      for (const a of Object.values(this.actions)) if (a && a !== this.actions.die) a.fadeOut(0.15);
      if (this.actions.die) this.actions.die.reset().setEffectiveWeight(1).fadeIn(0.08).play();
    }
    this.game.onZombieKilled(this, headshot);
  }

  update(dt, playerPos) {
    const root = this.root;

    // spawn pop-in
    if (this._scaleIn < 1) {
      this._scaleIn = Math.min(1, this._scaleIn + dt * 2.4);
      const e = 1 - Math.pow(1 - this._scaleIn, 3);
      root.scale.setScalar(0.01 + (this.scaleTarget - 0.01) * e);
    }

    // hit flash (base emissive restored as it fades)
    const k = this.hitFlash > 0 ? Math.max(0, this.hitFlash / 0.14) : 0;
    if (this.hitFlash > 0) this.hitFlash -= dt;
    for (const m of this.materials) {
      if (m.emissive) m.emissive.setRGB(0.078 + k * 0.85, 0.071 + k * 0.05, 0.063 + k * 0.05);
    }

    if (this.state === 'dead') {
      this.deadT += dt;
      if (this.actions && this.actions.die) {
        // model has a death animation — just let it play
      } else {
        // fall over
        const t = Math.min(1, this.deadT / 0.55);
        const e = 1 - Math.pow(1 - t, 2);
        const ang = -Math.PI / 2 * e * this.fallDir;
        if (this.fallAxis === 'x') this.model.rotation.x = ang;
        else { this.model.rotation.z = ang; this.model.rotation.x = -0.2 * e; }
      }
      // fade out after a delay
      if (this.deadT > 5) {
        const f = 1 - (this.deadT - 5) / 1.2;
        for (const m of this.materials) { m.transparent = true; m.opacity = Math.max(0, f); }
        if (this.eyeMat) this.eyeMat.opacity = Math.max(0, f), this.eyeMat.transparent = true;
      }
      this.mixer.update(dt);
      return this.deadT > 6.4;
    }

    const toPlayer = new THREE.Vector3().subVectors(playerPos, root.position);
    toPlayer.y = 0;
    const dist = toPlayer.length();
    const dir = toPlayer.normalize();

    // follow terrain (forest map)
    root.position.y = this.game.env.groundHeight(root.position.x, root.position.z);

    // face player
    root.lookAt(playerPos.x, root.position.y, playerPos.z);

    if (this.state === 'spawn') {
      this.spawnT += dt;
      if (this.spawnT > 0.45) this.state = 'chase';
    }

    let moving = false;
    if (this.state === 'chase' || this.state === 'spawn') {
      const attackRange = 1.75;
      if (dist > attackRange) {
        // separation from other zombies
        const sep = new THREE.Vector3();
        for (const other of this.game.zombies) {
          if (other === this || other.state === 'dead') continue;
          const dx = root.position.x - other.root.position.x;
          const dz = root.position.z - other.root.position.z;
          const d2 = dx * dx + dz * dz;
          if (d2 > 0.0001 && d2 < 1.4 * 1.4) {
            const d = Math.sqrt(d2);
            sep.x += dx / d; sep.z += dz / d;
          }
        }
        // strafe when stuck
        this.strafeT -= dt;
        if (this.strafeT < 0) this.strafeDir = 0;
        const moved = this._prevPos.distanceTo(root.position);
        const expected = this.speed * dt;
        if (expected > 0.001 && moved < expected * 0.35) {
          this.stuckT += dt;
          if (this.stuckT > 0.7) {
            this.strafeDir = Math.random() < 0.5 ? -1 : 1;
            this.strafeT = 1.1;
            this.stuckT = 0;
          }
        } else this.stuckT = Math.max(0, this.stuckT - dt);

        const speed = this.speed * (1 + this.game.wave * 0.03);
        const mv = new THREE.Vector3(dir.x, 0, dir.z).multiplyScalar(speed * dt);
        mv.addScaledVector(sep, 1.6 * dt);
        if (this.strafeDir) {
          mv.x += -dir.z * this.strafeDir * speed * 0.75 * dt;
          mv.z += dir.x * this.strafeDir * speed * 0.75 * dt;
        }
        // world collision (slide)
        this.game.moveWithCollision(root.position, mv, 0.5);
        moving = true;
        this._prevPos.copy(root.position);
      } else {
        // attack
        this.attackCd -= dt;
        if (this.attackCd <= 0) {
          this.attackCd = 1.15;
          this.attackAnimT = 0;
          if (this.actions.attack) {
            this.actions.attack.reset().setEffectiveWeight(1).fadeIn(0.08).play();
          }
        }
      }
    }

    // attack damage moment
    if (this.attackAnimT >= 0) {
      this.attackAnimT += dt;
      if (this.attackAnimT > 0.38) {
        this.attackAnimT = -1;
        if (dist < 2.1) this.game.damagePlayer(this.kind.dmg + this.game.wave * 0.6, root.position);
        if (this.actions.attack) this.actions.attack.fadeOut(0.12);
      }
    }

    // animation weights (locomotion scaled down while attack/roar one-shots run)
    const w = this.actions;
    const oneShot = Math.max(
      w.attack ? w.attack.getEffectiveWeight() : 0,
      w.roar ? w.roar.getEffectiveWeight() : 0
    );
    const kk = 1 - Math.min(1, oneShot);
    const targetWalk = moving ? kk : 0;
    const targetIdle = moving ? 0 : kk;
    if (w.walk) {
      const cur = w.walk.getEffectiveWeight();
      const next = cur + clamp(targetWalk - cur, -dt * 6, dt * 6);
      w.walk.setEffectiveWeight(next);
      if (next > 0.01) w.walk.timeScale = (this.speed * (1 + this.game.wave * 0.03)) / 2.6;
    }
    if (w.idle) {
      const cur = w.idle.getEffectiveWeight();
      w.idle.setEffectiveWeight(cur + clamp(targetIdle - cur, -dt * 6, dt * 6));
    }

    // occasional roar when spotting
    this.growlT -= dt;
    if (this.growlT <= 0) {
      this.growlT = 3 + Math.random() * 5;
      this.game.audio.growl(clamp(1 - dist / 34, 0, 1) * 0.9, this.game.panOf(root.position));
      if (w.roar && dist < 16 && Math.random() < 0.5) {
        w.roar.reset().setEffectiveWeight(1).fadeIn(0.1).play();
        setTimeout(() => w.roar && w.roar.fadeOut(0.3), 900);
      }
    }

    this.mixer.update(dt);
    return false;
  }
}

// ------------------------------------------------------------------ game
export class Game {
  constructor({ scene, camera, env, audio, settings, hooks }) {
    this.scene = scene;
    this.camera = camera;
    this.env = env;
    this.audio = audio;
    this.settings = settings;
    this.hooks = hooks;

    this.enabled = false;
    this.paused = false;

    // player
    this.playerObj = new THREE.Object3D();
    this.playerObj.position.set(0, EYE, 26);
    scene.add(this.playerObj);
    this.playerObj.add(camera);
    camera.position.set(0, 0, 0);
    camera.rotation.order = 'YXZ';

    this.yaw = Math.PI;      // face arena center
    this.pitch = 0;
    this.vel = new THREE.Vector3();
    this.feetY = 0;
    this.grounded = true;
    this.hp = 100;
    this.keys = new Set();
    this.mouseDown = false;
    this.bobPhase = 0;
    this.stepPhase = 0;

    // combat state
    this.mag = WEAPONS[0].magSize;
    this.reserve = 120;
    this.fireCd = 0;
    this.reloading = false;
    this.reloadT = 0;
    this.spread = 0;
    this.recoilPitch = 0;
    this.recoilVel = 0;
    this.shake = 0;
    this.score = 0;
    this.kills = 0;
    this.headshots = 0;
    this.wave = 0;
    this.alive = 0;
    this.intermission = 0;
    this.spawnQueue = 0;
    this.spawnT = 0;
    this.gameOver = false;

    // flashlight — origin placed ahead of the viewmodel so the gun stays unlit
    this.flashlight = new THREE.SpotLight(0xd8e4ff, 0, 48, 0.5, 0.55, 1.5);
    this.flashlight.position.set(0, -0.04, -1.05);
    this.flashlight.target.position.set(0, -0.5, -14);
    camera.add(this.flashlight);
    camera.add(this.flashlight.target);
    this.flashOn = true;

    // raycaster
    this.raycaster = new THREE.Raycaster();
    this.raycaster.layers.enable(0);
    this.raycaster.layers.enable(1);
    this.raycaster.far = 160;

    // fx pools
    this.zombies = [];
    this.effects = [];
    this.decals = [];
    this.bloodTex = bloodDecalTexture();
    this.dotTex = softDotTexture('#ffd9a0');
    this.bloodDot = softDotTexture('#c8101c');
    this.glowTex = glowSpriteTexture();

    // gun
    this.gunMount = new THREE.Group();
    camera.add(this.gunMount);
    this.gun = null;
    this.gunMixer = null;
    this.gunActions = {};
    this.gunRecoil = new THREE.Vector3();
    this.gunSway = new THREE.Vector2();
    this.muzzle = new THREE.Object3D(); // shared flash anchor, reparented per weapon
    this.flashSprite = null;
    this.flashLight = null;
    this.shotAnimT = 0;
    this.weapons = {};           // id → runtime state
    this.currentId = WEAPONS[0].id;
    this._prevMouseDown = false;
    this._switchDip = 0;
    this._dip = 0;

    // input
    this._onKeyDown = (e) => this.onKeyDown(e);
    this._onKeyUp = (e) => this.keys.delete(e.code);
    this._onMouseMove = (e) => this.onMouseMove(e);
    this._onMouseDown = (e) => { if (e.button === 0) this.mouseDown = true; };
    this._onMouseUp = (e) => { if (e.button === 0) this.mouseDown = false; };
    this._onWheel = (e) => {
      if (!this.enabled || this.paused || this.gameOver) return;
      const owned = WEAPONS.filter((w) => this.weapons[w.id]?.owned);
      if (owned.length < 2) return;
      const i = owned.findIndex((w) => w.id === this.currentId);
      const next = owned[(i + (e.deltaY > 0 ? 1 : -1) + owned.length) % owned.length];
      this.switchWeapon(next.id);
    };
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('wheel', this._onWheel, { passive: true });
  }

  // ---------------- loading ----------------
  async load(onProgress) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);

    // ---- zombies (hazmat inline + kind models) ----
    onProgress?.(0.08, 'загрузка зомби…');
    const zg = await loader.loadAsync(zombieUrl);
    stripRootMotion(zg.animations);
    this.zombieGLTF = zg;
    this.zombieClips = zg.animations;
    this.zombieKinds = {};
    this.zombieKinds.hazmat = { gltf: zg, clips: zg.animations };
    const kindUrls = [...new Set(ZOMBIE_KINDS.filter((k) => k.url).map((k) => k.url))];
    let ki = 0;
    for (const url of kindUrls) {
      onProgress?.(0.08 + 0.22 * (ki / Math.max(1, kindUrls.length)), `загрузка зомби: ${url.split('/').pop()}…`);
      const g = await loader.loadAsync(url);
      stripRootMotion(g.animations);
      const id = ZOMBIE_KINDS.find((k) => k.url === url).id;
      this.zombieKinds[id] = { gltf: g, clips: g.animations };
      ki++;
    }

    // ---- weapons ----
    let wi = 0;
    const weaponEntries = [];
    for (const def of WEAPONS) {
      onProgress?.(0.30 + 0.30 * (wi / WEAPONS.length), `загрузка оружия: ${def.name}…`);
      const url = def.url || gunUrl;
      const g = await loader.loadAsync(url);
      weaponEntries.push([def, g]);
      wi++;
    }

    // ---- forest map ----
    onProgress?.(0.64, 'загрузка карты «лес»…');
    try {
      this.forestInfo = await this.env.loadForest();
    } catch (err) {
      console.warn('forest load failed, yard map stays', err);
      this.forestInfo = null;
    }

    onProgress?.(0.8, 'подготовка анимаций…');
    for (const [def, g] of weaponEntries) this._setupWeapon(def, g);
    this._applyWeapon(WEAPONS[0].id, true);

    // ---- shared muzzle flash (attached to the current weapon's barrel) ----
    this.muzzle.position.set(0, 0, 0);
    this.flashSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex, color: 0xffd9a0, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
    }));
    this.flashSprite.scale.set(0.13, 0.13, 1);
    this.muzzle.add(this.flashSprite);
    this.flashLight = new THREE.PointLight(0xffc070, 0, 5.5, 2);
    this.muzzle.add(this.flashLight);

    onProgress?.(1, 'готово');
  }

  // ---- weapon runtime ----
  _setupWeapon(def, gltf) {
    const root = gltf.scene;
    root.scale.setScalar(def.mount.scale);
    root.position.fromArray(def.mount.pos);
    root.rotation.y = THREE.MathUtils.degToRad(def.mount.rotY);
    root.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) { o.castShadow = false; o.frustumCulled = false; } });
    this.gunMount.add(root);
    root.visible = false;

    const mixer = new THREE.AnimationMixer(root);
    const byName = {};
    for (const c of gltf.animations) byName[c.name] = c;
    const pick = (key) => {
      const want = def.clips[key];
      if (!want) return null;
      if (byName[want]) return byName[want];
      const lw = want.toLowerCase();
      return gltf.animations.find((c) => c.name.toLowerCase().includes(lw)) || null;
    };
    const mk = (clip, loop) => {
      if (!clip) return null;
      const a = mixer.clipAction(clip);
      if (loop) a.setLoop(THREE.LoopRepeat, Infinity);
      else { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      a.enabled = true;
      a.play();
      return a;
    };
    const actions = {
      idle: mk(pick('idle'), true),
      walk: mk(pick('walk'), true),
      run: mk(pick('run'), true),
      shot: mk(pick('shot'), false),
      reload: mk(pick('reload'), false),
      draw: mk(pick('draw'), false),
    };
    for (const k of ['shot', 'reload', 'draw']) if (actions[k]) actions[k].setEffectiveWeight(0);

    // muzzle anchor in raw model space (barrel tip)
    const anchor = new THREE.Object3D();
    anchor.position.fromArray(def.muzzle);
    root.add(anchor);

    this.weapons[def.id] = { def, root, mixer, actions, anchor, mag: def.magSize, owned: def.owned };
  }

  currentWeapon() {
    return this.weapons[this.currentId]?.def || WEAPONS[0];
  }

  switchWeapon(id) {
    if (!this.enabled || this.gameOver) return;
    const st = this.weapons[id];
    if (!st || !st.owned || id === this.currentId) return;
    this._applyWeapon(id, false);
    this.audio.reloadClick(1.4);
    this.hooks.onStats?.(this.getStats());
  }

  _applyWeapon(id, initial) {
    const prev = this.weapons[this.currentId];
    if (prev && prev.root !== this.weapons[id]?.root) {
      prev.mag = this.mag;
      prev.root.visible = false;
      prev.mixer.stopAllAction();
    }
    const st = this.weapons[id];
    if (!st) return;
    this.currentId = id;
    st.root.visible = true;
    st.mixer.stopAllAction();
    for (const k of Object.keys(st.actions)) {
      const a = st.actions[k];
      if (!a) continue;
      a.reset();
      a.play();
      a.setEffectiveWeight(k === 'idle' || k === 'walk' || k === 'run' ? (k === 'idle' ? 1 : 0) : 0);
    }
    st.anchor.add(this.muzzle);
    this.muzzle.position.set(0, 0, 0);
    this.mag = st.mag;
    this.gun = st.root;
    this.gunMixer = st.mixer;
    this.gunActions = st.actions;
    this.reloading = false;
    if (st.actions.draw) {
      st.actions.draw.reset().setEffectiveWeight(1).fadeIn(0.05).play();
      this._drawT = st.actions.draw.getClip().duration;
    } else {
      this._drawT = initial ? 0 : 0.35; // quick raise for models without a draw anim
      this._switchDip = initial ? 0 : 1;
    }
  }

  // ---------------- lifecycle ----------------
  start() {
    this.enabled = true;
    this.paused = false;
    this.gameOver = false;

    // reset player (spawn at south edge, facing arena centre)
    const spawnZ = Math.min(14, this.env.boundsZ - 3);
    this.playerObj.position.set(0, EYE + this.env.groundHeight(0, spawnZ), spawnZ);
    this.yaw = 0;
    this.pitch = 0;
    this.vel.set(0, 0, 0);
    this.feetY = this.env.groundHeight(0, spawnZ);
    this.hp = 100;
    this.reserve = 120;
    this.fireCd = 0;
    this.reloading = false;
    this.spread = 0;
    this.recoilPitch = 0;
    this.shake = 0;
    this.score = 0;
    this.kills = 0;
    this.headshots = 0;
    this.wave = 0;
    this.intermission = 3.5;
    this.spawnQueue = 0;
    this.alive = 0;
    this.mouseDown = false;
    this._prevMouseDown = false;
    this.keys.clear();
    this.flashOn = true;
    this.flashlight.intensity = 70;

    this.clearZombies();
    this.clearEffects();

    // weapons: ownership + ammo reset for a new run
    for (const def of WEAPONS) {
      const st = this.weapons[def.id];
      if (st) { st.owned = def.owned; st.mag = def.magSize; }
    }
    this._applyWeapon('ak', false);

    this.hooks.onAnnounce?.('ПРИБУЙ НА ПОЗИЦИЮ', 2.4);
    this.hooks.onStats?.(this.getStats());
  }

  stop() {
    this.enabled = false;
    this.paused = false;
    this.mouseDown = false;
    this.keys.clear();
    this.clearZombies();
    this.clearEffects();
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('wheel', this._onWheel);
  }

  // ---------------- input ----------------
  onKeyDown(e) {
    if (!this.enabled || this.paused || this.gameOver) return;
    this.keys.add(e.code);
    if (e.code === 'KeyR') this.tryReload();
    if (e.code === 'KeyF') {
      this.flashOn = !this.flashOn;
      this.flashlight.intensity = this.flashOn ? 70 : 0;
      this.audio.uiClick();
    }
    // weapon slots 1-4
    const slot = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
    if (slot >= 0 && WEAPONS[slot]) this.switchWeapon(WEAPONS[slot].id);
    if (e.code === 'Space') e.preventDefault();
  }

  onMouseMove(e) {
    if (!this.enabled || this.paused || this.gameOver) return;
    if (document.pointerLockElement !== this.hooks.lockTarget()) return;
    const s = (this.settings.sens / 100) * 0.0021;
    this.yaw -= e.movementX * s;
    this.pitch -= e.movementY * s * (this.settings.invY ? -1 : 1);
    this.pitch = clamp(this.pitch, -Math.PI / 2 + 0.02, Math.PI / 2 - 0.02);
    this.gunSway.x = clamp(this.gunSway.x - e.movementX * 0.00045, -0.03, 0.03);
    this.gunSway.y = clamp(this.gunSway.y - e.movementY * 0.00045, -0.03, 0.03);
  }

  // ---------------- collision ----------------
  moveWithCollision(pos, delta, radius) {
    const boxes = this.env.colliders;
    // X axis
    pos.x += delta.x;
    for (const b of boxes) {
      if (b.max.y <= 0.45) continue;
      const cx = clamp(pos.x, b.min.x, b.max.x);
      const cz = clamp(pos.z, b.min.z, b.max.z);
      const dx = pos.x - cx, dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < radius * radius) {
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          pos.x = cx + (dx / d) * radius;
          pos.z = cz + (dz / d) * radius;
        } else pos.x = delta.x > 0 ? b.min.x - radius : b.max.x + radius;
      }
    }
    // Z axis
    pos.z += delta.z;
    for (const b of boxes) {
      if (b.max.y <= 0.45) continue;
      const cx = clamp(pos.x, b.min.x, b.max.x);
      const cz = clamp(pos.z, b.min.z, b.max.z);
      const dx = pos.x - cx, dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < radius * radius) {
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          pos.x = cx + (dx / d) * radius;
          pos.z = cz + (dz / d) * radius;
        } else pos.z = delta.z > 0 ? b.min.z - radius : b.max.z + radius;
      }
    }
    // arena bounds (forest map can be rectangular)
    pos.x = clamp(pos.x, -(this.env.boundsX - 0.4), this.env.boundsX - 0.4);
    pos.z = clamp(pos.z, -(this.env.boundsZ - 0.4), this.env.boundsZ - 0.4);
  }

  supportHeight(x, z, prevFeet, r) {
    let s = 0;
    for (const b of this.env.colliders) {
      if (x > b.min.x - r * 0.7 && x < b.max.x + r * 0.7 &&
          z > b.min.z - r * 0.7 && z < b.max.z + r * 0.7) {
        const top = b.max.y;
        if (top <= prevFeet + 0.02 && top > s) s = top;
        else if (Math.abs(prevFeet - top) < 0.08 && top > s) s = top;
      }
    }
    return s;
  }

  // ---------------- shooting ----------------
  tryReload() {
    const def = this.currentWeapon();
    if (this.reloading || this.mag >= def.magSize || this.reserve <= 0) return;
    this.reloading = true;
    this.reloadT = 0;
    if (this.gunActions.reload) {
      const a = this.gunActions.reload;
      a.reset().setEffectiveWeight(1).fadeIn(0.1).play();
      this.reloadDur = a.getClip().duration;
    } else this.reloadDur = def.reloadTime;
    this.audio.reloadClick(0.9);
    setTimeout(() => this.reloading && this.audio.reloadClick(1.2), this.reloadDur * 350);
    setTimeout(() => this.reloading && this.audio.reloadClick(1.5), this.reloadDur * 750);
  }

  finishReload() {
    const def = this.currentWeapon();
    const need = def.magSize - this.mag;
    const take = Math.min(need, this.reserve);
    this.mag += take;
    this.reserve -= take;
    this.reloading = false;
    this.audio.reloadClick(1.7);
    if (this.gunActions.reload) this.gunActions.reload.fadeOut(0.12);
  }

  fire() {
    const def = this.currentWeapon();
    if (this.reloading || this.fireCd > 0 || this.gameOver) return;
    if (this.mag <= 0) {
      this.audio.dryFire();
      this.fireCd = 0.3;
      if (this.settings.autoReload) this.tryReload();
      return;
    }
    this.mag--;
    this.fireCd = def.fire;
    this.audio.shoot(def.sound);

    // muzzle flash (attached to the current weapon's barrel)
    if (this.flashSprite) {
      this.flashSprite.material.opacity = 1;
      this.flashSprite.material.rotation = Math.random() * Math.PI;
      this.flashSprite.scale.setScalar(0.10 + Math.random() * 0.07);
    }
    if (this.flashLight) this.flashLight.intensity = 9;

    // recoil
    this.recoilVel += 5.2 * def.recoilK;
    this.spread = Math.min(1, this.spread + 0.16 * def.spreadK);
    this.gunRecoil.z += 0.055 * def.recoilK;
    this.gunRecoil.y += (Math.random() - 0.5) * 0.01;
    if (this.settings.shake) this.shake = Math.min(this.shake + 0.06 * def.recoilK, 0.22);

    // shot animation
    if (this.gunActions.shot) {
      const a = this.gunActions.shot;
      a.reset().setEffectiveWeight(1).fadeIn(0.03).play();
      this.shotAnimT = a.getClip().duration;
    }

    // bullet ray
    const origin = this.camera.getWorldPosition(new THREE.Vector3());
    const dirV = this.camera.getWorldDirection(new THREE.Vector3());
    const sp = 0.0018 + this.spread * 0.014;
    dirV.x += (Math.random() - 0.5) * sp;
    dirV.y += (Math.random() - 0.5) * sp;
    dirV.z += (Math.random() - 0.5) * sp;
    dirV.normalize();

    this.raycaster.set(origin, dirV);
    const targets = [...this.env.shootables];
    for (const z of this.zombies) {
      if (z.state !== 'dead') targets.push(z.bodyHit, z.headHit);
    }
    const hits = this.raycaster.intersectObjects(targets, false);
    const hit = hits[0];

    const end = hit ? hit.point.clone() : origin.clone().addScaledVector(dirV, 120);
    const muzzleWorld = this.muzzle.getWorldPosition(new THREE.Vector3());
    this.spawnTracer(muzzleWorld, end);

    if (hit) {
      const zd = hit.object.userData.zombie;
      if (zd && zd.state !== 'dead') {
        const part = hit.object.userData.part;
        const wdef = this.currentWeapon();
        const dmg = part === 'head' ? wdef.dmg * wdef.headMult : wdef.dmg;
        const dead = zd.takeDamage(dmg, part, hit.point);
        this.spawnBlood(hit.point, dirV, dead ? 26 : 12);
        this.audio.fleshHit();
        this.hooks.onHitmarker?.(dead);
        if (!dead) this.audio.hitmark(false);
        if (dead) this.audio.hitmark(true);
      } else {
        this.spawnSparks(hit.point, dirV);
        this.audio.worldHit();
      }
    }

    this.hooks.onStats?.(this.getStats());
    this.hooks.onFlash?.();
  }

  // ---------------- effects ----------------
  spawnTracer(from, to) {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
    const mat = new THREE.LineBasicMaterial({
      color: 0xffcf8a, transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    this.scene.add(line);
    this.effects.push({ obj: line, life: 0.07, max: 0.07, type: 'fade' });
  }

  spawnBurst(point, dir, count, color, size, speed) {
    const pos = new Float32Array(count * 3);
    const vel = [];
    for (let i = 0; i < count; i++) {
      pos[i * 3] = point.x; pos[i * 3 + 1] = point.y; pos[i * 3 + 2] = point.z;
      const v = new THREE.Vector3(
        (Math.random() - 0.5) * 2, Math.random() * 1.4, (Math.random() - 0.5) * 2
      ).normalize().multiplyScalar(speed * (0.4 + Math.random())).addScaledVector(dir, speed * 0.5 * Math.random());
      vel.push(v);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color, size, map: this.bloodDot, transparent: true, opacity: 1,
      depthWrite: false, blending: THREE.NormalBlending, sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.scene.add(pts);
    this.effects.push({ obj: pts, life: 0.7, max: 0.7, type: 'particles', vel, gravity: 9 });
  }

  spawnBlood(point, dir, n) { this.spawnBurst(point, dir, n, 0xb01018, 0.09, 4.5); }
  spawnSparks(point, dir) { this.spawnBurst(point, dir, 7, 0xffc060, 0.05, 6); }

  spawnDecal(x, z) {
    const mat = new THREE.MeshBasicMaterial({
      map: this.bloodTex, transparent: true, opacity: 0.9,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7), mat);
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = Math.random() * Math.PI * 2;
    const gy = this.env.groundHeight(x, z);
    m.position.set(x + (Math.random() - 0.5) * 0.4, gy + 0.02 + this.decals.length * 0.0006, z + (Math.random() - 0.5) * 0.4);
    m.renderOrder = 1;
    this.scene.add(m);
    this.decals.push(m);
    if (this.decals.length > 34) {
      const old = this.decals.shift();
      this.scene.remove(old);
      old.geometry.dispose(); old.material.dispose();
    }
  }

  clearEffects() {
    for (const e of this.effects) {
      this.scene.remove(e.obj);
      e.obj.geometry?.dispose?.();
      e.obj.material?.dispose?.();
    }
    this.effects.length = 0;
    for (const d of this.decals) {
      this.scene.remove(d);
      d.geometry.dispose(); d.material.dispose();
    }
    this.decals.length = 0;
  }

  // ---------------- zombies ----------------
  pickZombieKind() {
    const pool = ZOMBIE_KINDS.filter((k) => this.wave >= k.minWave);
    let total = 0;
    for (const k of pool) {
      let w = k.w;
      if (k.boss && this.zombies.some((z) => z.kind.boss && z.state !== 'dead')) w *= 0.15;
      total += w;
    }
    let r = Math.random() * total;
    for (const k of pool) {
      let w = k.w;
      if (k.boss && this.zombies.some((z) => z.kind.boss && z.state !== 'dead')) w *= 0.15;
      r -= w;
      if (r <= 0) return k;
    }
    return pool[0] || ZOMBIE_KINDS[0];
  }

  spawnZombie() {
    const LX = this.env.boundsX - 2;
    const LZ = this.env.boundsZ - 2;
    let best = null, bestD = -1;
    const playerPos = this.playerObj.position;
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 26 + Math.random() * 14;
      const x = clamp(Math.cos(a) * r, -LX, LX);
      const z = clamp(Math.sin(a) * r * 0.6, -LZ, LZ);
      const d = Math.hypot(x - playerPos.x, z - playerPos.z);
      if (d > 20) { best = new THREE.Vector3(x, 0, z); bestD = d; break; }
      if (d > bestD) { bestD = d; best = new THREE.Vector3(x, 0, z); }
    }
    if (!best) best = new THREE.Vector3(LX, 0, LZ);
    best.y = this.env.groundHeight(best.x, best.z);

    const kind = this.pickZombieKind();
    const kz = this.zombieKinds[kind.id] || this.zombieKinds.hazmat;
    const model = skeletonClone(kz.gltf.scene);
    model.scale.setScalar(kind.scale * (0.94 + Math.random() * 0.16));
    const z = new Zombie(this, model, kz.clips, best, kind);
    this.scene.add(z.root);
    this.zombies.push(z);
    this.alive++;

    // puff of dust on spawn
    this.spawnBurst(best.clone().setY(best.y + 0.3), new THREE.Vector3(0, 1, 0), 8, 0x556070, 0.14, 1.6);
  }

  clearZombies() {
    for (const z of this.zombies) {
      this.scene.remove(z.root);
      z.root.traverse((o) => {
        if (o.isMesh || o.isSkinnedMesh) {
          o.geometry?.dispose?.();
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material?.dispose?.();
        }
      });
      z.mixer.stopAllAction();
      z.mixer.uncacheRoot(z.model);
    }
    this.zombies.length = 0;
    this.alive = 0;
  }

  onZombieKilled(z, headshot) {
    this.kills++;
    if (headshot) this.headshots++;
    const base = z.kind?.score || 100;
    this.score += headshot ? Math.round(base * 2.5) : base;
    this.alive = Math.max(0, this.alive - 1);
    this.reserve = Math.min(240, this.reserve + 3);
    this.audio.zombieDie();
    this.spawnDecal(z.root.position.x, z.root.position.z);
    this.hooks.onHitmarker?.(true);
    this.hooks.onStats?.(this.getStats());
  }

  panOf(pos) {
    const cam = this.camera.getWorldPosition(new THREE.Vector3());
    const fwd = this.camera.getWorldDirection(new THREE.Vector3());
    const to = new THREE.Vector3().subVectors(pos, cam).normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    return clamp(to.dot(right), -1, 1);
  }

  damagePlayer(amount, fromPos) {
    if (this.gameOver) return;
    this.hp -= amount;
    this.dmgTimer = 0;
    this.hooks.onDamage?.();
    this.audio.playerHurt();
    if (this.settings.shake) this.shake = Math.min(this.shake + 0.3, 0.55);
    if (this.hp <= 0) {
      this.hp = 0;
      this.gameOver = true;
      this.mouseDown = false;
      document.exitPointerLock?.();
      this.hooks.onGameOver?.({
        score: this.score, wave: this.wave, kills: this.kills, headshots: this.headshots,
      });
    }
    this.hooks.onStats?.(this.getStats());
  }

  // ---------------- waves ----------------
  updateWaves(dt) {
    if (this.gameOver) return;

    if (this.intermission > 0) {
      this.intermission -= dt;
      if (this.intermission <= 0) {
        this.wave++;
        this.spawnQueue = 5 + this.wave * 3;
        this.spawnT = 0;
        this.hooks.onWaveBanner?.(this.wave);
        this.audio.waveStinger();
        // resupply
        this.reserve = Math.min(240, this.reserve + 45 + this.wave * 6);
        this.hp = Math.min(100, this.hp + 20);
        this.hooks.onStats?.(this.getStats());
      }
      return;
    }

    // spawn drip
    if (this.spawnQueue > 0) {
      const maxAlive = Math.min(8 + this.wave * 2, 22);
      this.spawnT -= dt;
      if (this.spawnT <= 0 && this.alive < maxAlive) {
        this.spawnZombie();
        this.spawnQueue--;
        this.spawnT = Math.max(0.35, 1.5 - this.wave * 0.07);
      }
    }

    // wave cleared
    if (this.spawnQueue === 0 && this.alive === 0 && this.wave > 0) {
      this.intermission = 8;
      this.score += 300 * this.wave;
      this.hooks.onAnnounce?.(`ВОЛНА ${this.wave} ОТБИТА  ·  +${300 * this.wave}`, 3);
      this.hooks.onStats?.(this.getStats());
      this.hooks.onWaveCleared?.(this.wave);
    }
  }

  // ---------------- shop ----------------
  shopItems() {
    return [
      ...WEAPONS.filter((w) => w.price).map((w) => ({
        type: 'weapon', id: w.id, name: w.name, price: w.price,
        owned: !!this.weapons[w.id]?.owned,
        desc: `${w.kind === 'auto' ? 'автомат' : w.kind === 'semi' ? 'одиночные' : w.kind === 'bolt' ? 'болтовая' : ''} · урон ${w.dmg}`,
      })),
      { type: 'ammo', id: 'ammo', name: 'Патроны +60', price: 300, desc: 'пополнить запас', owned: false },
      { type: 'medkit', id: 'medkit', name: 'Аптечка +50', price: 350, desc: 'восстановить HP', owned: false },
    ];
  }

  buy(item) {
    if (this.score < item.price) return { ok: false, reason: 'мало очков' };
    if (item.type === 'weapon') {
      const st = this.weapons[item.id];
      if (!st || st.owned) return { ok: false, reason: 'уже куплено' };
      st.owned = true;
      this.score -= item.price;
      this.audio.uiClick();
      this.hooks.onAnnounce?.(`КУПЛЕНО: ${item.name}`, 2);
      this.hooks.onStats?.(this.getStats());
      return { ok: true, bought: item.id };
    }
    if (item.type === 'ammo') {
      if (this.reserve >= 240) return { ok: false, reason: 'запас полон' };
      this.reserve = Math.min(240, this.reserve + 60);
      this.score -= item.price;
      this.audio.uiClick();
      this.hooks.onStats?.(this.getStats());
      return { ok: true };
    }
    if (item.type === 'medkit') {
      if (this.hp >= 100) return { ok: false, reason: 'HP полон' };
      this.hp = Math.min(100, this.hp + 50);
      this.score -= item.price;
      this.audio.uiClick();
      this.hooks.onStats?.(this.getStats());
      return { ok: true };
    }
    return { ok: false };
  }

  // ---------------- main update ----------------
  update(dt) {
    if (!this.enabled || this.paused) return;
    dt = Math.min(dt, 0.05);

    this.fireCd -= dt;

    // --- look ---
    this.playerObj.rotation.y = this.yaw;

    // --- move ---
    const k = this.keys;
    let ix = 0, iz = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) iz -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) iz += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) ix -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) ix += 1;
    const running = k.has('ShiftLeft') || k.has('ShiftRight');
    const speed = running ? RUN_SPEED : WALK_SPEED;

    const moving = (ix !== 0 || iz !== 0);
    const wish = new THREE.Vector3(ix, 0, iz);
    if (moving) wish.normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw).multiplyScalar(speed);

    // accelerate toward wish
    const accel = this.grounded ? 40 : 8;
    this.vel.x += (wish.x - this.vel.x) * Math.min(1, accel * dt / 6);
    this.vel.z += (wish.z - this.vel.z) * Math.min(1, accel * dt / 6);

    // jump
    if (k.has('Space') && this.grounded) {
      this.vel.y = JUMP_V;
      this.grounded = false;
    }

    // gravity
    this.vel.y -= GRAVITY * dt;

    // horizontal
    const delta = new THREE.Vector3(this.vel.x * dt, 0, this.vel.z * dt);
    this.moveWithCollision(this.playerObj.position, delta, PLAYER_R);

    // vertical
    const prevFeet = this.feetY;
    this.feetY += this.vel.y * dt;
    const support = Math.max(
      this.supportHeight(this.playerObj.position.x, this.playerObj.position.z, prevFeet, PLAYER_R),
      this.env.groundHeight(this.playerObj.position.x, this.playerObj.position.z),
    );
    if (this.feetY <= support) {
      if (!this.grounded && this.vel.y < -6 && this.settings.shake) this.shake = Math.min(this.shake + 0.1, 0.3);
      this.feetY = support;
      this.vel.y = 0;
      this.grounded = true;
    } else this.grounded = false;

    const hSpeed = Math.hypot(this.vel.x, this.vel.z);

    // --- bob & footsteps ---
    if (this.grounded && hSpeed > 0.6) {
      this.bobPhase += dt * hSpeed * 1.15;
      this.stepPhase += dt * hSpeed;
      if (this.stepPhase > 2.6) {
        this.stepPhase = 0;
        this.audio._noise?.({ dur: 0.07, type: 'bandpass', freq: 700, q: 1.4, gain: 0.16, decay: 0.07 });
      }
    }

    // camera transform: eye height + bob + shake
    const bobAmt = this.grounded ? Math.min(1, hSpeed / RUN_SPEED) : 0;
    let bobX = 0, bobY = 0, bobRoll = 0;
    if (bobAmt > 0.05) {
      bobX = Math.cos(this.bobPhase) * 0.035 * bobAmt;
      bobY = Math.abs(Math.sin(this.bobPhase)) * 0.045 * bobAmt;
      bobRoll = Math.cos(this.bobPhase) * 0.006 * bobAmt;
    }

    // shake
    this.shake = Math.max(0, this.shake - dt * 2.4);
    let shX = 0, shY = 0, shRoll = 0;
    if (this.shake > 0.001) {
      const s = this.shake;
      shX = (Math.random() - 0.5) * s * 0.5;
      shY = (Math.random() - 0.5) * s * 0.5;
      shRoll = (Math.random() - 0.5) * s * 0.12;
    }

    // recoil spring (aim punch)
    this.recoilVel += (-this.recoilPitch * 90 - this.recoilVel * 12) * dt;
    this.recoilPitch += this.recoilVel * dt;
    this.recoilPitch = clamp(this.recoilPitch, -0.001, 0.16);

    this.playerObj.position.y = EYE + this.feetY;
    this.camera.position.set(bobX + shX, bobY + shY, 0);
    this.camera.rotation.x = this.pitch + this.recoilPitch * 0.5;
    this.camera.rotation.z = bobRoll + shRoll;

    // FOV kick while sprinting
    const targetFov = this.settings.fov + (running && hSpeed > 6 ? 5 : 0);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 8);
      this.camera.updateProjectionMatrix();
    }

    // --- weapon ---
    this.updateWeapon(dt, hSpeed, running, bobAmt);

    // --- shooting ---
    if (document.pointerLockElement === this.hooks.lockTarget()) {
      const def = this.currentWeapon();
      const wantFire = def.kind === 'auto' ? this.mouseDown : (this.mouseDown && !this._prevMouseDown);
      if (wantFire) this.fire();
    }
    this._prevMouseDown = this.mouseDown;

    // reload progress
    if (this.reloading) {
      this.reloadT += dt;
      if (this.reloadT >= (this.reloadDur || 1.8)) this.finishReload();
    }

    // spread decay
    this.spread = Math.max(0, this.spread - dt * 1.7);

    // --- waves & zombies ---
    this.updateWaves(dt);

    // health regen after 6 s without damage
    this.dmgTimer = (this.dmgTimer || 0) + dt;
    if (this.dmgTimer > 6 && this.hp < 100 && this.hp > 0) {
      this.hp = Math.min(100, this.hp + 7 * dt);
    }
    const playerPos = this.playerObj.position;
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];
      const removed = z.update(dt, playerPos);
      if (removed) {
        this.scene.remove(z.root);
        z.root.traverse((o) => {
          if (o.isMesh || o.isSkinnedMesh) {
            o.geometry?.dispose?.();
            o.material?.dispose?.();
          }
        });
        z.mixer.stopAllAction();
        this.zombies.splice(i, 1);
      }
    }

    // --- effects ---
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.life -= dt;
      if (e.type === 'particles') {
        const attr = e.obj.geometry.attributes.position;
        const arr = attr.array;
        for (let p = 0, v = 0; p < arr.length; p += 3, v++) {
          const vel = e.vel[v];
          vel.y -= e.gravity * dt;
          arr[p] += vel.x * dt;
          arr[p + 1] += vel.y * dt;
          arr[p + 2] += vel.z * dt;
          const gy = this.env.groundHeight(arr[p], arr[p + 2]) + 0.03;
          if (arr[p + 1] < gy) { arr[p + 1] = gy; vel.set(0, 0, 0); }
        }
        attr.needsUpdate = true;
        e.obj.material.opacity = Math.max(0, e.life / e.max);
      } else {
        e.obj.material.opacity = Math.max(0, e.life / e.max);
      }
      if (e.life <= 0) {
        this.scene.remove(e.obj);
        e.obj.geometry.dispose();
        e.obj.material.dispose();
        this.effects.splice(i, 1);
      }
    }

    // muzzle flash decay
    if (this.flashSprite && this.flashSprite.material.opacity > 0) {
      this.flashSprite.material.opacity = Math.max(0, this.flashSprite.material.opacity - dt * 18);
    }
    if (this.flashLight && this.flashLight.intensity > 0) {
      this.flashLight.intensity = Math.max(0, this.flashLight.intensity - dt * 950);
    }

    // --- HUD ---
    this.hooks.onStats?.(this.getStats());
  }

  updateWeapon(dt, hSpeed, running, bobAmt) {
    if (!this.gunMixer) return;

    // one-shots (draw / reload / shot) temporarily take over the rig
    const g = this.gunActions;
    let oneShotW = 0;
    if (g.draw && this._drawT > 0) oneShotW = Math.max(oneShotW, g.draw.getEffectiveWeight());
    if (g.reload && this.reloading) oneShotW = Math.max(oneShotW, g.reload.getEffectiveWeight());
    if (g.shot && this.shotAnimT > 0) oneShotW = Math.max(oneShotW, g.shot.getEffectiveWeight());
    oneShotW = Math.min(1, oneShotW);
    const k = 1 - oneShotW;

    // locomotion blend (weights sum to 1, scaled down under one-shots)
    const walkW = smoothstep(0.6, 3.2, hSpeed) * (1 - smoothstep(5.6, 7.6, hSpeed));
    const runW = smoothstep(5.6, 7.6, hSpeed);
    const idleW = Math.max(0, 1 - walkW - runW);
    if (g.idle) g.idle.setEffectiveWeight(idleW * k);
    if (g.walk) g.walk.setEffectiveWeight(walkW * k);
    if (g.run) g.run.setEffectiveWeight(runW * k);

    // one-shots
    if (this.shotAnimT > 0) {
      this.shotAnimT -= dt;
      if (this.shotAnimT <= 0 && g.shot) g.shot.fadeOut(0.1);
    }
    if (this._drawT > 0) {
      this._drawT -= dt;
      if (this._drawT <= 0 && g.draw) g.draw.fadeOut(0.15);
    }

    this.gunMixer.update(dt);

    // recoil + sway + bob offsets on mount
    this.gunRecoil.multiplyScalar(Math.max(0, 1 - dt * 11));
    this.gunSway.multiplyScalar(Math.max(0, 1 - dt * 6));

    const swayX = this.gunSway.x + Math.cos(this.bobPhase) * 0.012 * bobAmt;
    const swayY = this.gunSway.y + Math.abs(Math.sin(this.bobPhase)) * 0.01 * bobAmt;
    const targetZ = this.gunRecoil.z;
    // procedural dips: reload (no reload anim) + weapon switch raise
    if (this._switchDip > 0) this._switchDip = Math.max(0, this._switchDip - dt * 3.2);
    const dipTarget = (this.reloading && !g.reload ? -0.13 : 0) - this._switchDip * 0.28;
    this._dip = (this._dip || 0) + (dipTarget - (this._dip || 0)) * Math.min(1, dt * 10);
    this.gunMount.position.x += (swayX - this.gunMount.position.x) * Math.min(1, dt * 12);
    this.gunMount.position.y += (swayY + this._dip - this.gunMount.position.y) * Math.min(1, dt * 12);
    this.gunMount.position.z += (targetZ - this.gunMount.position.z) * Math.min(1, dt * 16);
    this.gunMount.rotation.x += ((this.gunRecoil.z * 1.6) - this.gunMount.rotation.x) * Math.min(1, dt * 14);
    this.gunMount.rotation.y += ((-this.gunSway.x * 2.2) - this.gunMount.rotation.y) * Math.min(1, dt * 10);
    this.gunMount.rotation.z += ((-this.gunSway.x * 1.2) - this.gunMount.rotation.z) * Math.min(1, dt * 10);
  }

  getStats() {
    const def = this.currentWeapon();
    return {
      hp: Math.max(0, Math.ceil(this.hp)),
      mag: this.mag,
      reserve: this.reserve,
      wave: Math.max(1, this.wave),
      alive: this.alive + this.spawnQueue,
      score: this.score,
      reloading: this.reloading,
      spread: this.spread,
      lowHp: this.hp < 35 ? 1 - this.hp / 35 : 0,
      weapon: def.name,
      ammoLabel: def.ammo,
      intermission: Math.max(0, this.intermission),
      owned: WEAPONS.filter((w) => this.weapons[w.id]?.owned).map((w) => w.id),
      current: this.currentId,
    };
  }
}
