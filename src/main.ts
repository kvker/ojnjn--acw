import * as THREE from 'three';
import './style.css';
import { Live2DMaid, type FishMaidAction } from './character/live2dMaid';

const app = document.querySelector<HTMLDivElement>('#app');
if (app) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdbe7fb);

  const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 30);
  camera.position.set(0, 0.55, 2.85);
  camera.lookAt(0, 0.55, 0);

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.appendChild(renderer.domElement);

  // soft backdrop glow behind the character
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
    new THREE.PlaneGeometry(2.4, 2.4),
    new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false }),
  );
  glow.position.set(0, 0.58, -0.6);
  scene.add(glow);

  const maid = new Live2DMaid();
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
  window.addEventListener('pointermove', (e) => {
    const nx = (e.clientX / window.innerWidth) * 2 - 1;
    const ny = (e.clientY / window.innerHeight) * 2 - 1;
    maid.setPointer(nx, ny * -1);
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
    camera.position.y = 0.55 + (Math.random() - 0.5) * shake;
    camera.lookAt(0, 0.55, 0);
    renderer.render(scene, camera);
    requestAnimationFrame(tick);
  };

  maid
    .load('./models/fishmaid_2d.png')
    .then(() => {
      (window as unknown as { __maid?: Live2DMaid; __ready?: boolean }).__maid = maid;
      (window as unknown as { __ready?: boolean }).__ready = true;
      requestAnimationFrame(tick);
    })
    .catch((err) => {
      console.error('fishmaid load failed', err);
    });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}
