import * as THREE from 'three';
import type { CameraShotId, CharactersConfig, QualityTier, SceneStep, StoreConfig } from '../config/types';
import { SceneKit } from './kit';
import { buildEnvironment, type EnvironmentRefs } from './environment';
import { ActorController } from '../world/actorController';
import { CameraRig } from './cameraRig';

export class StoreRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly perspectiveCamera: THREE.PerspectiveCamera;
  readonly kit: SceneKit;
  readonly env: EnvironmentRefs;
  readonly actors: ActorController;
  readonly cameraRig: CameraRig;
  quality: QualityTier = 'medium';
  private width = 1;
  private height = 1;
  private readonly labels = new Map<string, HTMLElement>();
  private readonly labelPoint = new THREE.Vector3();
  private readonly cameraObstacles: THREE.Box3[];
  private readonly sightLine = new THREE.Ray();
  private readonly hit = new THREE.Vector3();
  private disposed = false;
  private readonly smallSphere = new THREE.SphereGeometry(1, 8, 6);
  private readonly simplifiedMeshes = new Map<THREE.Mesh, THREE.BufferGeometry>();

  constructor(
    private readonly worldEl: HTMLElement,
    private readonly store: StoreConfig,
    characters: CharactersConfig,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', alpha: false });
    this.renderer.setClearColor(0xad8c72);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.worldEl.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#bc9c81');
    this.perspectiveCamera = new THREE.PerspectiveCamera(36, 1, 0.07, 100);
    this.kit = new SceneKit(this.scene, this.renderer);
    this.env = buildEnvironment(this.kit, store.storeInfo);
    this.actors = new ActorController(this.kit, store, characters, 0);
    const fixtureHeights: Record<string, number> = { mini_shelf: 2.1, regular_shelf: 2.1, bakpia_shelf: 2.0, cashier: 1.12, island_left: 1.15, island_right: 1.15 };
    this.cameraObstacles = store.zones.filter((zone) => fixtureHeights[zone.id]).map((zone) => {
      const [x, z] = zone.centerXZ;
      const [width, depth] = zone.sizeXZ;
      return new THREE.Box3(new THREE.Vector3(x - width / 2, 0, z - depth / 2),
        new THREE.Vector3(x + width / 2, fixtureHeights[zone.id]!, z + depth / 2)).expandByScalar(0.10);
    });
    this.cameraRig = new CameraRig(this.perspectiveCamera, store, () => this.actors.staffPosition(),
      (pos, target) => this.fitFramePosition(pos, target));
    // Small curved pieces use shared lower-resolution geometry in the low tier.
    // Preserve faces and all transforms, materials, rigs and camera framing.
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh && object.geometry === this.kit.G.sphere) {
        this.simplifiedMeshes.set(object, object.geometry);
      }
    });
  }

  resize(width: number, height: number): void {
    if (width < 1 || height < 1) return;
    this.width = width;
    this.height = height;
    const dprCfg: Record<QualityTier, number> = {
      low: this.store.quality.low.dpr,
      medium: this.store.quality.medium.dpr,
      high: this.store.quality.high.dpr,
    };
    this.cameraRig.resize(width, height, this.renderer, this.quality, dprCfg);
  }

  setQuality(tier: QualityTier): void {
    if (this.quality === tier) return;
    this.quality = tier;
    for (const [mesh, geometry] of this.simplifiedMeshes) mesh.geometry = tier === 'low' ? this.smallSphere : geometry;
    this.resize(this.width, this.height);
  }

  setShot(id: CameraShotId, simTime: number, manual = false): void {
    this.cameraRig.setShot(id, simTime, manual);
  }

  private fitFramePosition(pos: THREE.Vector3, target: THREE.Vector3): void {
    const { width, height, depth } = this.store.room;
    pos.x = THREE.MathUtils.clamp(pos.x, -width / 2 + 0.35, width / 2 - 0.35);
    pos.y = THREE.MathUtils.clamp(pos.y, 1.7, height - 0.35);
    pos.z = THREE.MathUtils.clamp(pos.z, -depth / 2 + 0.45, depth / 2 + 2);
    this.sightLine.origin.copy(target);
    this.sightLine.direction.copy(pos).sub(target).normalize();
    let distance = target.distanceTo(pos);
    for (const fixture of this.cameraObstacles) {
      if (fixture.containsPoint(target)) continue;
      if (this.sightLine.intersectBox(fixture, this.hit)) {
        distance = Math.min(distance, Math.max(0.5, this.hit.distanceTo(target) - 0.2));
      }
    }
    this.sightLine.at(distance, pos);
  }

  frameActor(step: Extract<SceneStep, { action: 'frame' }>, simTime: number): boolean {
    const rig = this.actors.get(step.actorId);
    if (!rig?.active) return false;
    const target = new THREE.Vector3();
    this.cameraRig.frameActor(step, () => {
      if (!rig.active) return null;
      rig.headPivot.getWorldPosition(target);
      target.y += 0.02;
      return target;
    }, simTime, step.durationMs);
    return true;
  }

  focusViewer(actorId: string, simTime: number): boolean {
    const rig = this.actors.get(actorId);
    if (!rig?.active) return false;
    const head = rig.headPivot.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.14, 0));
    this.cameraRig.focusViewer(head, simTime);
    return true;
  }

  setViewerLabels(names: ReadonlyMap<string, string>): void {
    for (const [actorId, label] of this.labels) {
      if (names.has(actorId)) continue;
      label.remove();
      this.labels.delete(actorId);
    }
    for (const [actorId, name] of names) {
      let label = this.labels.get(actorId);
      if (!label) {
        label = document.createElement('span');
        label.className = 'viewer-label';
        label.hidden = true;
        this.labels.set(actorId, label);
        this.worldEl.appendChild(label);
      }
      if (label.textContent !== name) label.textContent = name;
    }
  }

  update(dt: number, simTime: number): void {
    this.actors.update(dt, simTime);
    this.cameraRig.updateCamera(simTime);
  }

  render(): void {
    this.renderer.render(this.scene, this.perspectiveCamera);
    for (const [actorId, label] of this.labels) {
      const rig = this.actors.get(actorId);
      if (!rig?.active) {
        label.hidden = true;
        continue;
      }
      const point = rig.headPivot.getWorldPosition(this.labelPoint);
      point.y += 0.39;
      point.project(this.perspectiveCamera);
      label.hidden = Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1;
      if (label.hidden) continue;
      const inset = label.offsetWidth / 2 + 4;
      const x = THREE.MathUtils.clamp((point.x + 1) * this.width / 2, inset, this.width - inset);
      const y = (1 - point.y) * this.height / 2;
      label.style.transform = `translate(${x}px, ${Math.max(y, 28)}px) translate(-50%, -100%)`;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const actor of this.actors.rigs.keys()) this.actors.cancelMovement(actor);
    const geometries = new Set<THREE.BufferGeometry>([
      ...Object.values(this.kit.G), ...this.kit.bevelCache.values(), this.kit.roundUnit, this.smallSphere,
    ]);
    const materials = new Set<THREE.Material>([
      ...Object.values(this.kit.materials), ...this.kit.boxMats, this.kit.shadowMat,
      this.kit.ledMat, this.kit.floorMat, this.kit.woodMat, this.kit.litWoodMat, this.kit.creamPanelMat,
    ]);
    this.scene.traverse((object) => {
      if (object instanceof THREE.DirectionalLight || object instanceof THREE.SpotLight || object instanceof THREE.PointLight) {
        object.shadow.dispose();
      }
      if (!(object instanceof THREE.Mesh)) return;
      if (object instanceof THREE.InstancedMesh) object.dispose();
      geometries.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
    });
    const textures = new Set<THREE.Texture>();
    for (const material of materials) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
      material.dispose();
    }
    for (const texture of textures) texture.dispose();
    for (const geometry of geometries) geometry.dispose();
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.setViewerLabels(new Map());
  }
}
