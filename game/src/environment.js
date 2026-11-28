// World builder: arena, props, sky, lights, dust, graphics hooks.
import * as THREE from 'three';
import {
  asphaltTexture, concreteTexture, metalTexture, brickTexture, woodTexture,
  glowSpriteTexture, moonTexture, starTexture,
} from './textures.js';
import { fogDensity } from './settings.js';

const ARENA = 42; // half-size of playable area

export class Environment {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.colliders = [];     // Box3 list for movement
    this.shootables = [];    // meshes for bullet raycasts
    this.lamps = [];         // { light, base, cone, flicker }
    this.dust = null;
    this.moonLight = null;
    this.envTex = null;
    this._t = 0;
    this.build();
  }

  build() {
    const scene = this.scene;

    scene.fog = new THREE.FogExp2(0x0a0e16, fogDensity(55));
    scene.background = new THREE.Color(0x05070c);

    // ---------- sky dome ----------
    const skyGeo = new THREE.SphereGeometry(380, 32, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        top: { value: new THREE.Color(0x03040a) },
        mid: { value: new THREE.Color(0x0a1226) },
        bottom: { value: new THREE.Color(0x18202f) },
      },
      vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `
        uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; varying vec3 vP;
        void main(){
          float h = normalize(vP).y;
          vec3 c = mix(bottom, mid, smoothstep(-0.08, 0.28, h));
          c = mix(c, top, smoothstep(0.25, 0.85, h));
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    scene.add(new THREE.Mesh(skyGeo, skyMat));

    // ---------- stars ----------
    const starCount = 700;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(Math.random() * 0.92); // upper dome
      const r = 360;
      starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      starPos[i * 3 + 1] = r * Math.cos(ph) + 10;
      starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
      size: 1.6, map: starTexture(), transparent: true, opacity: 0.85,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false,
    }));
    scene.add(stars);

    // ---------- moon ----------
    const moonMat = new THREE.SpriteMaterial({
      map: moonTexture(), transparent: true, fog: false, depthWrite: false,
      color: 0xffffff,
    });
    const moon = new THREE.Sprite(moonMat);
    moon.scale.set(46, 46, 1);
    moon.position.set(-160, 150, -240);
    scene.add(moon);

    // ---------- lights ----------
    scene.add(new THREE.HemisphereLight(0x33446b, 0x0a0b0d, 0.8));

    const moonLight = new THREE.DirectionalLight(0x9db4ff, 0.85);
    moonLight.position.set(-60, 90, -80);
    moonLight.castShadow = true;
    moonLight.shadow.mapSize.set(2048, 2048);
    moonLight.shadow.camera.left = -60;
    moonLight.shadow.camera.right = 60;
    moonLight.shadow.camera.top = 60;
    moonLight.shadow.camera.bottom = -60;
    moonLight.shadow.camera.near = 10;
    moonLight.shadow.camera.far = 220;
    moonLight.shadow.bias = -0.0006;
    moonLight.shadow.normalBias = 0.02;
    scene.add(moonLight);
    scene.add(moonLight.target);
    this.moonLight = moonLight;

    // ---------- ground ----------
    const groundTex = asphaltTexture(16);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA * 2 + 8, ARENA * 2 + 8),
      new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.94, metalness: 0.04, color: 0xb9bec9 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ground.name = 'ground';
    scene.add(ground);
    this.shootables.push(ground);
    this.ground = ground;

    // painted zone circle
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(17.6, 18.4, 64),
      new THREE.MeshBasicMaterial({ color: 0x8a8f99, transparent: true, opacity: 0.22, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    scene.add(ring);

    // ---------- perimeter walls ----------
    const wallMat = new THREE.MeshStandardMaterial({
      map: brickTexture(8), roughness: 0.92, metalness: 0.02, color: 0x9a938e,
    });
    const wallH = 5.2;
    const mkWall = (w, d, x, z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, d), wallMat);
      m.position.set(x, wallH / 2, z);
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
      this.shootables.push(m);
      this.addCollider(m);
    };
    const L = ARENA * 2 + 2;
    mkWall(L, 1.4, 0, -ARENA - 0.7);
    mkWall(L, 1.4, 0, ARENA + 0.7);
    mkWall(1.4, L, -ARENA - 0.7, 0);
    mkWall(1.4, L, ARENA + 0.7, 0);

    // wall caps (brighter top edge)
    const capMat = new THREE.MeshStandardMaterial({ color: 0x2c3038, roughness: 0.7, metalness: 0.3 });
    [
      [L, 0.2, 0, -ARENA - 0.7], [L, 0.2, 0, ARENA + 0.7],
      [0.2, L, -ARENA - 0.7, 0], [0.2, L, ARENA + 0.7, 0],
    ].forEach(([w, d, x, z]) => {
      const c = new THREE.Mesh(new THREE.BoxGeometry(w, 0.25, d), capMat);
      c.position.set(x, wallH + 0.12, z);
      scene.add(c);
    });

    // ---------- container blocks ----------
    const contColors = [0x7a4a2a, 0x2f5a4a, 0x4a4f6a, 0x6a2a2a, 0x5a5a30];
    const contMat = contColors.map((c) => new THREE.MeshStandardMaterial({
      map: metalTexture(2, '#888'), color: c, roughness: 0.68, metalness: 0.55,
    }));
    const containers = [
      { x: -16, z: -12, ry: 0, c: 0 }, { x: -16, z: -9.3, ry: 0, c: 1 },
      { x: -16, z: -10.65, ry: 0, c: 2, y: 2.6 }, // stacked
      { x: 15, z: 10, ry: Math.PI / 2, c: 3 },
      { x: 17.7, z: 10, ry: Math.PI / 2, c: 4 },
      { x: 8, z: -17, ry: 0.3, c: 1 },
      { x: -6, z: 17, ry: -0.2, c: 0 },
      { x: 24, z: -14, ry: Math.PI / 2, c: 2 },
      { x: -26, z: 8, ry: 0.1, c: 3 },
    ];
    containers.forEach(({ x, z, ry, c, y = 1.3 }) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(6.2, 2.6, 2.6), contMat[c]);
      m.position.set(x, y, z);
      m.rotation.y = ry;
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
      this.shootables.push(m);
      this.addCollider(m);
    });

    // ---------- crates ----------
    const crateMat = new THREE.MeshStandardMaterial({ map: woodTexture(1), roughness: 0.9, color: 0xb59a72 });
    const CRATE_H = 1.15;
    const crates = [
      [-8, -6, 1.3, 0], [-6.6, -6.4, 1.3, 0], [-7.4, -5.2, 1.0, CRATE_H], // last = stacked on top
      [10, 4, 1.3, 0], [11.4, 4.3, 1.1, 0], [10.6, 5.4, 0.9, CRATE_H],
      [-2, -14, 1.4, 0], [-0.6, -14.3, 1.1, 0],
      [20, 20, 1.3, 0], [21.4, 20.4, 1.0, CRATE_H], [20.7, 21.6, 1.2, 0],
      [-22, -20, 1.3, 0], [-20.6, -20.5, 1.1, 0], [-21.4, -19.2, 0.9, CRATE_H],
      [4, 22, 1.2, 0], [5.3, 22.3, 1.0, 0],
      [-30, -4, 1.3, 0], [-28.6, -4.4, 1.0, CRATE_H],
      [30, 2, 1.3, 0], [31.3, 2.4, 1.1, 0],
      [0, 6, 1.1, 0], [1.3, 6.3, 0.9, 0],
    ];
    crates.forEach(([x, z, s, bottom]) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(s, CRATE_H, s), crateMat);
      m.position.set(x, bottom + CRATE_H / 2, z);
      m.rotation.y = Math.random() * 0.4 - 0.2;
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
      this.shootables.push(m);
      this.addCollider(m);
    });

    // ---------- barrels ----------
    const barrelMat = new THREE.MeshStandardMaterial({ color: 0x8a3a20, roughness: 0.6, metalness: 0.5 });
    const barrelMat2 = new THREE.MeshStandardMaterial({ color: 0x2a4a5a, roughness: 0.6, metalness: 0.5 });
    const barrels = [
      [-12, 8], [-11.2, 8.6], [-12.6, 9.1], [14, -6], [14.8, -6.6], [13.3, -6.9],
      [26, 14], [26.8, 14.5], [-26, -12], [-25.3, -12.7], [7, 14], [-4, -24],
      [18, 26], [-18, 24], [34, -20], [-34, 18],
    ];
    barrels.forEach(([x, z], i) => {
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55, 0.55, 1.5, 16),
        i % 3 ? barrelMat : barrelMat2
      );
      m.position.set(x, 0.75, z);
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
      this.shootables.push(m);
      this.addCollider(m);
    });

    // ---------- concrete blocks (cover) ----------
    const concMat = new THREE.MeshStandardMaterial({ map: concreteTexture(2), roughness: 0.95, color: 0xb8bcc4 });
    const blocks = [
      [0, -8, 4.5, 1.6, 1.0], [0, 12, 4.5, 1.6, 1.0],
      [-20, 0, 1.4, 5.0, 1.1], [20, -2, 1.4, 5.0, 1.1],
      [-10, -22, 3.5, 1.4, 1.0], [12, 18, 3.5, 1.4, 1.0],
      [32, 30, 3.0, 1.5, 1.2], [-32, -30, 3.0, 1.5, 1.2],
    ];
    blocks.forEach(([x, z, w, d, h]) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), concMat);
      m.position.set(x, h / 2, z);
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
      this.shootables.push(m);
      this.addCollider(m);
    });

    // ---------- lamp posts ----------
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x23262c, roughness: 0.5, metalness: 0.8 });
    const lampPositions = [
      [-24, -24], [24, -24], [-24, 24], [24, 24], [0, -30], [0, 30], [-30, 0], [30, 0],
    ];
    const glowTex = glowSpriteTexture();
    lampPositions.forEach(([x, z], i) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 7, 8), poleMat);
      pole.position.y = 3.5;
      pole.castShadow = true;
      g.add(pole);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.12), poleMat);
      arm.position.set(0.6, 6.9, 0);
      g.add(arm);

      const headMat = new THREE.MeshStandardMaterial({
        color: 0x1a1c20, emissive: 0xffb46a, emissiveIntensity: 2.2, roughness: 0.4,
      });
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.22, 0.4), headMat);
      head.position.set(1.2, 6.8, 0);
      g.add(head);

      const spr = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: 0xffb46a, transparent: true, opacity: 0.85,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      spr.scale.set(3.4, 3.4, 1);
      spr.position.set(1.2, 6.7, 0);
      g.add(spr);

      const light = new THREE.PointLight(0xffa050, 45, 32, 1.7);
      light.position.set(1.2, 6.5, 0);
      g.add(light);

      // fake volumetric cone
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(2.6, 6.4, 20, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xffb46a, transparent: true, opacity: 0.05,
          blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        })
      );
      cone.position.set(1.2, 3.5, 0);
      g.add(cone);

      scene.add(g);
      this.lamps.push({
        light, spr, headMat, cone,
        base: 45 + (i % 3) * 6,
        flicker: i === 2 || i === 5, // two flickering lamps
        seed: Math.random() * 100,
      });
    });

    // ---------- ambient dust ----------
    const dustN = 420;
    const dPos = new Float32Array(dustN * 3);
    for (let i = 0; i < dustN; i++) {
      dPos[i * 3] = (Math.random() - 0.5) * ARENA * 2;
      dPos[i * 3 + 1] = Math.random() * 7 + 0.3;
      dPos[i * 3 + 2] = (Math.random() - 0.5) * ARENA * 2;
    }
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
    this.dust = new THREE.Points(dGeo, new THREE.PointsMaterial({
      color: 0x8fa4c8, size: 0.05, transparent: true, opacity: 0.55,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    scene.add(this.dust);

    // ---------- environment map (for metal reflections) ----------
    this.buildEnvMap();
    scene.environment = this.envTex;
  }

  buildEnvMap() {
    // tiny scene → PMREM for subtle night reflections
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const s = new THREE.Scene();
    const geo = new THREE.SphereGeometry(50, 16, 12);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {},
      vertexShader: `varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying vec3 vP; void main(){
        float h = normalize(vP).y;
        vec3 c = mix(vec3(0.05,0.06,0.09), vec3(0.10,0.14,0.24), smoothstep(-0.2,0.7,h));
        c += vec3(0.5,0.55,0.7) * smoothstep(0.75,0.95,h) * 0.4;
        gl_FragColor = vec4(c,1.0);
      }`,
    });
    s.add(new THREE.Mesh(geo, mat));
    const warm = new THREE.Mesh(
      new THREE.BoxGeometry(6, 2, 1),
      new THREE.MeshBasicMaterial({ color: 0xff9a4a })
    );
    warm.position.set(10, 6, -8);
    s.add(warm);
    this.envTex = pmrem.fromScene(s, 0.04).texture;
    pmrem.dispose();
    geo.dispose(); mat.dispose();
  }

  addCollider(mesh) {
    mesh.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(mesh);
    this.colliders.push(box);
  }

  // ---------------- runtime ----------------
  update(dt, cameraPos) {
    this._t += dt;

    // lamp flicker
    for (const l of this.lamps) {
      if (l.flicker) {
        const n = Math.sin(this._t * 31 + l.seed) * Math.sin(this._t * 7.3 + l.seed * 2);
        const drop = n > 0.86 ? 0.15 : 1;
        const jitter = 0.88 + 0.12 * Math.sin(this._t * 47 + l.seed * 10);
        l.light.intensity = l.base * jitter * drop;
        l.headMat.emissiveIntensity = 2.2 * jitter * drop;
        if (l.spr) l.spr.material.opacity = 0.85 * jitter * drop;
        if (l.cone) l.cone.material.opacity = 0.05 * jitter * drop;
      }
    }

    // dust drift
    if (this.dust) {
      const p = this.dust.geometry.attributes.position;
      const arr = p.array;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] += Math.sin(this._t * 0.5 + i) * 0.004;
        arr[i + 1] += Math.cos(this._t * 0.35 + i * 0.7) * 0.0022;
        if (arr[i + 1] > 7.5) arr[i + 1] = 0.3;
        if (arr[i + 1] < 0.2) arr[i + 1] = 7.2;
      }
      p.needsUpdate = true;
    }
  }

  /** Apply live graphics settings to the world. */
  applyGraphics(s) {
    const r = this.renderer;
    r.shadowMap.enabled = s.shadows > 0;
    if (this.moonLight) {
      this.moonLight.castShadow = s.shadows > 0;
      if (s.shadows > 0 && this.moonLight.shadow.mapSize.x !== s.shadows) {
        this.moonLight.shadow.mapSize.set(s.shadows, s.shadows);
        if (this.moonLight.shadow.map) {
          this.moonLight.shadow.map.dispose();
          this.moonLight.shadow.map = null;
        }
      }
      this.moonLight.visible = true;
    }
    if (this.scene.fog) this.scene.fog.density = fogDensity(s.fog);
    this.scene.environment = s.env ? this.envTex : null;
    // materials need update when env changes
    this.scene.traverse((o) => { if (o.isMesh && o.material && o.material.isMeshStandardMaterial) o.material.needsUpdate = true; });
  }

  get bounds() { return ARENA; }
}
