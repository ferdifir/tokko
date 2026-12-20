import * as THREE from 'three';
import type { CameraFrame, CameraShotId, QualityTier, StoreConfig } from '../config/types';
import { clamp, V } from './kit';

export interface ShotDef {
  id: CameraShotId;
  name: string;
  label: string;
  num: string;
  pos: [number, number, number];
  look: [number, number, number];
  fov: number;
  duration: number;
}

const SHOT_META: Record<CameraShotId, { name: string; label: string; num: string }> = {
  wide: { name: 'WIDE', label: 'Wide', num: '01' },
  cctv: { name: 'CCTV', label: 'CCTV', num: '02' },
  cashier: { name: 'KASIR', label: 'Kasir', num: '03' },
  shelf: { name: 'ETALASE', label: 'Rak', num: '04' },
  door: { name: 'PINTU', label: 'Pintu', num: '05' },
  storage: { name: 'GUDANG', label: 'Gudang', num: '06' },
  product: { name: 'PRODUK', label: 'Produk', num: '07' },
  dialogue: { name: 'DIALOG', label: 'Dialog', num: '08' },
};

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly shots: Record<CameraShotId, ShotDef>;
  activeShot: CameraShotId = 'wide';
  auto = true;
  shotStarted = 0;
  nextShot = 12;
  shotLockUntil = 0;
  private basePos: THREE.Vector3;
  private baseLook: THREE.Vector3;
  private lookAt: THREE.Vector3;
  private directed: { frame: CameraFrame; track: () => THREE.Vector3 | null; startedAt: number; durationMs: number } | null = null;
  private aspect = 9 / 16;
  private getStaffXZ: () => [number, number];

  constructor(camera: THREE.PerspectiveCamera, store: StoreConfig, getStaffXZ: () => [number, number], private readonly fitPosition: (pos: THREE.Vector3, target: THREE.Vector3) => void) {
    this.camera = camera;
    this.getStaffXZ = getStaffXZ;
    this.shots = {} as Record<CameraShotId, ShotDef>;
    for (const c of store.cameras) {
      const meta = SHOT_META[c.id];
      this.shots[c.id] = {
        id: c.id,
        name: meta.name,
        label: meta.label,
        num: meta.num,
        pos: c.position,
        look: c.lookAt,
        fov: c.fovPortrait,
        duration: c.defaultHoldMs / 1000,
      };
    }
    this.basePos = V(...this.shots.wide.pos);
    this.baseLook = V(...this.shots.wide.look);
    this.lookAt = this.baseLook.clone();
  }

  get shotIds(): CameraShotId[] {
    return Object.keys(this.shots) as CameraShotId[];
  }

  resize(width: number, height: number, renderer: THREE.WebGLRenderer, quality: QualityTier, dprCfg: Record<QualityTier, number>): void {
    if (width < 1 || height < 1) return;
    renderer.shadowMap.enabled = quality !== 'low';
    renderer.setPixelRatio(quality === 'low' ? dprCfg.low : Math.min(window.devicePixelRatio || 1, dprCfg[quality]));
    renderer.setSize(width, height, false);
    this.aspect = width / height;
    this.camera.aspect = this.aspect;
    this.fitFov();
  }

  fitFov(): void {
    const fov = this.directed?.frame.fov ?? this.shots[this.activeShot].fov;
    const a = this.aspect;
    this.camera.aspect = a;
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) * Math.max(1, 0.5625 / a)));
    this.camera.updateProjectionMatrix();
  }

  setShot(id: CameraShotId, simTime: number, manual = false): void {
    const shot = this.shots[id];
    if (!shot) return;
    if (manual) {
      this.auto = false;
      this.shotLockUntil = Infinity;
    }
    this.directed = null;
    this.activeShot = id;
    this.shotStarted = simTime;
    this.basePos = V(...shot.pos);
    this.baseLook = V(...shot.look);
    this.fitFov();
    this.updateCamera(simTime, true);
    this.nextShot = simTime + shot.duration;
  }

  focusViewer(head: THREE.Vector3, simTime: number): void {
    this.directed = null;
    const side = head.x >= 0 ? -1 : 1;
    this.activeShot = 'dialogue';
    this.shotStarted = simTime;
    this.nextShot = simTime + this.shots.dialogue.duration;
    this.baseLook.copy(head).add(V(0, -0.08, 0));
    this.basePos.copy(head).add(V(side * 0.65, 0.34, head.z > 4.5 ? -1.85 : 1.85));
    this.fitFov();
    this.updateCamera(simTime, true);
  }

  get isFraming(): boolean {
    return this.directed !== null;
  }

  frameActor(frame: CameraFrame, track: () => THREE.Vector3 | null, simTime: number, durationMs: number): void {
    this.directed = { frame, track, startedAt: performance.now(), durationMs };
    this.activeShot = 'dialogue';
    this.shotStarted = simTime;
    this.fitFov();
    this.updateCamera(simTime, true);
  }

  updateCamera(simTime: number, immediate = false): void {
    if (this.directed) {
      const { frame, track, startedAt, durationMs } = this.directed;
      const target = track();
      if (!target) {
        this.setShot('wide', simTime);
        return;
      }
      const elapsed = clamp((performance.now() - startedAt) / durationMs, 0, 1);
      const progress = THREE.MathUtils.smoothstep(elapsed, 0, 1);
      const angle = THREE.MathUtils.degToRad(frame.azimuth + frame.sweep * progress);
      const elevation = THREE.MathUtils.degToRad(frame.elevation);
      const horizontal = frame.distance * Math.cos(elevation);
      const pos = target.clone().add(V(Math.sin(angle) * horizontal, Math.sin(elevation) * frame.distance, Math.cos(angle) * horizontal));
      this.fitPosition(pos, target);
      this.camera.position.copy(pos);
      this.lookAt.copy(target);
      this.camera.lookAt(this.lookAt);
      return;
    }
    const sh = this.shots[this.activeShot];
    const t = Math.min(1, (simTime - this.shotStarted) / Math.max(1, sh.duration));
    const pos = this.basePos.clone();
    const look = this.baseLook.clone();
    if (this.activeShot === 'shelf') {
      const [sx, sz] = this.getStaffXZ();
      if (sx < -1.9) {
        const zz = clamp(sz, -3.5, 0.9);
        pos.set(-1.69, 2.48, zz + 1.50);
        look.set(-2.71, 1.30, zz - 0.15);
      }
    }
    if (this.activeShot !== 'cctv' && this.activeShot !== 'wide') {
      const toward = this.baseLook.clone().sub(this.basePos);
      pos.addScaledVector(toward, Math.sin((t * Math.PI) / 2) * 0.025);
      look.x += Math.sin(t * Math.PI) * 0.04;
    } else if (this.activeShot === 'wide') {
      pos.x += Math.sin(t * Math.PI) * 0.12;
    }
    if (immediate) {
      this.camera.position.copy(pos);
      this.lookAt.copy(look);
    } else {
      this.camera.position.lerp(pos, 0.16);
      this.lookAt.lerp(look, 0.16);
    }
    this.camera.lookAt(this.lookAt);
  }
}
