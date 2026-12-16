import * as THREE from 'three';
import { DURATION, HIT_AT, clamp01, easeInOutCubic, easeOutCubic, lerp, phase, type FishMaidAction } from './motion';

export type { FishMaidAction };

/** Sprite pixel dimensions (front view crop of the original illustration). */
const SPR_W = 545;
const SPR_H = 622;
/** World units per sprite pixel. */
const PX = 1 / 500;
/** Sprite-space point that maps to world origin (x) and ground (y). */
const ORIGIN_X = 272.5;
const GROUND_Y = 600;

const clamp = clamp01;
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const ellipseW = (px: number, py: number, cx: number, cy: number, rx: number, ry: number) => {
  const d = Math.hypot((px - cx) / rx, (py - cy) / ry);
  return 1 - smooth(0.72, 1.08, d);
};

/** Control bones: rotation pivot in sprite pixels. */
const PIVOT = {
  head: [245, 332],
  hairL: [135, 310],
  hairR: [382, 310],
  armL: [148, 388],
  armR: [362, 382],
  tailA: [402, 560],
  tailB: [478, 520],
} as const;

type BoneName = keyof typeof PIVOT;
const BONES: BoneName[] = ['head', 'hairL', 'hairR', 'armL', 'armR', 'tailA', 'tailB'];

type Transform = { angle: number; dx: number; dy: number; sx: number; sy: number };

const identity = (): Transform => ({ angle: 0, dx: 0, dy: 0, sx: 1, sy: 1 });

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

/**
 * 2.5D "Live2D-lite" character: the original illustration is rendered as a dense
 * textured mesh and deformed by weighted 2D bones (head, hair, arms, tail).
 */
export class Live2DMaid {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();

  private geometry = new THREE.BufferGeometry();
  private material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
  private mesh!: THREE.Mesh;

  private basePx = new Float32Array(0);
  private basePy = new Float32Array(0);
  private weights: Record<BoneName, Float32Array> = {} as Record<BoneName, Float32Array>;
  private boost: Record<BoneName, number> = {
    head: 1.0, hairL: 1.0, hairR: 1.0, armL: 1.0, armR: 1.0, tailA: 1.0, tailB: 1.0,
  };
  private vertexCount = 0;

  private bones: Record<BoneName, Transform> = {} as Record<BoneName, Transform>;
  private rootT: Transform = identity();

  private fx: FxItem[] = [];
  private fxGroup = new THREE.Group();
  private textures: Record<string, THREE.Texture> = {};

  private action: FishMaidAction | null = null;
  private actionT = 0;
  private actionHit = false;
  private time = 0;
  private lastPoseKey = '';

  private pointerX = 0;
  private pointerY = 0;
  private tiltX = 0;
  private tiltY = 0;

  onImpact?: (action: FishMaidAction) => void;

  constructor() {
    this.root.add(this.body);
    this.root.add(this.fxGroup);
    for (const b of BONES) this.bones[b] = identity();
  }

  async load(url: string): Promise<this> {
    const tex = await new THREE.TextureLoader().loadAsync(url);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    this.material.map = tex;
    this.material.needsUpdate = true;

    const cols = 56;
    const rows = 64;
    const nx = cols + 1;
    const ny = rows + 1;
    const count = nx * ny;
    this.vertexCount = count;
    this.basePx = new Float32Array(count);
    this.basePy = new Float32Array(count);
    for (const b of BONES) this.weights[b] = new Float32Array(count);

    const positions = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    const indices: number[] = [];

    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const idx = j * nx + i;
        const u = i / cols;
        const v = j / rows;
        const px = u * SPR_W;
        const py = (1 - v) * SPR_H;
        this.basePx[idx] = px;
        this.basePy[idx] = py;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = v;

        // --- bone weights, derived from sprite-space regions ---
        const wHead = (1 - smooth(318, 350, py)) * ellipseW(px, py, 245, 205, 238, 160);
        const wHairL = ellipseW(px, py, 92, 420, 84, 136) * smooth(250, 300, py);
        const wHairR = ellipseW(px, py, 424, 408, 80, 128) * smooth(250, 300, py) * 0.9;
        const wArmL = ellipseW(px, py, 92, 415, 54, 37);
        const wArmR = ellipseW(px, py, 410, 408, 52, 37);
        const wTailA = Math.max(
          ellipseW(px, py, 438, 552, 88, 46),
          ellipseW(px, py, 492, 495, 56, 96),
          ellipseW(px, py, 486, 432, 72, 62),
        );
        const tipK = smooth(440, 520, px) * smooth(560, 480, py);
        const wTailB = wTailA * tipK;
        const wTailA0 = wTailA * (1 - tipK);

        this.weights.head[idx] = wHead;
        this.weights.hairL[idx] = wHairL;
        this.weights.hairR[idx] = wHairR;
        this.weights.armL[idx] = wArmL * 1.15;
        this.weights.armR[idx] = wArmR * 1.15;
        this.weights.tailA[idx] = wTailA0 * 1.2;
        this.weights.tailB[idx] = wTailB * 1.2;

        positions[idx * 3] = (px - ORIGIN_X) * PX;
        positions[idx * 3 + 1] = (GROUND_Y - py) * PX;
        positions[idx * 3 + 2] = 0;
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = j * nx + i;
        const b = a + 1;
        const c = a + nx;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geometry.setIndex(indices);

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.body.add(this.mesh);

    this.buildFx();
    return this;
  }

  /** Pointer parallax target in [-1, 1]. */
  setPointer(nx: number, ny: number) {
    this.pointerX = nx;
    this.pointerY = ny;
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
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.renderOrder = 20;
    const cfg: Record<string, { pos: [number, number, number]; from: number; to: number; life: number; rot: number; rotSpeed: number; drift: [number, number, number] }> = {
      burst: { pos: [0.27, 0.4, 0.3], from: 0.16, to: 0.44, life: 0.24, rot: 0, rotSpeed: 2.6, drift: [0, 0, 0.2] },
      slapArc: { pos: [0.02, 0.46, 0.3], from: 0.36, to: 0.72, life: 0.26, rot: 0.08, rotSpeed: -1.6, drift: [0, 0, 0.2] },
      palmPrint: { pos: [0.03, 0.44, 0.32], from: 0.11, to: 0.24, life: 0.34, rot: -0.18, rotSpeed: 0, drift: [0, 0, 0.12] },
      slash: { pos: [0.02, 0.52, 0.3], from: 0.26, to: 0.58, life: 0.28, rot: 0, rotSpeed: 0.5, drift: [0, 0, 0.15] },
      tailArc: { pos: [-0.04, 0.3, 0.3], from: 0.36, to: 0.74, life: 0.28, rot: -0.12, rotSpeed: 1.0, drift: [0, 0, 0.15] },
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
  private resetBones() {
    for (const b of BONES) this.bones[b] = identity();
    this.rootT = identity();
  }

  private applyIdle(t: number) {
    const b = Math.sin(t * 2.3);
    this.rootT.sy = 1 + 0.007 * b;
    this.rootT.sx = 1 - 0.004 * b;
    this.rootT.dy = 2.2 * b;
    this.bones.head.angle = Math.sin(t * 1.1) * 0.035;
    this.bones.hairL.angle = Math.sin(t * 1.5) * 0.05 + Math.sin(t * 2.1 + 0.6) * 0.015;
    this.bones.hairR.angle = Math.sin(t * 1.5 + 0.5) * 0.05;
    this.bones.armL.angle = Math.sin(t * 2.3 + 0.4) * 0.035;
    this.bones.armR.angle = -Math.sin(t * 2.3 + 0.4) * 0.035;
    this.bones.tailA.angle = Math.sin(t * 1.4) * 0.085;
    this.bones.tailB.angle = Math.sin(t * 1.4 + 0.5) * 0.11;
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
      const k = 1 - e3;
      // right arm cocks back, then thrusts forward-up
      let ar = -0.55 * e1;
      ar = lerp(ar, 1.0, e2);
      ar *= k;
      this.bones.armR.angle += ar;
      this.bones.armL.angle += -0.25 * e2 * k;
      this.bones.head.angle += -0.05 * e1 * k + 0.07 * e2 * k;
      this.rootT.angle = (-0.035 * e1 + 0.08 * e2) * k;
      const s = 1 + 0.13 * e2 * k;
      this.rootT.sx *= s;
      this.rootT.sy *= s;
      this.rootT.dx += (-8 * e1 + 16 * e2) * k;
      this.rootT.dy += (5 * e1 - 14 * e2) * k;
      this.bones.tailA.angle += 0.12 * e2 * k;
    } else if (action === 'slap') {
      const e1 = easeOutCubic(phase(p, 0, 0.36));
      const e2 = easeOutCubic(phase(p, 0.36, 0.58));
      const e3 = easeInOutCubic(phase(p, 0.58, 1));
      const k = 1 - e3;
      let ar = 0.55 * e1;
      ar = lerp(ar, -1.25, e2);
      ar *= k;
      this.bones.armR.angle += ar;
      this.bones.armL.angle += 0.3 * e2 * k;
      this.rootT.angle = (0.05 * e1 - 0.07 * e2) * k;
      const s = 1 + 0.07 * e2 * k;
      this.rootT.sx *= s;
      this.rootT.sy *= s;
      this.rootT.dx += (10 * e1 - 12 * e2) * k;
      this.rootT.dy += (3 * e1 - 8 * e2) * k;
      this.bones.head.angle += (0.06 * e1 - 0.05 * e2) * k;
      this.bones.hairR.angle += -0.16 * e2 * k;
      this.bones.hairL.angle += 0.12 * e2 * k;
    } else if (action === 'scissors') {
      const e1 = easeOutCubic(phase(p, 0, 0.34));
      const e3 = easeInOutCubic(phase(p, 0.8, 1));
      const k = 1 - e3;
      const snipPhase = phase(p, 0.36, 0.78);
      const snip = p > 0.36 && p < 0.78 ? Math.sin(snipPhase * Math.PI * 4) * 0.16 * Math.sin(snipPhase * Math.PI) : 0;
      this.bones.armR.angle += (-0.95 * e1 + snip) * k;
      this.bones.armL.angle += 0.08 * e1 * k;
      this.bones.head.angle += 0.055 * e1 * k;
      this.rootT.angle = 0.035 * e1 * k;
      const s = 1 + 0.05 * e1 * k + Math.abs(snip) * 0.25;
      this.rootT.sx *= s;
      this.rootT.sy *= s;
      this.rootT.dy += (Math.abs(snip) * 10 - 5 * e1) * k;
      this.bones.hairR.angle += 0.05 * e1 * k;
    } else if (action === 'tail') {
      const e1 = easeOutCubic(phase(p, 0, 0.32));
      const e2 = easeOutCubic(phase(p, 0.32, 0.58));
      const e3 = easeInOutCubic(phase(p, 0.58, 1));
      const k = 1 - e3;
      let ta = 0.32 * e1;
      ta = lerp(ta, -1.25, e2);
      this.bones.tailA.angle += ta * k;
      let tb = -0.15 * e1;
      tb = lerp(tb, -0.55, e2);
      this.bones.tailB.angle += tb * k;
      this.rootT.angle = (0.05 * e1 - 0.085 * e2) * k;
      const s = 1 + 0.06 * e2 * k;
      this.rootT.sx *= s;
      this.rootT.sy *= s;
      this.rootT.dx += (8 * e1 - 16 * e2) * k;
      this.rootT.dy += (-3 * e1 + 10 * e2) * k;
      this.bones.head.angle += (-0.04 * e1 + 0.07 * e2) * k;
      this.bones.hairL.angle += (-0.1 * e2 + 0.05 * e1) * k;
      this.bones.hairR.angle += (-0.16 * e2) * k;
    }
  }

  /** Debug helper: freeze the character at a given normalized action progress. */
  poseAt(action: FishMaidAction | null, p: number) {
    const key = `${action}:${p}`;
    if (key === this.lastPoseKey) return;
    this.lastPoseKey = key;
    for (const f of this.fx) this.fxGroup.remove(f.mesh);
    this.fx.length = 0;
    this.action = null;
    this.actionHit = false;
    this.resetBones();
    this.applyIdle(this.time);
    if (action) this.applyAction(action, p);
    this.deform();
  }

  update(dt: number) {
    this.time += dt;
    this.resetBones();
    this.applyIdle(this.time);
    if (this.action) {
      this.actionT += dt;
      const p = this.actionT / DURATION[this.action];
      if (p >= 1) this.action = null;
      else this.applyAction(this.action, p);
    }
    this.tiltX = lerp(this.tiltX, this.pointerX, 1 - Math.pow(0.002, dt));
    this.tiltY = lerp(this.tiltY, this.pointerY, 1 - Math.pow(0.002, dt));
    this.body.rotation.y = this.tiltX * 0.16;
    this.body.rotation.x = -this.tiltY * 0.1;
    this.deform();
    this.updateFx(dt);
  }

  private deform() {
    const pos = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const n = this.vertexCount;

    // Precompute per-bone 2D affine params in pixel space
    const params: Record<string, { c: number; s: number; px: number; py: number; dx: number; dy: number; sx: number; sy: number }> = {};
    for (const b of BONES) {
      const t = this.bones[b];
      const [px, py] = PIVOT[b];
      params[b] = { c: Math.cos(t.angle), s: Math.sin(t.angle), px, py, dx: t.dx, dy: t.dy, sx: t.sx, sy: t.sy };
    }
    const rt = this.rootT;
    const rc = Math.cos(rt.angle);
    const rs = Math.sin(rt.angle);
    const rpx = 245;
    const rpy = 340;

    const ws: Record<string, Float32Array> = this.weights;
    for (let i = 0; i < n; i++) {
      const x = this.basePx[i];
      const y = this.basePy[i];
      let accX = 0;
      let accY = 0;
      let sumW = 0;
      let maxW = 0;
      for (let bi = 0; bi < BONES.length; bi++) {
        const bn = BONES[bi];
        let w = ws[bn][i];
        if (w <= 0.0005) continue;
        if (w > maxW) maxW = w;
        const q = params[bn];
        const dx = (x - q.px) * q.sx;
        const dy = (y - q.py) * q.sy;
        const tx = q.px + dx * q.c - dy * q.s + q.dx;
        const ty = q.py + dx * q.s + dy * q.c + q.dy;
        accX += tx * w;
        accY += ty * w;
        sumW += w;
      }
      const baseW = 1 - Math.min(1, maxW);
      let px = (x * baseW + accX) / (baseW + sumW);
      let py = (y * baseW + accY) / (baseW + sumW);

      // root transform (breathing / lunge / lean) around body centre
      const rx = (px - rpx) * rt.sx;
      const ry = (py - rpy) * rt.sy;
      px = rpx + rx * rc - ry * rs + rt.dx;
      py = rpy + rx * rs + ry * rc + rt.dy;

      arr[i * 3] = (px - ORIGIN_X) * PX;
      arr[i * 3 + 1] = (GROUND_Y - py) * PX;
      arr[i * 3 + 2] = 0;
    }
    pos.needsUpdate = true;
  }
}
