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
    this.quality = tier;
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
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
