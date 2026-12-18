import * as THREE from 'three';

export const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(x, b));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
export const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
export const C = (x: string | number): THREE.Color => new THREE.Color(x);

export function mat(color: string | number, roughness = 0.76, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

interface Batch {
  g: THREE.BufferGeometry;
  m: THREE.Material;
  items: THREE.Matrix4[];
}

export interface SceneKitMaterials {
  walnut: THREE.MeshStandardMaterial;
  oak: THREE.MeshStandardMaterial;
  pale: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  darkWood: THREE.MeshStandardMaterial;
  red: THREE.MeshStandardMaterial;
  red2: THREE.MeshStandardMaterial;
  cream: THREE.MeshStandardMaterial;
  green: THREE.MeshStandardMaterial;
  gold: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  tile: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  black: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  white: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  [key: string]: THREE.MeshStandardMaterial;
}

export class SceneKit {
  readonly scene: THREE.Scene;
  readonly renderer: THREE.WebGLRenderer;
  readonly materials: SceneKitMaterials;
  readonly G: {
    box: THREE.BoxGeometry;
    sphere: THREE.SphereGeometry;
    face: THREE.SphereGeometry;
    cylinder: THREE.CylinderGeometry;
    cone: THREE.CylinderGeometry;
    plane: THREE.PlaneGeometry;
  };
  readonly bevelCache = new Map<string, THREE.BufferGeometry>();
  readonly staticBatches = new Map<string, Batch>();
  readonly dummy = new THREE.Object3D();
  readonly shadowMat: THREE.MeshBasicMaterial;
  readonly ledMat: THREE.MeshStandardMaterial;
  readonly floorMat: THREE.MeshStandardMaterial;
  readonly woodMat: THREE.MeshStandardMaterial;
  readonly litWoodMat: THREE.MeshStandardMaterial;
  readonly creamPanelMat: THREE.MeshStandardMaterial;
  readonly boxMats: THREE.MeshStandardMaterial[] = [];
  readonly roundUnit: THREE.BufferGeometry;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.materials = {
      walnut: mat('#996138', 0.68),
      oak: mat('#c99863', 0.62),
      pale: mat('#efd0a2', 0.63),
      trim: mat('#dfb677', 0.43, 0.13),
      darkWood: mat('#573521', 0.72),
      red: mat('#9a242b', 0.55),
      red2: mat('#691d25', 0.62),
      cream: mat('#fae8d0', 0.86),
      green: mat('#2a6246', 0.58),
      gold: mat('#d6a455', 0.39, 0.22),
      dark: mat('#292826'),
      tile: mat('#d9b998'),
      steel: mat('#8b9291', 0.54, 0.3),
      black: mat('#222b2e'),
      rubber: mat('#1d1e1c'),
      white: mat('#faf2e8'),
      glass: new THREE.MeshStandardMaterial({
        color: '#d6eddf', transparent: true, opacity: 0.16, roughness: 0.15,
        depthWrite: false, metalness: 0.08,
      }),
    };
    this.G = {
      box: new THREE.BoxGeometry(1, 1, 1),
      sphere: new THREE.SphereGeometry(1, 14, 10),
      face: new THREE.SphereGeometry(1, 24, 18),
      cylinder: new THREE.CylinderGeometry(1, 1, 1, 16),
      cone: new THREE.CylinderGeometry(0.4, 1, 1, 16),
      plane: new THREE.PlaneGeometry(1, 1),
    };
    this.roundUnit = this.roundedBox(1, 1, 1, 0.13, 3);

    const floorTex = this.texture(1024, 1024, (ctx, w, h) => {
      ctx.fillStyle = '#b49d84';
      ctx.fillRect(0, 0, w, h);
      const n = 4;
      const sz = w / n;
      let seed = 827;
      const random = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      for (let z = 0; z < n; z++) {
        for (let x = 0; x < n; x++) {
          const k = Math.round(14 * (random() - 0.5));
          const X = x * sz;
          const Y = z * sz;
          const gr = ctx.createLinearGradient(X, Y, X + sz, Y + sz);
          gr.addColorStop(0, `rgb(${224 + k},${209 + k},${185 + k})`);
          gr.addColorStop(0.6, `rgb(${211 + k},${193 + k},${166 + k})`);
          gr.addColorStop(1, `rgb(${218 + k},${202 + k},${179 + k})`);
          ctx.fillStyle = gr;
          ctx.fillRect(X + 1.5, Y + 1.5, sz - 3, sz - 3);
          ctx.save();
          ctx.beginPath();
          ctx.rect(X + 3, Y + 3, sz - 6, sz - 6);
          ctx.clip();
          for (let i = 0; i < 34; i++) {
            const xx = X + random() * sz;
            const yy = Y + random() * sz;
            ctx.strokeStyle = i % 3 === 0 ? 'rgba(139,109,76,.035)' : 'rgba(255,249,231,.055)';
            ctx.lineWidth = 0.5 + random() * 1.2;
            ctx.beginPath();
            ctx.moveTo(xx, yy);
            ctx.bezierCurveTo(xx + 20, yy - 15, xx + 28, yy + 30, xx + 65, yy + 5);
            ctx.stroke();
          }
          ctx.restore();
          ctx.strokeStyle = 'rgba(255,247,231,.37)';
          ctx.lineWidth = 1;
          ctx.strokeRect(X + 2.3, Y + 2.3, sz - 4.6, sz - 4.6);
        }
      }
    });
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(3.6, 6.8);
    this.floorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.58, color: 0xffffff, metalness: 0.025 });

    const woodTex = this.texture(512, 512, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, '#9f6a42');
      g.addColorStop(0.3, '#c89862');
      g.addColorStop(0.7, '#bd8650');
      g.addColorStop(1, '#9f6a42');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 240; i++) {
        const x = rnd(0, w);
        ctx.strokeStyle = i % 4 ? '#6e3d2518' : '#fff1c52c';
        ctx.lineWidth = rnd(0.6, 2.7);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.bezierCurveTo(x + rnd(-14, 14), h * 0.3, x + rnd(-15, 15), h * 0.7, x, h);
        ctx.stroke();
      }
    });
    woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
    this.woodMat = new THREE.MeshStandardMaterial({ map: woodTex, color: 0xffffff, roughness: 0.58 });
    this.litWoodMat = new THREE.MeshStandardMaterial({ map: woodTex, color: '#e6bc8b', roughness: 0.57 });
    this.creamPanelMat = new THREE.MeshStandardMaterial({ color: '#e5c8a0', roughness: 0.65 });
    this.ledMat = new THREE.MeshStandardMaterial({
      color: '#fff0d1', emissive: '#ffbb6f', emissiveIntensity: 0.7, roughness: 0.42,
    });
    const shadowTex = this.texture(128, 128, (ctx, w, h) => {
      const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
      g.addColorStop(0, 'rgba(42,23,13,.62)');
      g.addColorStop(0.52, 'rgba(42,23,13,.34)');
      g.addColorStop(1, 'rgba(42,23,13,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex, transparent: true, depthWrite: false, opacity: 0.64,
      polygonOffset: true, polygonOffsetFactor: -1,
    });

    const flavors: Array<[string, string, string]> = [
      ['#b72b35', '#f6d49c', 'ORIGINAL'], ['#466c49', '#fff1c9', 'AVOCADO'], ['#b99b58', '#6c3529', 'BROWNIES'],
      ['#74514a', '#f5d5aa', 'COKLAT'], ['#d79b44', '#fff4d1', 'KEJU'], ['#785577', '#ffd9bc', 'UBI UNGU'],
      ['#e5ba6a', '#743b2e', 'DURIAN'], ['#326b4d', '#e9daad', 'BAKPIA'], ['#af5260', '#fff0cf', 'PINK LAVA'],
    ];
    const cake = ['#edbb71', '#81a863', '#603629', '#774331', '#edb96a', '#9667a6', '#e8bc63', '#dba756', '#df93a0'];
    this.boxMats = flavors.map(([bg, fg, label], i) => {
      const t = this.texture(384, 384, (ct, w, h) => {
        const grad = ct.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, bg);
        grad.addColorStop(1, bg + 'ee');
        ct.fillStyle = grad;
        ct.fillRect(0, 0, w, h);
        ct.strokeStyle = '#f0ca8b';
        ct.lineWidth = 5;
        ct.strokeRect(12, 12, w - 24, h - 24);
        ct.fillStyle = '#f6deb0';
        ct.beginPath();
        ct.moveTo(174, 97);
        ct.lineTo(183, 86);
        ct.lineTo(185, 43);
        ct.lineTo(192, 26);
        ct.lineTo(199, 43);
        ct.lineTo(201, 86);
        ct.lineTo(210, 97);
        ct.closePath();
        ct.fill();
        ct.textAlign = 'center';
        ct.fillStyle = '#fff1d0';
        ct.font = 'bold 42px Georgia';
        ct.fillText('TUGU', 192, 139);
        ct.font = 'bold 34px Georgia';
        ct.fillText('MALANG', 192, 177);
        ct.fillStyle = '#fff2d7';
        ct.beginPath();
        ct.roundRect(36, 194, 312, 143, 15);
        ct.fill();
        ct.fillStyle = '#80502c';
        ct.beginPath();
        ct.ellipse(192, 287, 88, 17, 0, 0, Math.PI * 2);
        ct.fill();
        if (i === 7) {
          for (let k = 0; k < 3; k++) {
            const x = 140 + k * 53;
            const cg = ct.createRadialGradient(x - 8, 241, 3, x, 251, 29);
            cg.addColorStop(0, '#f5d58e');
            cg.addColorStop(1, '#b87d37');
            ct.fillStyle = cg;
            ct.beginPath();
            ct.ellipse(x, 253, 32, 24, 0, 0, Math.PI * 2);
            ct.fill();
          }
        } else {
          ct.fillStyle = '#a86a37';
          ct.beginPath();
          ct.roundRect(116, 239, 153, 42, 8);
          ct.fill();
          ct.fillStyle = cake[i] ?? '#edbb71';
          ct.fillRect(116, 239, 153, 30);
          ct.fillStyle = '#f8d9a3';
          ct.beginPath();
          ct.moveTo(116, 239);
          ct.lineTo(145, 218);
          ct.lineTo(295, 218);
          ct.lineTo(269, 239);
          ct.fill();
          ct.fillStyle = '#fff2d6';
          for (let k = 0; k < 6; k++) ct.fillRect(145 + k * 22, 222, 12, 3);
        }
        ct.fillStyle = '#603329';
        ct.font = 'bold 26px Arial';
        ct.fillText(label, 192, 323);
        ct.font = 'bold 15px Arial';
        ct.fillStyle = '#f9e3b8';
        ct.fillText(i === 7 ? 'BAKPIA BAKAR' : 'LAPIS KUKUS', 192, 361);
      });
      void fg;
      return new THREE.MeshStandardMaterial({ map: t, roughness: 0.67 });
    });
  }

  roundedBox(w: number, h: number, d: number, r = 0.07, segments = 2): THREE.BufferGeometry {
    const geo = new THREE.BoxGeometry(w, h, d, segments * 2, segments * 2, segments * 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const vec = new THREE.Vector3();
    const core = new THREE.Vector3(w / 2 - r, h / 2 - r, d / 2 - r);
    const point = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      vec.fromBufferAttribute(pos, i);
      point.set(clamp(vec.x, -core.x, core.x), clamp(vec.y, -core.y, core.y), clamp(vec.z, -core.z, core.z));
      vec.sub(point).normalize().multiplyScalar(r).add(point);
      pos.setXYZ(i, vec.x, vec.y, vec.z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  bevelGeo(w: number, h: number, d: number, r = 0.035): THREE.BufferGeometry {
    r = Math.min(r, w * 0.24, h * 0.24, d * 0.24);
    const k = [w, h, d, r].join(':');
    let geo = this.bevelCache.get(k);
    if (!geo) {
      geo = this.roundedBox(w, h, d, r, 2);
      this.bevelCache.set(k, geo);
    }
    return geo;
  }

  mesh(g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1): THREE.Mesh {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.scale.set(sx, sy, sz);
    parent.add(o);
    return o;
  }

  box(parent: THREE.Object3D, m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, rounded = false): THREE.Mesh {
    return rounded
      ? this.mesh(this.bevelGeo(w, h, d, Math.min(0.055, Math.min(w, h, d) * 0.18)), m, parent, x, y, z)
      : this.mesh(this.G.box, m, parent, x, y, z, w, h, d);
  }

  ell(parent: THREE.Object3D, m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, detail = false): THREE.Mesh {
    return this.mesh(detail ? this.G.face : this.G.sphere, m, parent, x, y, z, w, h, d);
  }

  cyl(parent: THREE.Object3D, m: THREE.Material, x: number, y: number, z: number, r: number, h: number, r2 = r): THREE.Mesh {
    const o = this.mesh(this.G.cylinder, m, parent, x, y, z, r, h, r);
    if (r2 !== r) {
      o.geometry = new THREE.CylinderGeometry(r2, r, h, 15);
      o.scale.setScalar(1);
    }
    return o;
  }

  group(parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Group {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  }

  inst(g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, ry = 0, rx = 0, rz = 0): void {
    const k = `${g.uuid}_${m.uuid}`;
    let batch = this.staticBatches.get(k);
    if (!batch) {
      batch = { g, m, items: [] };
      this.staticBatches.set(k, batch);
    }
    this.dummy.position.set(x, y, z);
    this.dummy.rotation.set(rx, ry, rz);
    this.dummy.scale.set(sx, sy, sz);
    this.dummy.updateMatrix();
    batch.items.push(this.dummy.matrix.clone());
  }

  B(m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0): void {
    this.inst(this.G.box, m, x, y, z, w, h, d, ry);
  }

  flushBatches(): void {
    for (const { g, m, items } of this.staticBatches.values()) {
      const o = new THREE.InstancedMesh(g, m, items.length);
      items.forEach((mx, i) => o.setMatrixAt(i, mx));
      o.instanceMatrix.needsUpdate = true;
      o.computeBoundingSphere();
      this.scene.add(o);
    }
  }

  texture(w: number, h: number, paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    paint(ctx, w, h);
    const tx = new THREE.CanvasTexture(cv);
    tx.colorSpace = THREE.SRGBColorSpace;
    tx.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    return tx;
  }

  textMaterial(txt: string, bg: string, fg = '#fff3d7', small = '', opts: { border?: string; size?: number; sub?: string } = {}): THREE.MeshBasicMaterial {
    const tex = this.texture(1024, 256, (ct, w, h) => {
      ct.fillStyle = bg;
      ct.fillRect(0, 0, w, h);
      ct.strokeStyle = opts.border || '#e3b677';
      ct.lineWidth = 6;
      ct.strokeRect(10, 10, w - 20, h - 20);
      ct.textAlign = 'center';
      ct.textBaseline = 'middle';
      ct.fillStyle = fg;
      let size = opts.size || 100;
      ct.font = `bold ${size}px Arial`;
      while (ct.measureText(txt).width > w - 100) {
        size -= 2;
        ct.font = `bold ${size}px Arial`;
      }
      ct.fillText(txt, w / 2, small ? 105 : h / 2);
      if (small) {
        ct.font = 'bold 38px Arial';
        ct.fillStyle = opts.sub || fg;
        ct.fillText(small, w / 2, 193);
      }
    });
    return new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
  }

  planeSign(m: THREE.Material, x: number, y: number, z: number, w: number, h: number, rot = 0): THREE.Mesh {
    const p = this.mesh(this.G.plane, m, this.scene, x, y, z, w, h, 1);
    p.rotation.y = rot;
    return p;
  }

  shadow(x: number, z: number, w: number, d: number, parent: THREE.Object3D = this.scene): THREE.Mesh {
    const p = this.mesh(this.G.plane, this.shadowMat, parent, x, 0.015, z, w, d, 1);
    p.rotation.x = -Math.PI / 2;
    return p;
  }

  floorPlane(w: number, d: number, z = 0): THREE.Mesh {
    const p = this.mesh(this.G.plane, this.floorMat, this.scene, 0, 0, z, w, d, 1);
    p.rotation.x = -Math.PI / 2;
    return p;
  }
}
