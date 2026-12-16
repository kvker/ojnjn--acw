import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DURATION, HIT_AT, clamp01, easeInOutCubic, easeOutCubic, lerp, phase, type FishMaidAction } from './motion';

export type { FishMaidAction };

type Axis = [number, number, number];
const X: Axis = [1, 0, 0];
const Y: Axis = [0, 1, 0];
const Z: Axis = [0, 0, 1];

const clamp = clamp01;
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function makeGradientMap(): THREE.DataTexture {
  const data = new Uint8Array([100, 170, 230, 255]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RedFormat);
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

const FINGERS = ['f_index', 'f_middle', 'f_ring', 'f_pinky'];
const THUMB = 'thumb';

/**
 * 成女版鲸尾女仆（DeepSeek 角色 Blender 模型导出的 glb）：
 * 卡通渲染 + 直接在变形骨骼上做程序化关键帧动作。
 */
export class AdultMaid {
  readonly root = new THREE.Group();
  private readonly rig = new THREE.Group();
  private readonly model = new THREE.Group();

  private readonly bones = new Map<string, THREE.Bone>();
  private readonly rest = new Map<THREE.Bone, THREE.Quaternion>();

  private readonly fx: FxItem[] = [];
  private readonly fxGroup = new THREE.Group();
  private textures: Record<string, THREE.Texture> = {};

  private action: FishMaidAction | null = null;
  private actionT = 0;
  private actionHit = false;
  private time = 0;
  private lastPoseKey = '';

  onImpact?: (action: FishMaidAction) => void;

  constructor() {
    this.root.add(this.rig);
    this.rig.add(this.model);
  }

  async load(url: string): Promise<this> {
    const gltf = await new GLTFLoader().loadAsync(url);
    const gradient = makeGradientMap();
    const lineMat = new THREE.MeshBasicMaterial({ color: 0x101830, side: THREE.BackSide });

    gltf.scene.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        const b = o as THREE.Bone;
        this.bones.set(b.name, b);
        this.rest.set(b, b.quaternion.clone());
      }
      if ((o as THREE.Mesh).isMesh) {
        const mesh = o as THREE.Mesh;
        mesh.frustumCulled = false;
        mesh.castShadow = false;
        const src = mesh.material as THREE.MeshStandardMaterial;
        const name = src.name ?? '';
        let mat: THREE.Material;
        if (name.startsWith('line')) {
          mat = lineMat;
        } else if (name === '材质.017') {
          mat = new THREE.MeshBasicMaterial({ color: 0x2a0a0a, side: THREE.BackSide });
        } else if (name === '材质.004') {
          mat = new THREE.MeshBasicMaterial({ color: 0x2a0a0a });
        } else if (['eye', '材质.002', '材质.006', '材质.007', '材质.014', '材质.015', '材质.016', 'hair.003'].includes(name)) {
          if (src.map) {
            // crisp anime face: sample without mip-blending so UV island edges don't bleed dark lines
            const crisp = src.map.clone();
            crisp.generateMipmaps = false;
            crisp.minFilter = THREE.LinearFilter;
            crisp.magFilter = THREE.LinearFilter;
            crisp.needsUpdate = true;
            mat = new THREE.MeshBasicMaterial({ map: crisp });
          } else {
            mat = new THREE.MeshBasicMaterial({ color: src.color ? src.color.clone() : new THREE.Color(0xffffff) });
          }
        } else if (src.map) {
          mat = new THREE.MeshToonMaterial({ map: src.map, gradientMap: gradient });
        } else {
          mat = new THREE.MeshToonMaterial({ color: src.color ? src.color.clone() : new THREE.Color(0xffffff), gradientMap: gradient });
        }
        mesh.material = mat;
        mesh.renderOrder = 1;
      }
    });
    this.model.add(gltf.scene);
    this.buildFx();
    return this;
  }

  play(action: FishMaidAction) {
    this.action = action;
    this.actionT = 0;
    this.actionHit = false;
  }

  get currentAction(): FishMaidAction | null {
    return this.action;
  }

  // ---------- bone helpers ----------
  private resetPose() {
    for (const [bone, q] of this.rest) bone.quaternion.copy(q);
  }

  /** Rotate a bone around a world-space axis, relative to its current world orientation. */
  private rot(name: string, axis: Axis, angle: number) {
    if (Math.abs(angle) < 1e-5) return;
    const bone = this.bones.get(name) ?? this.bones.get(name.replace(/\./g, ''));
    if (!bone) return;
    bone.updateWorldMatrix(true, false);
    bone.parent?.getWorldQuaternion(_pq);
    _axis.set(axis[0], axis[1], axis[2]).applyQuaternion(_pq.invert()).normalize();
    bone.quaternion.premultiply(_q.setFromAxisAngle(_axis, angle));
  }

  private getBone(name: string): THREE.Bone | undefined {
    return this.bones.get(name);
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
      burst: { pos: [-0.28, 1.25, 1.0], from: 0.18, to: 0.5, life: 0.24, rot: 0, rotSpeed: 2.6, drift: [0, 0, 0.2] },
      slapArc: { pos: [0.0, 1.1, 1.0], from: 0.45, to: 0.95, life: 0.26, rot: 0.08, rotSpeed: -1.6, drift: [0, 0, 0.2] },
      palmPrint: { pos: [0.03, 1.08, 1.05], from: 0.14, to: 0.3, life: 0.34, rot: -0.18, rotSpeed: 0, drift: [0, 0, 0.12] },
      slash: { pos: [0.03, 1.25, 1.0], from: 0.3, to: 0.7, life: 0.28, rot: 0, rotSpeed: 0.5, drift: [0, 0, 0.15] },
      tailArc: { pos: [-0.05, 0.75, 0.9], from: 0.5, to: 1.0, life: 0.28, rot: -0.12, rotSpeed: 1.0, drift: [0, 0, 0.15] },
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

  // ---------- fingers ----------
  /** Curl a finger chain. sign: +1 curls inward (towards palm). */
  private curlFinger(finger: string, side: '.L' | '.R', amount: number, tipOnly = false) {
    const segs = tipOnly ? ['02', '03'] : ['01', '02', '03'];
    const sgn = side === '.L' ? 1 : -1;
    for (const seg of segs) {
      const name = finger === THUMB ? `DEF-thumb.${seg}${side}` : `DEF-${finger}.${seg}${side}`;
      // curl around the world Z-ish axis oriented by hand orientation approximated by Y axis rotation
      this.rot(name, [0, 0, 1], sgn * amount * (seg === '01' ? 0.8 : seg === '02' ? 1.0 : 0.6));
    }
  }

  private relaxFingers() {
    // no-op: rest pose is open
  }

  // ---------- idle & actions ----------
  private applyIdle(t: number) {
    const b = Math.sin(t * 2.0);
    this.rig.position.y = b * 0.008;
    this.rot('DEF-spine.002', X, Math.sin(t * 2.0 + 0.4) * 0.015);
    this.rot('DEF-spine.004', Z, Math.sin(t * 1.0) * 0.02);
    this.rot('DEF-spine.006', Z, Math.sin(t * 1.0 + 0.3) * 0.035);
    this.rot('DEF-spine.006', X, Math.sin(t * 2.0) * 0.02);
    this.rot('DEF-upper_arm.L', Z, Math.sin(t * 2.0) * 0.03);
    this.rot('DEF-upper_arm.R', Z, -Math.sin(t * 2.0) * 0.03);
    // tail sway
    this.rot('tail.01', Y, Math.sin(t * 1.3) * 0.14);
    this.rot('tail.02', Y, Math.sin(t * 1.3 + 0.5) * 0.12);
    this.rot('tail.03', Y, Math.sin(t * 1.3 + 1.0) * 0.12);
    this.rot('tail_fin.01.L', X, Math.sin(t * 1.6) * 0.08);
    this.rot('tail_fin.01.R', X, Math.sin(t * 1.6) * 0.08);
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
      // wind-up: pull right arm back & twist; strike: thrust forward toward camera
      this.rot('DEF-upper_arm.R', X, lerp(0.35 * e1, -1.38, e2) * k);
      this.rot('DEF-upper_arm.R', Y, lerp(-0.5 * e1, 0.42, e2) * k);
      this.rot('DEF-upper_arm.R', Z, lerp(-0.2 * e1, 0.0, e2) * k);
      this.rot('DEF-forearm.R', X, lerp(-0.7 * e1, -0.2, e2) * k);
      this.rot('DEF-hand.R', X, lerp(0.2 * e1, -0.3, e2) * k);
      this.rot('DEF-upper_arm.L', X, -0.45 * e2 * k);
      this.rot('DEF-upper_arm.L', Z, 0.35 * e2 * k);
      this.rot('DEF-spine.003', Y, lerp(0.2 * e1, -0.16, e2) * k);
      this.rot('DEF-spine.003', X, lerp(-0.04 * e1, -0.12, e2) * k);
      this.rot('DEF-spine.006', X, 0.08 * e2 * k);
      const s = 1 + 0.05 * e2 * k;
      this.rig.scale.set(s, s, s);
      this.rig.position.z = 0.38 * e2 * k - 0.06 * e1 * k;
      const fist = smooth(0.06, 0.34, p) * (1 - smooth(0.82, 1, p));
      for (const f of [...FINGERS, THUMB]) this.curlFinger(f, '.R', fist * (f === THUMB ? 0.55 : 1.0));
    } else if (action === 'slap') {
      const e1 = easeOutCubic(phase(p, 0, 0.36));
      const e2 = easeOutCubic(phase(p, 0.36, 0.58));
      const e3 = easeInOutCubic(phase(p, 0.58, 1));
      const k = 1 - e3;
      // wind-up: arm raised out to her right side; strike: horizontal sweep across the front
      this.rot('DEF-upper_arm.R', Z, lerp(-0.95 * e1, -1.0, e2) * k);
      this.rot('DEF-upper_arm.R', Y, lerp(-0.45 * e1, 1.9, e2) * k);
      this.rot('DEF-forearm.R', X, lerp(-0.35 * e1, -0.05, e2) * k);
      this.rot('DEF-forearm.R', Y, 0.25 * e2 * k);
      this.rot('DEF-hand.R', Z, lerp(0.2 * e1, -0.45, e2) * k);
      this.rot('DEF-spine.003', Y, lerp(0.18 * e1, -0.3, e2) * k);
      this.rot('DEF-spine.006', Z, lerp(0.05 * e1, -0.08, e2) * k);
      this.rot('DEF-upper_arm.L', Z, 0.18 * e2 * k);
      const s = 1 + 0.03 * e2 * k;
      this.rig.scale.set(s, s, s);
      this.rig.position.z = 0.2 * e2 * k;
    } else if (action === 'scissors') {
      const e1 = easeOutCubic(phase(p, 0, 0.34));
      const e3 = easeInOutCubic(phase(p, 0.8, 1));
      const k = 1 - e3;
      const snipPhase = phase(p, 0.36, 0.78);
      const snip = p > 0.36 && p < 0.78 ? Math.sin(snipPhase * Math.PI * 4) * 0.22 * Math.sin(snipPhase * Math.PI) : 0;
      this.rot('DEF-upper_arm.R', X, -1.3 * e1 * k);
      this.rot('DEF-upper_arm.R', Y, 0.35 * e1 * k);
      this.rot('DEF-forearm.R', X, -1.2 * e1 * k);
      this.rot('DEF-forearm.R', Y, snip * k);
      this.rot('DEF-spine.006', Z, 0.07 * e1 * k);
      this.rot('DEF-spine.006', X, 0.04 * e1 * k);
      this.rot('DEF-spine.003', Y, -0.1 * e1 * k);
      const s = 1 + 0.03 * e1 * k;
      this.rig.scale.set(s, s, s);
      const v = smooth(0.06, 0.34, p) * (1 - smooth(0.82, 1, p));
      for (const f of ['f_ring', 'f_pinky', THUMB]) this.curlFinger(f, '.R', v * (f === THUMB ? 0.6 : 1.0));
    } else if (action === 'tail') {
      const e1 = easeOutCubic(phase(p, 0, 0.32));
      const e2 = easeOutCubic(phase(p, 0.32, 0.58));
      const e3 = easeInOutCubic(phase(p, 0.58, 1));
      const k = 1 - e3;
      // wind-up: lift tail up beside her; strike: sweep across the front to the other side
      this.rot('tail.01', Z, lerp(0.9 * e1, 1.45, e2) * k);
      this.rot('tail.01', Y, lerp(-0.7 * e1, -2.5, e2) * k);
      this.rot('tail.01', X, 0.1 * e1 * k);
      this.rot('tail.02', Y, lerp(-0.1 * e1, -0.4, e2) * k);
      this.rot('tail.03', Y, -0.15 * e2 * k);
      this.rot('DEF-spine.003', Y, lerp(0.16 * e1, -0.3, e2) * k);
      this.rot('DEF-spine.003', Z, lerp(-0.03 * e1, 0.06, e2) * k);
      this.rot('DEF-spine.006', Z, -0.05 * e2 * k);
      this.rot('DEF-upper_arm.L', Z, 0.35 * e2 * k);
      this.rot('DEF-upper_arm.R', Z, -0.12 * e2 * k);
      const s = 1 + 0.03 * e2 * k;
      this.rig.scale.set(s, s, s);
      this.rig.position.z = 0.12 * e2 * k;
    }
  }

  private applyPose() {
    this.rig.updateMatrixWorld(true);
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
    this.rig.position.set(0, 0, 0);
    this.rig.scale.set(1, 1, 1);
    this.resetPose();
    this.applyIdle(this.time);
    if (action) this.applyAction(action, p);
    this.applyPose();
  }

  update(dt: number) {
    this.time += dt;
    this.rig.position.set(0, 0, 0);
    this.rig.scale.set(1, 1, 1);
    this.resetPose();
    this.applyIdle(this.time);
    if (this.action) {
      this.actionT += dt;
      const p = this.actionT / DURATION[this.action];
      if (p >= 1) this.action = null;
      else this.applyAction(this.action, p);
    }
    this.applyPose();
    this.updateFx(dt);
  }
}

const _pq = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _q = new THREE.Quaternion();
