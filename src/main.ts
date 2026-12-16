import * as THREE from 'three';
import './style.css';
import { AdultMaid, type FishMaidAction } from './character/adultMaid';

const app = document.querySelector<HTMLDivElement>('#app');
if (app) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdbe7fb);

  const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 40);
  camera.position.set(0, 0.95, 4.7);
  camera.lookAt(0, 0.86, 0);

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.appendChild(renderer.domElement);

  // lights for toon shading
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9fb2df, 1.35));
  const key = new THREE.DirectionalLight(0xffffff, 2.0);
  key.position.set(-1.6, 2.6, 3.2);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xdfe9ff, 0.6);
  fill.position.set(2.2, 1.2, 2.4);
  scene.add(fill);

  // backdrop glow
  const glowTex = (() => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 256;
    const ctx = cv.getContext('2d')!;
    const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 126);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.55, 'rgba(226,238,255,0.55)');
    g.addColorStop(1, 'rgba(219,231,251,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(4.2, 4.2),
    new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false }),
  );
  glow.position.set(0, 0.9, -1.5);
  scene.add(glow);

  // contact shadow blob
  const blobTex = (() => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const ctx = cv.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, 'rgba(40,60,110,0.4)');
    g.addColorStop(1, 'rgba(40,60,110,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(1.2, 0.7),
    new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false }),
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.002;
  scene.add(blob);

  const loading = document.createElement('div');
  loading.className = 'loading';
  loading.textContent = '加载模型中…';
  app.appendChild(loading);

  const maid = new AdultMaid();
  scene.add(maid.root);

  const actions: Array<{ key: FishMaidAction; label: string }> = [
    { key: 'punch', label: '拳头' },
    { key: 'slap', label: '巴掌' },
    { key: 'scissors', label: '剪刀' },
    { key: 'tail', label: '甩尾' },
  ];
  const bar = document.createElement('div');
  bar.className = 'action-bar';
  for (const [i, a] of actions.entries()) {
    const btn = document.createElement('button');
    btn.textContent = `${i + 1} ${a.label}`;
    btn.dataset.action = a.key;
    btn.addEventListener('click', () => maid.play(a.key));
    bar.appendChild(btn);
  }
  app.appendChild(bar);

  window.addEventListener('keydown', (e) => {
    const idx = ['1', '2', '3', '4'].indexOf(e.key);
    if (idx >= 0) maid.play(actions[idx].key);
  });

  let shake = 0;
  maid.onImpact = () => {
    shake = 0.03;
  };

  let last = performance.now();
  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const pose = (window as unknown as { __pose?: { action: FishMaidAction | null; p: number } }).__pose;
    if (pose) {
      maid.poseAt(pose.action, pose.p);
    } else {
      maid.update(dt);
    }
    shake *= Math.pow(0.001, dt);
    camera.position.x = (Math.random() - 0.5) * shake;
    camera.position.y = 0.95 + (Math.random() - 0.5) * shake;
    camera.lookAt(0, 0.86, 0);
    renderer.render(scene, camera);
    requestAnimationFrame(tick);
  };

  maid
    .load('./models/adult_maid.glb')
    .then(() => {
      loading.remove();
      (window as unknown as { __maid?: AdultMaid; __ready?: boolean }).__maid = maid;
      (window as unknown as { __ready?: boolean }).__ready = true;
      requestAnimationFrame(tick);
    })
    .catch((err) => {
      loading.textContent = '模型加载失败';
      console.error('adult maid load failed', err);
    });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}
