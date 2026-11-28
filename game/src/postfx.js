// Post-processing: Render → Bloom → Output → Grade(vignette/grain/flash) → FXAA
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { bloomStrength } from './settings.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uDamage: { value: 0 },     // red flash on hit
    uLowHp: { value: 0 },      // 0..1 when health low
    uVignette: { value: 0.55 },
    uGrain: { value: 0.045 },
    uFlash: { value: 0 },      // white muzzle/light flash
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uTime, uDamage, uLowHp, uVignette, uGrain, uFlash;
    varying vec2 vUv;
    float rnd(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      // slight chromatic aberration toward edges (subtle)
      vec2 d = uv - 0.5;
      float r2 = dot(d, d);
      vec3 col;
      col.r = texture2D(tDiffuse, uv + d * r2 * 0.012).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - d * r2 * 0.012).b;

      // vignette
      float vig = smoothstep(0.92, 0.28, length(d) * 1.25);
      col *= mix(1.0, vig, uVignette);

      // low-hp desaturation + red pulse
      if (uLowHp > 0.001) {
        float l = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(col, vec3(l) * vec3(1.0, 0.45, 0.45), uLowHp * 0.55);
        col += vec3(0.20, 0.0, 0.01) * uLowHp * (0.35 + 0.3 * sin(uTime * 5.0));
      }

      // damage flash (edges red)
      col = mix(col, vec3(0.75, 0.02, 0.04), uDamage * smoothstep(0.12, 0.62, length(d)));

      // white flash
      col += vec3(uFlash);

      // film grain
      float g = rnd(uv * vec2(1920.0, 1080.0) + uTime * 60.0) - 0.5;
      col += g * uGrain;

      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class PostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    this.renderPass = new RenderPass(scene, camera);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.8, 0.55, 0.88);
    this.outputPass = new OutputPass();
    this.gradePass = new ShaderPass(GradeShader);
    this.fxaaPass = new ShaderPass(FXAAShader);

    this.composer = null;
    this._build();
  }

  _build() {
    if (this.composer) this.composer.dispose();
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const composer = new EffectComposer(this.renderer);
    composer.addPass(this.renderPass);
    composer.addPass(this.bloomPass);
    composer.addPass(this.outputPass);
    composer.addPass(this.gradePass);
    composer.addPass(this.fxaaPass);
    composer.setSize(size.x, size.y);
    this.composer = composer;
    this.setFxaa(this._fxaaOn ?? true);
  }

  setFxaa(on) {
    this._fxaaOn = on;
    if (!this.composer) return;
    this.fxaaPass.enabled = !!on;
    this.resize();
  }

  applyGraphics(s) {
    this.bloomPass.strength = bloomStrength(s.bloom);
    this.bloomPass.enabled = s.bloom > 0;
    this.setFxaa(s.fxaa);
  }

  resize() {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.composer.setSize(size.x, size.y);
    this.bloomPass.setSize(size.x, size.y);
    if (this._fxaaOn) {
      this.fxaaPass.material.uniforms.resolution.value.set(1 / size.x, 1 / size.y);
    }
  }

  update(dt, t) {
    this.gradePass.uniforms.uTime.value = t;
    // decay transient uniforms
    const u = this.gradePass.uniforms;
    u.uDamage.value = Math.max(0, u.uDamage.value - dt * 2.2);
    u.uFlash.value = Math.max(0, u.uFlash.value - dt * 6.0);
  }

  render(dt) {
    this.composer.render(dt);
  }
}
