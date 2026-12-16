import * as THREE from 'three';
import './style.css';
import { FishMaid, type FishMaidAction } from './character/fishMaid';

const app = document.querySelector<HTMLDivElement>('#app');
if (app) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdbe7fb);

  const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 30);
  camera.position.set(0, 0.62, 2.9);
  camera.lookAt(0, 0.52, 0);

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.appendChild(renderer.domElement);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x8fa6d8, 1.5));
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(-1.4, 2.6, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -1;
  key.shadow.camera.right = 1;
  key.shadow.camera.top = 1.4;
  key.shadow.camera.bottom = -1;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 8;
  key.shadow.bias = -0.0005;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xdfe9ff, 1.1);
  fill.position.set(2, 1.2, 2.2);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xbcd6ff, 1.4);
  rim.position.set(0.5, 1.6, -2.5);
  scene.add(rim);

  // soft contact shadow + shadow-catching floor
  const floor = new THREE.Mesh(new THREE.CircleGeometry(0.55, 48), new THREE.ShadowMaterial({ opacity: 0.2 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.001;
  floor.receiveShadow = true;
  scene.add(floor);

  const blobTex = (() => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const ctx = cv.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, 'rgba(40,60,110,0.42)');
    g.addColorStop(1, 'rgba(40,60,110,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.62),
    new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false }),
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.002;
  scene.add(blob);

  const maid = new FishMaid();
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
    shake = 0.035;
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
    camera.position.y = 0.62 + (Math.random() - 0.5) * shake;
    camera.lookAt(0, 0.52, 0);
    renderer.render(scene, camera);
    requestAnimationFrame(tick);
  };

  maid
    .load('./models/fishmaid.glb')
    .then(() => {
      (window as unknown as { __maid?: FishMaid; __ready?: boolean }).__maid = maid;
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
