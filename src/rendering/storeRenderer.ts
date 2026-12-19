import * as THREE from 'three';
import type { CameraShotId, CharactersConfig, QualityTier, StoreConfig } from '../config/types';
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
    this.cameraRig = new CameraRig(this.perspectiveCamera, store, () => this.actors.staffPosition());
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

  update(dt: number, simTime: number): void {
    this.actors.update(dt, simTime);
    this.cameraRig.updateCamera(simTime);
  }

  render(): void {
    this.renderer.render(this.scene, this.perspectiveCamera);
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
  }
}
