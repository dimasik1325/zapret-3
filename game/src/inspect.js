// Temporary model-inspection page: /inspect.html?scene=forest|actors
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const params = new URLSearchParams(location.search);
const scene = params.get('scene') || 'forest';
document.getElementById('lbl').textContent = scene;

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 900);
const sc = new THREE.Scene();
sc.background = new THREE.Color(0x141a26);
sc.add(new THREE.HemisphereLight(0xcfe0ff, 0x3a3630, 1.6));
const sun = new THREE.DirectionalLight(0xfff2dd, 2.2); sun.position.set(30, 60, 20); sc.add(sun);

function label(text, x, y) {
  const d = document.createElement('div');
  d.textContent = text;
  d.style.cssText = `position:fixed;left:${x}px;top:${y}px;color:#9fc;font:13px monospace;text-shadow:0 0 4px #000;z-index:9`;
  document.body.appendChild(d);
}

function grid(s, step) { sc.add(new THREE.GridHelper(s, s / step, 0x446688, 0x223344)); }

function animate() { renderer.render(sc, camera); }
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); animate(); });

if (scene === 'forest') {
  grid(60, 3);
  loader.load('models/forest.glb', (g) => {
    const root = g.scene;
    const bb = new THREE.Box3().setFromObject(root);
    const c = bb.getCenter(new THREE.Vector3());
    const s = bb.getSize(new THREE.Vector3());
    console.log('FOREST', `min(${bb.min.x.toFixed(1)},${bb.min.y.toFixed(1)},${bb.min.z.toFixed(1)})`, `size(${s.x.toFixed(1)},${s.y.toFixed(1)},${s.z.toFixed(1)})`);
    document.getElementById('lbl').textContent = `forest size ${s.x.toFixed(1)} x ${s.y.toFixed(1)} x ${s.z.toFixed(1)}`;
    sc.add(root);
    // close ground-level view along the scene
    const cam = params.get('cam') || 'far';
    if (cam === 'far') { camera.position.set(c.x + s.x * 1.2, s.y * 3 + 6, c.z + s.z * 2 + 12); camera.lookAt(c); }
    else { camera.position.set(c.x + 8, 1.7, c.z + 10); camera.lookAt(c.x, 1.0, c.z - 4); }
    animate();
    // structure dump: biggest meshes + how many textured
    let meshes = 0, textured = 0;
    const tops = [];
    root.traverse((o) => {
      if (o.isMesh) {
        meshes++;
        const m = o.material;
        if (m && (m.map || m.color.getHex() !== 0xffffff)) textured++;
        const b = new THREE.Box3().setFromObject(o);
        const sz = b.getSize(new THREE.Vector3());
        tops.push({ n: o.name.slice(0, 40), v: sz.x * sz.y * sz.z, s: sz });
      }
    });
    tops.sort((a, b) => b.v - a.v);
    console.log('meshes', meshes, 'textured/colored', textured);
    tops.slice(0, 8).forEach(t => console.log('big:', t.n, `(${t.s.x.toFixed(1)},${t.s.y.toFixed(1)},${t.s.z.toFixed(1)})`));
  }, undefined, (e) => { console.error('forest ERR', e); animate(); });
} else {
  // actors: each model normalized, laid out in a row with labels
  grid(40, 2);
  const items = [
    ['models/fps_pistol.glb', 'pistol'],
    ['models/mp5a5.glb', 'mp5'],
    ['models/awm.glb', 'awm'],
    ['models/zombie_kenney.glb', 'kenney'],
    ['models/zombie_mutant.glb', 'mutant'],
    ['models/ripper.glb', 'ripper'],
  ];
  const weapons = new Set(['pistol', 'mp5', 'awm']);
  let pending = items.length;
  items.forEach(([url, name], i) => {
    const x = -8.75 + i * 3.5;
    label(name, 40 + i * 230, 700);
    loader.load(url, (g) => {
      const root = g.scene;
      const bb = new THREE.Box3().setFromObject(root);
      const size = bb.getSize(new THREE.Vector3());
      const ctr = bb.getCenter(new THREE.Vector3());
      console.log(name, 'size', [size.x, size.y, size.z].map(v => +v.toFixed(3)).join(','), 'anims', g.animations.map(a => a.name).join('|'));
      if (weapons.has(name)) {
        // normalize: longest axis → 1.4m, feet-ish at hand height
        const longest = Math.max(size.x, size.y, size.z);
        const k = 1.4 / longest;
        root.scale.setScalar(k);
        root.position.set(x - ctr.x * k, 1.3 - ctr.y * k, -ctr.z * k);
      } else {
        const k = 1.7 / Math.max(size.y, 0.001);
        root.scale.setScalar(k);
        root.position.set(x - ctr.x * k, -bb.min.y * k, -ctr.z * k);
      }
      sc.add(root);
      if (--pending === 0) { camera.position.set(0, 1.7, 13.5); camera.lookAt(0, 1.0, 0); animate(); }
    }, undefined, (e) => { console.error(name, 'ERR', e.message); if (--pending === 0) { camera.position.set(0, 1.7, 13.5); camera.lookAt(0, 1.0, 0); animate(); } });
  });
  camera.position.set(0, 1.7, 13.5); camera.lookAt(0, 1.0, 0);
}
animate();
window.__ready = true;
