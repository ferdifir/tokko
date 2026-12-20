import * as THREE from 'three';
import type { AnimationClip, CameraShotId, CharacterDef, CharactersConfig, StoreConfig } from '../config/types';
import { createCharacterRig, dampAngle, mergeRigidMeshes, updateCharacterRig, type CharacterRig, type CharacterStyle } from '../rendering/characters';
import type { SceneKit } from '../rendering/kit';
import { NavGraph } from './nav';
import { spotFacing } from './population';

const STYLE_BY_APPEARANCE: Record<string, CharacterStyle> = {
  'nara-red-hijab': { staff: true, skin: 1, hair: 1, shirt: '#a82931', pants: '#483532', hijab: '#922831', face: 0, scale: 0.99 },
  'dimas-red-uniform': { staff: true, skin: 0, hair: 0, shirt: '#b13235', pants: '#4a3731', face: -Math.PI / 2, box: 0 },
  'visitor-blue-glasses': { skin: 2, hair: 1, shirt: '#3b7291', pants: '#b9a181', backpack: '#463d35', glasses: true, face: -Math.PI / 2, box: 4 },
  'visitor-green-hijab': { skin: 1, hair: 0, hijab: '#c2a07c', shirt: '#527e54', scale: 0.97, pants: '#ede0c9', face: Math.PI / 2, box: 7 },
  'visitor-lilac': { skin: 3, hair: 2, longHair: true, shirt: '#aa729d', scale: 0.96, pants: '#daceb4', face: Math.PI, box: 1 },
  'visitor-tan-backpack': { skin: 0, hair: 2, shirt: '#a27953', pants: '#6c6c5b', backpack: '#58463b', face: Math.PI },
  'visitor-gold': { skin: 3, hair: 0, shirt: '#b58a45', pants: '#5c5145', face: Math.PI, box: 3 },
  'visitor-grey': { skin: 2, hair: 1, shirt: '#77736d', pants: '#4c4740', face: Math.PI, box: 5 },
  'manager-brown': { skin: 2, hair: 0, shirt: '#7a5a3c', pants: '#4d4138', face: Math.PI, box: 2 },
  'courier-green': { skin: 2, hair: 0, shirt: '#437b68', pants: '#56504c', face: Math.PI, box: 2 },
};

const HOME_BY_ID: Record<string, [number, number]> = {
  kasir: [2.7, 2.34],
  pramuniaga: [-2.48, -2.35],
  'npc-1': [-2.48, 0.05],
  'npc-2': [2.49, -1.7],
  'npc-3': [0, 0.1],
  'npc-4': [1.08, 4.15],
  kurir: [-1.30, 5.25],
  bos: [-1.25, 6.2],
};

const ITINERARIES: Record<string, Array<[string, string, number]>> = {
  pramuniaga: [
    ['left_rear', 'stock', -Math.PI / 2],
    ['mini_display', 'stock', -Math.PI / 2],
    ['bakpia_display', 'browse', Math.PI],
    ['left_front', 'browse', -Math.PI / 2],
  ],
  'npc-1': [
    ['mini_display', 'browse', -Math.PI / 2],
    ['left_front', 'browse', -Math.PI / 2],
    ['bakpia_display', 'browse', Math.PI],
  ],
  'npc-2': [
    ['regular_display', 'browse', Math.PI / 2],
    ['right_rear', 'browse', Math.PI / 2],
    ['right_front', 'browse', Math.PI / 2],
  ],
  'npc-3': [
    ['center_front', 'browse', -Math.PI / 2],
    ['center_back', 'browse', Math.PI / 2],
    ['junction', 'think', 0],
  ],
  'npc-4': [
    ['counter_customer', 'think', Math.PI],
    ['entry_aisle', 'think', 0],
    ['left_front', 'browse', -Math.PI / 2],
  ],
};

const ITINERARY_IDS = ['pramuniaga'];

export class ActorController {
  readonly rigs = new Map<string, CharacterRig>();
  readonly nav: NavGraph;
  private readonly itineraryIndex: Record<string, number> = {};
  private readonly arrivalWaiters = new Map<string, Array<() => void>>();
  private readonly staffIds = new Set(['kasir', 'pramuniaga']);

  constructor(
    private readonly kit: SceneKit,
    store: StoreConfig,
    characters: CharactersConfig,
    simTime: number,
  ) {
    this.nav = new NavGraph(store);
    for (const def of characters.characters) {
      this.createActor(def, simTime);
    }
    const visitorVariants = characters.poolPolicy.appearanceVariants.filter((v) => v.startsWith('visitor-'));
    characters.visitorPool.slots.forEach((slot, i) => {
      const appearanceId = visitorVariants[i % Math.max(1, visitorVariants.length)] ?? 'visitor-grey';
      const def: CharacterDef = {
        id: slot,
        name: `Pengunjung ${i + 1}`,
        role: characters.visitorPool.role,
        personality: 'Representasi ilustratif penonton pasif; bukan identitas nyata.',
        home: 'entrance',
        pitch: 1,
        rate: 1,
        voiceLocale: 'id-ID',
        appearanceId,
      };
      this.createActor(def, simTime);
    });
    mergeRigidMeshes(kit.scene, new Set(Array.from(this.rigs.values()).map((r) => r.mouth)));
    kit.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && (mesh.material as THREE.MeshStandardMaterial)?.isMeshStandardMaterial && !(mesh.material as THREE.Material).transparent) {
        mesh.receiveShadow = true;
        mesh.castShadow = mesh.material !== kit.floorMat && mesh.material !== kit.ledMat && mesh.material !== kit.materials.cream;
      }
    });
    for (const id of ITINERARY_IDS) this.itineraryIndex[id] = 0;
    const staf = this.rigs.get('pramuniaga');
    const budi = this.rigs.get('npc-1');
    const ani = this.rigs.get('npc-2');
    const rina = this.rigs.get('npc-3');
    const tamu = this.rigs.get('npc-4');
    if (staf) this.pose('pramuniaga', 'stock', 5, -Math.PI / 2, simTime);
    if (budi) this.pose('npc-1', 'browse', 5, -Math.PI / 2, simTime);
    if (ani) this.pose('npc-2', 'browse', 5, Math.PI / 2, simTime);
    if (rina) this.pose('npc-3', 'think', 4, Math.PI / 2, simTime);
    if (tamu) this.pose('npc-4', 'think', 5, Math.PI, simTime);
    for (const rig of this.rigs.values()) rig.next = simTime + 5 + Math.random() * 3;
  }

  private createActor(def: CharacterDef, simTime: number): void {
    const style = STYLE_BY_APPEARANCE[def.appearanceId] ?? STYLE_BY_APPEARANCE['visitor-grey']!;
    const home = HOME_BY_ID[def.id] ?? [-1.25, 5.57];
    const rig = createCharacterRig(this.kit, def.name, style, home);
    rig.poseUntil = simTime;
    rig.next = simTime;
    this.rigs.set(def.id, rig);
    const initiallyActive = new Set(['kasir', 'pramuniaga', 'npc-1', 'npc-2', 'npc-3', 'npc-4']);
    if (!initiallyActive.has(def.id)) {
      rig.g.visible = false;
      rig.active = false;
    }
  }

  get(actorId: string): CharacterRig | undefined {
    return this.rigs.get(actorId);
  }

  setActive(actorId: string, active: boolean): void {
    const rig = this.rigs.get(actorId);
    if (!rig) return;
    rig.active = active;
    rig.g.visible = active;
  }

  private isStaff(actorId: string): boolean {
    return this.staffIds.has(actorId);
  }

  private resolveArrival(actorId: string): void {
    const waiters = this.arrivalWaiters.get(actorId);
    if (!waiters || !waiters.length) return;
    this.arrivalWaiters.delete(actorId);
    for (const w of waiters) w();
  }

  private waitArrival(actorId: string): Promise<void> {
    return new Promise((resolve) => {
      const list = this.arrivalWaiters.get(actorId) ?? [];
      list.push(resolve);
      this.arrivalWaiters.set(actorId, list);
    });
  }

  go(actorId: string, node: string, after = 'idle', faceGoal: number | null = null, simTime = 0): void {
    const c = this.rigs.get(actorId);
    if (!c || !c.active) return;
    if (!this.nav.has(node)) return;
    const allowStaff = this.isStaff(actorId);
    const start = this.nav.nearest(c.g.position.x, c.g.position.z, allowStaff);
    const path = this.nav.route(start, node, allowStaff);
    const first = this.nav.get(path[0]!);
    if (Math.hypot(c.g.position.x - first.x, c.g.position.z - first.z) < 0.18) path.shift();
    c.route = path.map((k) => {
      const p = this.nav.get(k);
      return [p.x, p.z];
    });
    c.target = c.route.shift() ?? null;
    c.state = c.target ? 'walk' : 'idle';
    c.arrivalPose = after;
    c.arrivalFace = faceGoal;
    c.pose = 'idle';
    if (!c.target) {
      c.pose = after;
      if (faceGoal != null) c.faceGoal = faceGoal;
      this.resolveArrival(actorId);
    }
    c.next = simTime + 1 + Math.random() * 2;
  }

  moveTo(actorId: string, targetId: string, simTime: number): Promise<void> {
    const c = this.rigs.get(actorId);
    if (!c || !c.active) return Promise.resolve();
    const p = this.nav.has(targetId) ? this.nav.get(targetId) : null;
    if (!p) return Promise.resolve();
    if (Math.hypot(c.g.position.x - p.x, c.g.position.z - p.z) < 0.25) {
      c.target = null;
      c.route = [];
      c.state = 'idle';
      return Promise.resolve();
    }
    const wait = this.waitArrival(actorId);
    this.go(actorId, targetId, 'idle', null, simTime);
    return wait;
  }

  pose(actorId: string, p: string, sec = 4, face: number | null = null, simTime = 0): void {
    const c = this.rigs.get(actorId);
    if (!c) return;
    c.route = [];
    c.target = null;
    c.state = 'idle';
    c.pose = p;
    c.poseUntil = simTime + sec;
    if (face !== null) c.faceGoal = face;
    this.resolveArrival(actorId);
  }

  faceTowards(actorId: string, x: number, z: number): void {
    const c = this.rigs.get(actorId);
    if (!c) return;
    c.faceGoal = Math.atan2(x - c.g.position.x, z - c.g.position.z);
  }

  faceTarget(actorId: string, targetId: string): void {
    const c = this.rigs.get(actorId);
    if (!c) return;
    const targetRig = this.rigs.get(targetId);
    if (targetRig) {
      this.faceTowards(actorId, targetRig.g.position.x, targetRig.g.position.z);
      return;
    }
    if (this.nav.has(targetId)) {
      const p = this.nav.get(targetId);
      this.faceTowards(actorId, p.x, p.z);
    }
  }

  animate(actorId: string, animation: AnimationClip, durationMs: number, simTime: number): void {
    const poseMap: Record<AnimationClip, string> = {
      idle: 'idle', walk: 'idle', browse: 'browse', wave: 'wave', talk: 'talk', point: 'point',
      pick: 'browse', place: 'browse', phone: 'phone', laugh: 'talk', think: 'think', sweep: 'stock',
      turn: 'idle', hold: 'carry', pack: 'browse', handoff: 'carry', nod: 'talk',
    };
    const sec = durationMs / 1000;
    this.pose(actorId, poseMap[animation] ?? 'idle', sec, null, simTime);
  }

  emote(actorId: string, emotion: string, durationMs: number, simTime: number): void {
    const pose = emotion === 'puzzled' || emotion === 'concerned' ? 'think' : 'talk';
    this.pose(actorId, pose, Math.max(0.5, durationMs / 1000), null, simTime);
  }

  async enter(actorId: string, targetId: string, simTime: number): Promise<void> {
    const c = this.rigs.get(actorId);
    if (!c) return;
    const entrance = this.nav.has('exit') ? this.nav.get('exit') : { x: -1.25, z: 6.2 };
    c.g.position.set(entrance.x, 0, entrance.z);
    c.face = Math.PI;
    c.faceGoal = Math.PI;
    c.g.rotation.y = Math.PI;
    c.active = true;
    c.g.visible = true;
    c.pose = 'idle';
    const wait = this.waitArrival(actorId);
    this.go(actorId, targetId, 'idle', null, simTime);
    await wait;
  }

  async exit(actorId: string, simTime: number): Promise<void> {
    const c = this.rigs.get(actorId);
    if (!c || !c.active) return;
    const wait = this.waitArrival(actorId);
    this.go(actorId, 'exit', 'idle', 0, simTime);
    await wait;
    c.active = false;
    c.g.visible = false;
    c.target = null;
    c.route = [];
  }

  ambientTick(simTime: number, activeShot: CameraShotId, preserveCashier = false): void {
    for (const name of ITINERARY_IDS) {
      const c = this.rigs.get(name);
      if (!c || !c.active) continue;
      if (!c.target && simTime >= c.next && simTime > c.poseUntil) {
        const path = ITINERARIES[name]!;
        const idx = this.itineraryIndex[name] ?? 0;
        const [node, p, f] = path[idx % path.length]!;
        this.itineraryIndex[name] = idx + 1;
        const target = this.nav.has(node) ? this.nav.get(node) : null;
        const blocked = target && [...this.rigs.entries()].some(([otherId, other]) => (
          otherId !== name && other.active
          && Math.hypot(other.g.position.x - target.x, other.g.position.z - target.z) < 0.6
        ));
        if (blocked) {
          c.next = simTime + 2 + Math.random() * 2;
          continue;
        }
        this.go(name, node, p, f, simTime);
        c.next = simTime + 12 + Math.random() * 3;
      }
    }
    const kasir = this.rigs.get('kasir');
    if (kasir && !preserveCashier && simTime > kasir.poseUntil) {
      kasir.pose = 'idle';
      kasir.faceGoal = activeShot === 'cashier' ? -0.57 : 0;
    }
  }

  update(dt: number, simTime: number): void {
    for (const [id, rig] of this.rigs) {
      if (!rig.active) continue;
      const wasWalking = !!rig.target;
      updateCharacterRig(rig, dt, simTime);
      if (wasWalking && !rig.target) this.resolveArrival(id);
    }
    this.separateActors();
  }

  /** Keep active characters from standing in the same spot (soft separation, staff anchored). */
  private separateActors(): void {
    const MIN_SEP = 0.5;
    const active = [...this.rigs.entries()].filter(([, r]) => r.active);
    for (let i = 0; i < active.length; i++) {
      const [idA, a] = active[i]!;
      for (let j = i + 1; j < active.length; j++) {
        const [idB, b] = active[j]!;
        let dx = b.g.position.x - a.g.position.x;
        let dz = b.g.position.z - a.g.position.z;
        let dist = Math.hypot(dx, dz);
        if (dist >= MIN_SEP) continue;
        if (dist < 1e-4) {
          const ang = ((i * 37 + j * 101) % 360) * Math.PI / 180;
          dx = Math.cos(ang) * 0.01;
          dz = Math.sin(ang) * 0.01;
          dist = 0.01;
        }
        const wa = idA === 'kasir' ? 0 : 1;
        const wb = idB === 'kasir' ? 0 : 1;
        const total = wa + wb;
        if (total === 0) continue;
        const push = (MIN_SEP - dist) * 0.35;
        const ux = dx / dist;
        const uz = dz / dist;
        if (wa) {
          a.g.position.x -= ux * push * (wa / total) * 2;
          a.g.position.z -= uz * push * (wa / total) * 2;
        }
        if (wb) {
          b.g.position.x += ux * push * (wb / total) * 2;
          b.g.position.z += uz * push * (wb / total) * 2;
        }
      }
    }
  }

  staffPosition(): [number, number] {
    const c = this.rigs.get('pramuniaga');
    return c ? [c.g.position.x, c.g.position.z] : [0, 0];
  }

  cancelMovement(actorId: string): void {
    const c = this.rigs.get(actorId);
    if (!c) return;
    c.route = [];
    c.target = null;
    c.state = 'idle';
    c.pose = 'idle';
    this.resolveArrival(actorId);
  }

  /** Place an arriving/moved actor into its browse pose at a reserved standing spot. */
  browseAt(actorId: string, spotId: string, simTime: number): void {
    const c = this.rigs.get(actorId);
    if (!c) return;
    const face = spotFacing(spotId);
    this.pose(actorId, 'browse', 6, face, simTime);
    c.face = face;
    c.faceGoal = face;
    c.g.rotation.y = face;
  }

  faceIdle(actorId: string, angle: number): void {
    const c = this.rigs.get(actorId);
    if (c) c.faceGoal = angle;
  }

  snapFace(actorId: string, angle: number): void {
    const c = this.rigs.get(actorId);
    if (c) {
      c.face = angle;
      c.faceGoal = angle;
      c.g.rotation.y = angle;
    }
  }

  /** Test/utility: make actor face using damp helper when needed. */
  damp(actorId: string, dt: number): void {
    const c = this.rigs.get(actorId);
    if (!c) return;
    c.face = dampAngle(c.face, c.faceGoal, Math.min(1, dt * 7));
  }
}
