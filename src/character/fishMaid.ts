import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { DURATION, HIT_AT, clamp01, easeInOutCubic, easeOutCubic, lerp, phase, type FishMaidAction } from './motion';

export type { FishMaidAction };

const PIVOTS = {
  head: new THREE.Vector3(0, 0.52, 0),
  hair: new THREE.Vector3(0, 0.76, -0.05),
  armR: new THREE.Vector3(0.135, 0.46, 0.025),
  armL: new THREE.Vector3(-0.135, 0.46, 0.025),
  handR: new THREE.Vector3(0.286, 0.378, 0.11),
  handL: new THREE.Vector3(-0.286, 0.378, 0.11),
  tail: new THREE.Vector3(0.04, 0.235, -0.125),
};

const HEAD_NAMES = new Set([
  'head', 'hair_cap', 'back_hair', 'headdress_band', 'ahoge', 'mouth', 'tongue', 'tooth',
]);
const HEAD_PREFIX = [
  'bang_', 'eyew_', 'eyerim_', 'iris_', 'iris_l_', 'pupil_', 'hl1_', 'hl2_', 'lash_', 'blush_',
  'fin_', 'fin_under_', 'bow_l1_', 'bow_l2_', 'bow_knot_', 'frill_',
];
const HAIR_PREFIX = ['side_lock_', 'side_lock2_', 'back_lock_', 'outer_lock_'];
const TAIL_NAMES = new Set(['tail', 'fluke_l', 'fluke_r', 'fluke_mid', 'fluke_under']);

function makeGradientMap(): THREE.DataTexture {
  const data = new Uint8Array([90, 170, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

type FxItem = {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  from: number;
  to: number;
  rot: number;
  rotSpeed: number;
  drift: THREE.Vector3;
};

export class FishMaid {
  readonly root = new THREE.Group();
  readonly rig = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly hair = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly armL = new THREE.Group();
  private readonly handR = new THREE.Group();
  private readonly handL = new THREE.Group();
  private readonly tail = new THREE.Group();

  private readonly fingerMeshes = new Map<string, THREE.Mesh[]>();
  private readonly thumbMeshes = new Map<string, THREE.Mesh[]>();
  private readonly fx: FxItem[] = [];
  private fxGroup = new THREE.Group();
  private textures: Record<string, THREE.Texture> = {};

  private action: FishMaidAction | null = null;
  private actionT = 0;
  private actionHit = false;
  private time = 0;

  onImpact?: (action: FishMaidAction) => void;

  constructor() {
    this.root.add(this.rig);
    this.root.add(this.fxGroup);
    this.rig.add(this.head, this.armR, this.armL, this.tail);
    this.head.add(this.hair);
    this.armR.add(this.handR);
    this.armL.add(this.handL);
    this.head.position.copy(PIVOTS.head);
    this.hair.position.copy(PIVOTS.hair);
    this.armR.position.copy(PIVOTS.armR);
    this.armL.position.copy(PIVOTS.armL);
    this.handR.position.copy(PIVOTS.handR).sub(PIVOTS.armR);
    this.handL.position.copy(PIVOTS.handL).sub(PIVOTS.armL);
    this.tail.position.copy(PIVOTS.tail);
  }

  async load(url: string): Promise<this> {
    const gltf = await new GLTFLoader().loadAsync(url);
    gltf.scene.updateMatrixWorld(true);
    const gradient = makeGradientMap();
    const meshes: THREE.Mesh[] = [];
    gltf.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });

    this.root.updateMatrixWorld(true);
    for (const mesh of meshes) {
      const name = mesh.name;
      const src = mesh.material as THREE.MeshStandardMaterial;
      const toon = new THREE.MeshToonMaterial({
        color: src.map ? new THREE.Color(0xffffff) : src.color ? src.color.clone() : new THREE.Color(0xffffff),
        map: src.map ?? null,
        gradientMap: src.map ? null : gradient,
      });
      if (src.emissive && src.emissiveIntensity > 0.5) {
        toon.emissive = src.emissive.clone();
        toon.emissiveIntensity = src.emissiveIntensity;
      }
      (mesh as unknown as { material: THREE.Material }).material = toon;
      mesh.castShadow = true;

      let target: THREE.Object3D = this.rig;
      if (HAIR_PREFIX.some((p) => name.startsWith(p))) target = this.hair;
      else if (HEAD_NAMES.has(name) || HEAD_PREFIX.some((p) => name.startsWith(p))) target = this.head;
      else if (name === 'arm_1') target = this.armR;
      else if (name === 'arm_-1') target = this.armL;
      else if (name === 'palm_1' || name.startsWith('finger_1_') || name === 'thumb_1') target = this.handR;
      else if (name === 'palm_-1' || name.startsWith('finger_-1_') || name === 'thumb_-1') target = this.handL;
      else if (TAIL_NAMES.has(name)) target = this.tail;

      target.attach(mesh);

      if (name.startsWith('finger_1_')) this.pushMap(this.fingerMeshes, '1', mesh);
      if (name.startsWith('finger_-1_')) this.pushMap(this.fingerMeshes, '-1', mesh);
      if (name === 'thumb_1') this.pushMap(this.thumbMeshes, '1', mesh);
      if (name === 'thumb_-1') this.pushMap(this.thumbMeshes, '-1', mesh);
    }

    this.buildFx();
    return this;
  }

  private pushMap(map: Map<string, THREE.Mesh[]>, key: string, mesh: THREE.Mesh) {
    const arr = map.get(key) ?? [];
    arr.push(mesh);
    map.set(key, arr);
  }

  play(action: FishMaidAction) {
    this.action = action;
    this.actionT = 0;
    this.actionHit = false;
  }

  get currentAction(): FishMaidAction | null {
    return this.action;
  }

  // ---------- VFX ----------
  private buildFx() {
    this.textures.burst = canvasTexture(256, 256, (ctx) => {
      ctx.translate(128, 128);
      const g = ctx.createRadialGradient(0, 0, 4, 0, 0, 120);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.35, 'rgba(255,236,150,0.95)');
      g.addColorStop(1, 'rgba(255,170,60,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const r = i % 2 === 0 ? 122 : 46;
        const a = (Math.PI * i) / 8;
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
    });
    this.textures.slapArc = canvasTexture(512, 256, (ctx) => {
      ctx.translate(256, 230);
      ctx.lineCap = 'round';
      const g = ctx.createLinearGradient(-220, 0, 220, 0);
      g.addColorStop(0, 'rgba(255,180,200,0)');
      g.addColorStop(0.45, 'rgba(255,210,225,0.95)');
      g.addColorStop(1, 'rgba(255,255,255,1)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 26;
      ctx.beginPath();
      ctx.arc(0, 0, 190, Math.PI * 1.08, Math.PI * 1.92);
      ctx.stroke();
      ctx.lineWidth = 9;
      ctx.globalAlpha = 0.8;
      ctx.beginPath();
      ctx.arc(0, 0, 155, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    });
    this.textures.palmPrint = canvasTexture(256, 256, (ctx) => {
      ctx.translate(128, 160);
      ctx.fillStyle = 'rgba(255,110,140,0.92)';
      ctx.beginPath();
      ctx.ellipse(0, 10, 44, 54, 0, 0, Math.PI * 2);
      ctx.fill();
      const fingers: Array<[number, number, number, number, number]> = [
        [-46, -44, 16, 34, -0.5], [-18, -70, 16, 42, -0.15], [14, -72, 16, 42, 0.1], [44, -52, 15, 34, 0.42], [64, 0, 14, 28, 1.0],
      ];
      for (const [x, y, rx, ry, rot] of fingers) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    });
    this.textures.slash = canvasTexture(512, 384, (ctx) => {
      ctx.lineCap = 'round';
      for (const [x1, y1, x2, y2] of [[70, 310, 420, 70], [420, 310, 70, 70]]) {
        ctx.shadowColor = 'rgba(120,210,255,0.95)';
        ctx.shadowBlur = 26;
        ctx.strokeStyle = 'rgba(255,255,255,0.98)';
        ctx.lineWidth = 16;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    });
    this.textures.tailArc = canvasTexture(512, 384, (ctx) => {
      ctx.translate(256, 300);
      ctx.lineCap = 'round';
      const g = ctx.createLinearGradient(-240, 0, 240, 0);
      g.addColorStop(0, 'rgba(90,160,255,0)');
      g.addColorStop(0.5, 'rgba(150,205,255,0.95)');
      g.addColorStop(1, 'rgba(255,255,255,1)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 34;
      ctx.beginPath();
      ctx.arc(0, 0, 210, Math.PI * 1.12, Math.PI * 1.9);
      ctx.stroke();
      ctx.lineWidth = 10;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(0, 0, 172, Math.PI * 1.16, Math.PI * 1.86);
      ctx.stroke();
    });
  }

  private spawnFx(kind: 'burst' | 'slapArc' | 'palmPrint' | 'slash' | 'tailArc') {
    const tex = this.textures[kind];
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
    const geo = new THREE.PlaneGeometry(1, 1);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 20;
    const cfg: Record<string, { pos: [number, number, number]; from: number; to: number; life: number; rot: number; rotSpeed: number; drift: [number, number, number] }> = {
      burst: { pos: [0.12, 0.52, 0.62], from: 0.2, to: 0.56, life: 0.22, rot: 0, rotSpeed: 2.4, drift: [0, 0, 0.3] },
      slapArc: { pos: [0.0, 0.56, 0.6], from: 0.5, to: 0.95, life: 0.24, rot: 0.1, rotSpeed: -1.2, drift: [0, 0, 0.25] },
      palmPrint: { pos: [0.02, 0.53, 0.66], from: 0.15, to: 0.3, life: 0.32, rot: -0.2, rotSpeed: 0, drift: [0, 0, 0.15] },
      slash: { pos: [0.0, 0.58, 0.62], from: 0.35, to: 0.8, life: 0.26, rot: 0, rotSpeed: 0.6, drift: [0, 0, 0.2] },
      tailArc: { pos: [-0.05, 0.38, 0.55], from: 0.55, to: 1.05, life: 0.26, rot: -0.15, rotSpeed: 0.8, drift: [0, 0, 0.2] },
    };
    const c = cfg[kind];
    mesh.position.set(...c.pos);
    mesh.rotation.z = c.rot;
    mesh.scale.setScalar(c.from);
    (mat as THREE.MeshBasicMaterial).opacity = 1;
    this.fxGroup.add(mesh);
    this.fx.push({
      mesh, life: 0, maxLife: c.life, from: c.from, to: c.to, rot: c.rot, rotSpeed: c.rotSpeed, drift: new THREE.Vector3(...c.drift),
    });
  }

  private updateFx(dt: number) {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.life += dt;
      const k = f.life / f.maxLife;
      if (k >= 1) {
        this.fxGroup.remove(f.mesh);
        f.mesh.geometry.dispose();
        (f.mesh.material as THREE.Material).dispose();
        this.fx.splice(i, 1);
        continue;
      }
      const e = easeOutCubic(k);
      f.mesh.scale.setScalar(lerp(f.from, f.to, e));
      f.mesh.rotation.z = f.rot + f.rotSpeed * f.life;
      f.mesh.position.addScaledVector(f.drift, dt);
      (f.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - k * k;
    }
  }

  // ---------- pose ----------
  private resetPose() {
    this.rig.position.set(0, 0, 0);
    this.rig.rotation.set(0, 0, 0);
    this.rig.scale.set(1, 1, 1);
    this.head.rotation.set(0, 0, 0);
    this.hair.rotation.set(0, 0, 0);
    this.armR.rotation.set(0, 0, 0);
    this.armL.rotation.set(0, 0, 0);
    this.handR.rotation.set(0, 0, 0);
    this.handL.rotation.set(0, 0, 0);
    this.tail.rotation.set(0, 0, 0);
    this.tail.position.copy(PIVOTS.tail);
    for (const arr of this.fingerMeshes.values()) for (const m of arr) m.visible = true;
    for (const arr of this.thumbMeshes.values()) for (const m of arr) m.visible = true;
  }

  private applyIdle(t: number) {
    const b = Math.sin(t * 2.3);
    this.rig.position.y += b * 0.011;
    const sx = 1 + 0.007 * Math.sin(t * 2.3 + 0.4);
    this.rig.scale.set(sx, 1 - 0.007 * Math.sin(t * 2.3 + 0.4), sx);
    this.head.rotation.z += Math.sin(t * 1.15) * 0.035;
    this.head.rotation.x += Math.sin(t * 2.3 + 0.6) * 0.02;
    this.armR.rotation.z += Math.sin(t * 2.3 + 0.2) * 0.05;
    this.armL.rotation.z -= Math.sin(t * 2.3 + 0.2) * 0.05;
    this.hair.rotation.x += Math.sin(t * 1.55) * 0.055;
    this.hair.rotation.z += Math.sin(t * 1.1 + 0.4) * 0.05;
    this.tail.rotation.y += Math.sin(t * 1.45) * 0.22;
    this.tail.rotation.x += Math.sin(t * 1.45 + 1.0) * 0.06;
  }

  private setHandVisibility(side: string, keep?: (name: string) => boolean, showThumb = true) {
    const fingers = this.fingerMeshes.get(side) ?? [];
    for (const m of fingers) {
      if (keep) m.visible = keep(m.name);
      else m.visible = true;
    }
    if (!showThumb) {
      for (const m of this.thumbMeshes.get(side) ?? []) m.visible = false;
    }
  }

  private applyAction(action: FishMaidAction, p: number) {
    const hit = !this.actionHit && p >= HIT_AT[action];
    if (hit) {
      this.actionHit = true;
      if (action === 'punch') {
        this.spawnFx('burst');
        this.onImpact?.(action);
      } else if (action === 'slap') {
        this.spawnFx('slapArc');
        this.spawnFx('palmPrint');
        this.onImpact?.(action);
      } else if (action === 'scissors') {
        this.spawnFx('slash');
        this.onImpact?.(action);
      } else {
        this.spawnFx('tailArc');
        this.onImpact?.(action);
      }
    }

    if (action === 'punch') {
      const e1 = easeOutCubic(phase(p, 0, 0.34));
      const e2 = easeOutCubic(phase(p, 0.34, 0.56));
      const e3 = easeInOutCubic(phase(p, 0.56, 1));
      let ry = 0.5 * e1;
      let rz = 0.38 * e1;
      let lunge = -0.07 * e1;
      let lean = -0.07 * e1;
      let wrist = -0.35 * e1;
      ry = lerp(ry, -1.32, e2);
      rz = lerp(rz, 0.1, e2);
      lunge = lerp(lunge, 0.5, e2);
      lean = lerp(lean, 0.12, e2);
      wrist = lerp(wrist, 0.2, e2);
      const k = 1 - e3;
      ry *= k; rz *= k; lunge *= k; lean *= k; wrist *= k;
      this.armR.rotation.set(0, ry, rz);
      this.handR.rotation.set(0, 0, wrist);
      this.rig.position.z = lunge;
      this.rig.rotation.x = lean;
      const s = 1 + 0.07 * e2 * k;
      this.rig.scale.set(s, 1 + 0.03 * e2 * k, s);
      this.head.rotation.x = 0.07 * e2 * k;
      this.armL.rotation.z = -0.28 * e2 * k;
      // fist: hide fingers (and thumb) while punching
      this.setHandVisibility('1', undefined, e3 > 0.35);
    } else if (action === 'slap') {
      const e1 = easeOutCubic(phase(p, 0, 0.36));
      const e2 = easeOutCubic(phase(p, 0.36, 0.58));
      const e3 = easeInOutCubic(phase(p, 0.58, 1));
      let ry = 0.62 * e1;
      let rz = 0.55 * e1;
      let bodyY = -0.2 * e1;
      let headY = -0.12 * e1;
      let wrist = -0.5 * e1;
      let lunge = -0.05 * e1;
      ry = lerp(ry, -1.9, e2);
      rz = lerp(rz, 0.18, e2);
      bodyY = lerp(bodyY, 0.24, e2);
      headY = lerp(headY, 0.12, e2);
      wrist = lerp(wrist, 0.75, e2);
      lunge = lerp(lunge, 0.3, e2);
      const k = 1 - e3;
      ry *= k; rz *= k; bodyY *= k; headY *= k; wrist *= k; lunge *= k;
      this.armR.rotation.set(0, ry, rz);
      this.handR.rotation.set(0, 0, wrist);
      this.rig.rotation.y = bodyY;
      this.rig.position.z = lunge;
      this.head.rotation.y = headY;
      this.armL.rotation.z = -0.4 * e2 * k;
      this.armL.rotation.y = -0.3 * e2 * k;
    } else if (action === 'scissors') {
      const e1 = easeOutCubic(phase(p, 0, 0.34));
      const e3 = easeInOutCubic(phase(p, 0.8, 1));
      const k = 1 - e3;
      const raised = 1.12 * e1 * k;
      const forward = -0.78 * e1 * k;
      const snipPhase = phase(p, 0.36, 0.78);
      const snip = p > 0.36 && p < 0.78 ? Math.sin(snipPhase * Math.PI * 4) * 0.26 * Math.sin(snipPhase * Math.PI) : 0;
      this.armR.rotation.set(0, forward, lerp(raised, 1.35, e1 * k) + snip * 0.4);
      this.handR.rotation.set(0, 0, 0.3 * e1 * k + snip);
      this.rig.rotation.y = 0.1 * e1 * k;
      this.rig.position.z = 0.14 * e1 * k + Math.abs(snip) * 0.3;
      this.head.rotation.z = -0.07 * e1 * k;
      this.head.rotation.x = -0.03 * e1 * k;
      this.armL.rotation.z = -0.12 * e1 * k;
      // V gesture: keep only the two outer fingers
      this.setHandVisibility('1', (name) => {
        const idx = name.split('_')[2];
        return idx === '-1.5' || idx === '1.5';
      }, false);
    } else if (action === 'tail') {
      const e1 = easeOutCubic(phase(p, 0, 0.32));
      const e2 = easeOutCubic(phase(p, 0.32, 0.58));
      const e3 = easeInOutCubic(phase(p, 0.58, 1));
      let ty = 0.68 * e1;
      let tx = -0.28 * e1;
      let bodyY = -0.22 * e1;
      let x = 0;
      let tz = 0;
      ty = lerp(ty, -1.65, e2);
      tx = lerp(tx, 0.42, e2);
      bodyY = lerp(bodyY, 0.3, e2);
      x = lerp(x, -0.06, e2);
      tz = lerp(tz, 0.16, e2);
      const k = 1 - e3;
      this.tail.rotation.set(tx * k, ty * k, 0);
      this.tail.position.z = PIVOTS.tail.z + tz * k;
      this.rig.rotation.y = bodyY * k;
      this.rig.position.x = x * k;
      this.rig.position.z = 0.12 * e2 * k;
      this.head.rotation.z = 0.09 * e2 * k;
      this.armL.rotation.z = 0.3 * e2 * k;
      this.armR.rotation.z = 0.2 * e2 * k;
    }
  }

  private lastPoseKey = '';

  /** Debug helper: freeze the character at a given normalized action progress. */
  poseAt(action: FishMaidAction | null, p: number) {
    const key = `${action}:${p}`;
    if (key === this.lastPoseKey) return;
    this.lastPoseKey = key;
    for (const f of this.fx) this.fxGroup.remove(f.mesh);
    this.fx.length = 0;
    this.action = null;
    this.resetPose();
    this.applyIdle(this.time);
    if (action) {
      this.actionHit = false;
      this.applyAction(action, p);
    }
  }

  update(dt: number) {
    this.time += dt;
    this.resetPose();
    this.applyIdle(this.time);
    if (this.action) {
      this.actionT += dt;
      const dur = DURATION[this.action];
      const p = this.actionT / dur;
      if (p >= 1) {
        this.action = null;
      } else {
        this.applyAction(this.action, p);
      }
    }
    this.updateFx(dt);
  }
}
