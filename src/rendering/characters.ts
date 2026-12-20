import * as THREE from 'three';
import { SceneKit, mat, rnd } from './kit';

export interface CharacterStyle {
  staff?: boolean;
  female?: boolean;
  skin: number;
  hair: number;
  shirt: string;
  pants: string;
  collar?: string;
  hijab?: string;
  longHair?: boolean;
  glasses?: boolean;
  backpack?: string;
  face?: number;
  box?: number;
  scale?: number;
}

export interface LimbJoints {
  hip: THREE.Group;
  knee: THREE.Group;
  shoulder: THREE.Group;
  elbow: THREE.Group;
}

export interface CharacterRig {
  name: string;
  style: CharacterStyle;
  g: THREE.Group;
  rig: THREE.Group;
  headPivot: THREE.Group;
  mouth: THREE.Mesh;
  mouthRest: number;
  eyeGroups: THREE.Group[];
  blinkAt: number;
  blinkEnd: number;
  limbs: { l: LimbJoints; r: LimbJoints };
  sh: THREE.Mesh;
  held: THREE.Group;
  phoneHeld: THREE.Group;
  home: [number, number];
  state: 'idle' | 'walk';
  target: [number, number] | null;
  route: Array<[number, number]>;
  arrivalPose: string;
  arrivalFace: number | null;
  next: number;
  phase: number;
  face: number;
  faceGoal: number;
  speed: number;
  pose: string;
  poseUntil: number;
  talkUntil: number;
  active: boolean;
  walking: boolean;
  talking: boolean;
  cycle: number;
}

const skinTones = ['#c28763', '#dfb18a', '#ad754f', '#d9a47d', '#b67f5d'];

export function createCharacterRig(kit: SceneKit, name: string, style: CharacterStyle, home: [number, number]): CharacterRig {
  const { scene, materials } = kit;
  const box = kit.box.bind(kit);
  const ell = kit.ell.bind(kit);
  const cyl = kit.cyl.bind(kit);
  const group = kit.group.bind(kit);
  const mesh = kit.mesh.bind(kit);
  const shadow = kit.shadow.bind(kit);

  const hairMats = [mat('#38241c', 0.48), mat('#26201e', 0.48), mat('#523529', 0.50)];
  const eyeM = mat('#291e19', 0.30);
  const mouthM = mat('#6b3332', 0.60);
  const lipM = mat('#ae665d', 0.66);
  const whiteM = mat('#fff9ef', 0.32);
  const shoeM = mat('#2e2928', 0.61);
  const sharedClothes = new Map<string, THREE.MeshStandardMaterial>();
  const cloth = (c: string): THREE.MeshStandardMaterial => {
    let m = sharedClothes.get(c);
    if (!m) {
      m = mat(c, 0.82);
      sharedClothes.set(c, m);
    }
    return m;
  };
  const lathe = (profile: number[][], segments = 22): THREE.LatheGeometry =>
    new THREE.LatheGeometry(profile.map((v) => new THREE.Vector2(v[0]!, v[1]!)), segments);
  const maleTorso = lathe([[0, -0.29], [0.15, -0.285], [0.185, -0.25], [0.196, -0.16], [0.207, -0.05], [0.215, 0.075], [0.225, 0.15], [0.208, 0.205], [0.14, 0.245], [0.086, 0.25], [0, 0.25]]);
  const femaleTorso = lathe([[0, -0.29], [0.17, -0.28], [0.184, -0.24], [0.159, -0.12], [0.17, -0.01], [0.204, 0.10], [0.204, 0.158], [0.18, 0.21], [0.13, 0.24], [0.08, 0.245], [0, 0.245]]);
  const hipGeo = lathe([[0, -0.11], [0.13, -0.11], [0.177, -0.085], [0.195, -0.03], [0.19, 0.05], [0.151, 0.11], [0, 0.12]]);
  const upperLegGeo = lathe([[0, -0.197], [0.067, -0.195], [0.079, -0.16], [0.088, -0.01], [0.099, 0.13], [0.092, 0.20], [0, 0.205]], 18);
  const lowerLegGeo = lathe([[0, -0.19], [0.06, -0.188], [0.07, -0.16], [0.08, -0.07], [0.080, 0.06], [0.080, 0.15], [0.05, 0.185], [0, 0.185]], 18);
  const sleeveGeo = lathe([[0, -0.107], [0.072, -0.107], [0.078, -0.080], [0.084, -0.01], [0.09, 0.047], [0.073, 0.105], [0, 0.105]], 18);
  const armGeo = lathe([[0, -0.156], [0.039, -0.152], [0.044, -0.13], [0.05, -0.04], [0.057, 0.069], [0.049, 0.146], [0, 0.149]], 18);
  const handGeo = lathe([[0, -0.074], [0.031, -0.071], [0.039, -0.043], [0.043, 0.015], [0.035, 0.051], [0.025, 0.074], [0, 0.074]], 16);
  const headGeo = (() => {
    const g = new THREE.SphereGeometry(1, 36, 26);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const jaw = y < 0 ? 1 + 0.20 * y : 1;
      const cheek = 1 + 0.025 * Math.cos(y * 4);
      let zz = z;
      if (z > 0) {
        zz *= 1 - 0.035 * y;
        if (y < -0.5) zz *= 0.98;
      }
      p.setXYZ(i, x * jaw * cheek, y, zz);
    }
    g.computeVertexNormals();
    return g;
  })();
  const hairCapGeometry = (longHair = false): THREE.BufferGeometry => {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const n = 44;
    const m = 16;
    for (let j = 0; j <= m; j++) {
      for (let i = 0; i <= n; i++) {
        const phi = (i / n) * Math.PI * 2;
        const front = Math.cos(phi);
        const side = Math.abs(Math.sin(phi));
        let edge = front > 0 ? 1.15 + 0.55 * side : 1.78 + 0.66 * -front;
        if (longHair) edge += 0.12;
        const theta = (j / m) * edge;
        const wave = 1 + 0.012 * Math.sin(phi * 4 + theta * 3);
        pos.push(Math.sin(theta) * Math.sin(phi) * 0.143 * wave, Math.cos(theta) * 0.172, Math.sin(theta) * Math.cos(phi) * 0.126 * wave);
        uv.push(i / n, j / m);
      }
    }
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < n; i++) {
        const a = j * (n + 1) + i;
        const b = a + n + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  const shortCap = hairCapGeometry();
  const longCap = hairCapGeometry(true);
  for (const m of hairMats) m.side = THREE.DoubleSide;
  const tube = (parent: THREE.Object3D, m: THREE.Material, points: number[][], r: number, segments = 14): THREE.Mesh => {
    const curve = new THREE.CatmullRomCurve3(points.map((v) => new THREE.Vector3(v[0]!, v[1]!, v[2]!)));
    return mesh(new THREE.TubeGeometry(curve, segments, r, 7, false), m, parent);
  };
  const scarfDrape = (() => {
    const sh = new THREE.Shape();
    sh.moveTo(-0.128, 0.115);
    sh.quadraticCurveTo(-0.18, 0.04, -0.16, -0.065);
    sh.quadraticCurveTo(-0.085, -0.14, -0.025, -0.215);
    sh.quadraticCurveTo(0.04, -0.156, 0.119, -0.087);
    sh.quadraticCurveTo(0.17, 0.02, 0.128, 0.115);
    sh.quadraticCurveTo(0, 0.067, -0.128, 0.115);
    const g = new THREE.ExtrudeGeometry(sh, {
      depth: 0.027, bevelEnabled: true, bevelSegments: 3, steps: 1,
      bevelSize: 0.017, bevelThickness: 0.012, curveSegments: 18,
    });
    g.computeVertexNormals();
    return g;
  })();

  const g = group(scene, home[0], 0, home[1]);
  const skin = mat(skinTones[style.skin % 5]!, 0.67);
  const hair = hairMats[style.hair % 3]!;
  const shirt = cloth(style.shirt);
  const pants = cloth(style.pants);
  const collar = cloth(style.collar || '#e4c49a');
  const belt = cloth('#5e4938');
  const rig = group(g, 0, 0, 0);
  const female = !!(style.hijab || style.longHair || style.female);
  const sh = shadow(0, 0, 0.70, 0.62, g);
  mesh(hipGeo, pants, rig, 0, 0.805, 0, 1, 1, 0.76);
  mesh(female ? femaleTorso : maleTorso, shirt, rig, 0, 1.104, 0, 1, 1, 0.71);
  cyl(rig, skin, 0, 1.385, 0, 0.057, 0.145);

  if (style.staff) {
    const trim = collar;
    const co1 = box(rig, trim, -0.054, 1.326, 0.096, 0.117, 0.033, 0.031, true);
    co1.rotation.z = -0.44;
    const co2 = box(rig, trim, 0.054, 1.326, 0.096, 0.117, 0.033, 0.031, true);
    co2.rotation.z = 0.44;
    box(rig, cloth('#7c2025'), 0, 1.234, 0.149, 0.032, 0.174, 0.008, true);
    for (let y = 1.27; y > 0.97; y -= 0.071) ell(rig, trim, 0, y, 0.155, 0.008, 0.008, 0.005);
    box(rig, cloth('#8f2228'), 0.105, 1.173, 0.13, 0.082, 0.078, 0.015, true);
    box(rig, materials.gold, 0.105, 1.189, 0.141, 0.065, 0.022, 0.009, true);
    box(rig, cloth('#782128'), 0, 0.834, 0.098, 0.337, 0.035, 0.115, true);
  } else {
    ell(rig, cloth(style.collar || '#a88b72'), 0, 1.321, 0.037, 0.094, 0.026, 0.067, true);
    if (style.shirt === '#3b7291') {
      for (const x of [-0.07, 0.07]) box(rig, cloth('#28556e'), x, 1.125, 0.144, 0.065, 0.07, 0.012, true);
    }
  }

  const headPivot = group(rig, 0, 1.404, 0);
  const cy = 0.176;
  const fy = 0.026;
  if (!style.hijab) mesh(headGeo, skin, headPivot, 0, cy, fy, 0.129, 0.165, 0.122);
  if (style.hijab) {
    const scarf = cloth(style.hijab);
    const fold = cloth(style.staff ? '#8b2930' : '#b89372');
    ell(rig, scarf, 0, 1.397, 0.005, 0.106, 0.100, 0.093, true);
    ell(headPivot, scarf, 0, cy, -0.017, 0.147, 0.182, 0.135, true);
    mesh(headGeo, skin, headPivot, 0, cy, 0.036, 0.115, 0.145, 0.112);
    ell(headPivot, scarf, 0, 0.048, -0.006, 0.104, 0.067, 0.102, true);
    mesh(scarfDrape, scarf, rig, 0, 1.276, 0.121, 1, 1, 1);
    tube(rig, fold, [[-0.125, 1.34, 0.138], [-0.071, 1.235, 0.163], [-0.025, 1.12, 0.164]], 0.0045, 12);
    tube(rig, fold, [[0.125, 1.34, 0.138], [0.068, 1.255, 0.164], [0.022, 1.18, 0.164]], 0.0035, 12);
  } else {
    mesh(style.longHair ? longCap : shortCap, hair, headPivot, 0, cy, 0.008);
    for (const side of [-1, 1]) {
      ell(headPivot, skin, side * 0.131, cy - 0.013, 0.013, 0.021, 0.044, 0.024, true);
      ell(headPivot, mat('#b7775e', 0.72), side * 0.142, cy - 0.013, 0.027, 0.009, 0.023, 0.008, true);
    }
    const locks = style.hair === 2 ? 4 : 3;
    for (let i = 0; i < locks; i++) {
      const x = -0.073 + i * 0.050;
      const yy = cy + 0.130 - i * 0.008;
      const o = ell(headPivot, hair, x, yy, 0.077, 0.067, 0.048, 0.073, true);
      o.rotation.z = -0.25 - i * 0.12;
      o.rotation.x = -0.20;
    }
    if (style.longHair) {
      for (const side of [-1, 1]) {
        const l = ell(headPivot, hair, side * 0.111, cy - 0.07, -0.045, 0.053, 0.176, 0.081, true);
        l.rotation.z = side * 0.13;
        tube(headPivot, hair, [[side * 0.09, cy + 0.07, -0.035], [side * 0.14, cy - 0.02, -0.041], [side * 0.13, cy - 0.16, -0.02]], 0.023, 14);
      }
      ell(headPivot, hair, 0, cy - 0.085, -0.095, 0.127, 0.18, 0.058, true);
    }
  }

  const faceZ = style.hijab ? 0.140 : 0.143;
  const eyeY = cy + 0.023;
  const eyeGroups: THREE.Group[] = [];
  const eyebrow = hair;
  const iris = mat(style.skin === 1 ? '#5d3d27' : '#503522', 0.33);
  for (const side of [-1, 1]) {
    const x = side * 0.050;
    const eg = group(headPivot, x, eyeY, faceZ - 0.006);
    ell(eg, whiteM, 0, 0, 0, 0.026, 0.014, 0.010, true);
    ell(eg, iris, -side * 0.001, 0, 0.009, 0.012, 0.013, 0.004, true);
    ell(eg, eyeM, -side * 0.001, 0, 0.013, 0.007, 0.009, 0.003, true);
    ell(eg, whiteM, -0.003, 0.004, 0.016, 0.0034, 0.0031, 0.0018);
    tube(eg, eyeM, [[-0.026, 0.001, 0.001], [-0.015, 0.012, 0.005], [0, 0.015, 0.006], [0.015, 0.011, 0.005], [0.026, 0, 0.001]], 0.0027, 9);
    eyeGroups.push(eg);
    tube(headPivot, eyebrow, [[x - 0.028, eyeY + 0.038, faceZ - 0.008], [x - 0.010, eyeY + 0.045, faceZ - 0.005], [x + 0.013, eyeY + 0.043, faceZ - 0.006], [x + 0.028, eyeY + 0.034, faceZ - 0.012]], 0.005, 13);
  }
  const bridge = ell(headPivot, skin, 0, cy - 0.010, faceZ + 0.001, 0.019, 0.039, 0.018, true);
  bridge.rotation.x = -0.22;
  ell(headPivot, skin, 0, cy - 0.022, faceZ + 0.015, 0.018, 0.013, 0.013, true);
  for (const side of [-1, 1]) ell(headPivot, skin, side * 0.012, cy - 0.028, faceZ + 0.008, 0.008, 0.006, 0.007, true);
  const mouth = ell(headPivot, mouthM, 0, cy - 0.070, faceZ - 0.005, 0.031, 0.008, 0.008, true);
  tube(headPivot, lipM, [[-0.030, cy - 0.068, faceZ - 0.007], [-0.008, cy - 0.079, faceZ + 0.001], [0.009, cy - 0.079, faceZ + 0.001], [0.030, cy - 0.068, faceZ - 0.007]], 0.0047, 12);

  if (style.glasses) {
    for (const side of [-1, 1]) {
      const ring = mesh(new THREE.TorusGeometry(0.035, 0.0037, 8, 28), materials.black, headPivot, side * 0.051, eyeY, faceZ + 0.013);
      ring.scale.y = 0.76;
    }
    box(headPivot, materials.black, 0, eyeY + 0.002, faceZ + 0.017, 0.035, 0.004, 0.006, true);
  }

  const limbs: { l?: LimbJoints; r?: LimbJoints } = {};
  for (const side of [-1, 1]) {
    const hip = group(rig, side * 0.095, 0.805, 0);
    mesh(upperLegGeo, pants, hip, 0, -0.192, 0, 1, 1, 0.97);
    const knee = group(hip, 0, -0.361, 0);
    mesh(lowerLegGeo, pants, knee, 0, -0.14, 0, 1, 1, 0.98);
    box(knee, shoeM, 0, -0.315, 0.044, 0.144, 0.100, 0.232, true);
    box(knee, style.staff ? cloth('#4b3a31') : materials.cream, 0, -0.360, 0.049, 0.153, 0.027, 0.240, true);
    if (!style.staff) {
      for (let j = 0; j < 3; j++) box(knee, materials.cream, 0, -0.268, 0.035 + j * 0.030, 0.077, 0.005, 0.014, true);
    }
    const shoulder = group(rig, side * (female ? 0.203 : 0.218), 1.279, 0);
    mesh(sleeveGeo, shirt, shoulder, 0, -0.084, 0, 1, 1.06, 0.98);
    if (style.staff) cyl(shoulder, collar, 0, -0.173, 0, 0.073, 0.020);
    const elbow = group(shoulder, 0, -0.205, 0);
    const armMat = style.hijab ? shirt : skin;
    mesh(armGeo, armMat, elbow, 0, -0.099, 0, 1, 1.10, 1);
    if (style.hijab) cyl(elbow, collar, 0, -0.249, 0, 0.044, 0.018);
    mesh(handGeo, skin, elbow, 0, -0.282, 0, 0.90, 1, 0.84);
    ell(elbow, skin, side * -0.031, -0.264, 0.010, 0.016, 0.037, 0.015, true);
    shoulder.rotation.z = side * 0.10;
    limbs[side < 0 ? 'l' : 'r'] = { hip, knee, shoulder, elbow };
  }
  const L = limbs.l!;
  const R = limbs.r!;

  if (style.backpack) {
    box(rig, cloth(style.backpack), 0, 1.067, -0.176, 0.310, 0.37, 0.155, true);
    box(rig, cloth('#6e5742'), 0, 1.02, -0.265, 0.245, 0.18, 0.030, true);
    for (const x of [-0.116, 0.116]) {
      const strap = box(rig, belt, x, 1.15, 0.136, 0.035, 0.33, 0.024, true);
      strap.rotation.z = x * 0.36;
    }
  }
  if (style.longHair || (style.hijab && !style.staff)) {
    const bag = group(rig, 0.191, 1.003, 0.06);
    box(bag, cloth('#ad8461'), 0, -0.16, 0, 0.21, 0.25, 0.12, true);
    tube(rig, belt, [[0.115, 1.31, 0.12], [-0.04, 1.09, 0.15], [0.19, 0.98, 0.105]], 0.013, 18);
  }
  const held = group(R.elbow, 0, -0.29, 0.014);
  box(held, kit.boxMats[style.box || 0]!, 0, -0.045, 0.045, 0.25, 0.145, 0.19, true);
  held.visible = false;
  const phoneHeld = group(R.elbow, 0, -0.27, 0.012);
  box(phoneHeld, materials.black, 0, -0.025, 0.036, 0.079, 0.156, 0.022, true);
  phoneHeld.visible = false;

  const face = style.face || 0;
  g.rotation.y = face;
  g.scale.setScalar((style.scale || 1) * 1.12);
  return {
    name, style, g, rig, headPivot, mouth, mouthRest: 0.008, eyeGroups,
    blinkAt: 2 + rnd(0, 5), blinkEnd: 0, limbs: { l: L, r: R }, sh, held, phoneHeld,
    home, state: 'idle', target: null, route: [], arrivalPose: 'idle', arrivalFace: null,
    next: 0, phase: Math.random() * Math.PI * 2, face, faceGoal: face,
    speed: style.staff ? 0.94 : 1.15, pose: 'idle', poseUntil: 0, talkUntil: 0, active: true,
    walking: false, talking: false, cycle: 0,
  };
}

export function mergeRigidMeshes(scene: THREE.Scene, exclude: Set<THREE.Object3D>): void {
  const walk = (parent: THREE.Object3D): void => {
    for (const child of [...parent.children]) if ((child as THREE.Group).isGroup) walk(child);
    if (parent === scene) return;
    const parts = new Map<string, THREE.Mesh[]>();
    for (const child of [...parent.children]) {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || (mesh as unknown as { isInstancedMesh?: boolean }).isInstancedMesh || exclude.has(mesh)) continue;
      if (Array.isArray(mesh.material) || mesh.material.transparent) continue;
      if (!mesh.geometry.attributes.normal || !mesh.geometry.attributes.uv) continue;
      const key = mesh.material.uuid;
      let list = parts.get(key);
      if (!list) {
        list = [];
        parts.set(key, list);
      }
      list.push(mesh);
    }
    for (const list of parts.values()) {
      if (list.length < 2) continue;
      const arrays: Record<'position' | 'normal' | 'uv', Float32Array[]> = { position: [], normal: [], uv: [] };
      for (const child of list) {
        child.updateMatrix();
        const g = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone();
        g.applyMatrix4(child.matrix);
        for (const k of ['position', 'normal', 'uv'] as const) {
          const attr = g.attributes[k];
          if (attr) arrays[k].push(attr.array as Float32Array);
        }
        g.dispose();
      }
      const geom = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'uv'] as const) {
        const chunks = arrays[k];
        const n = chunks.reduce((a, b) => a + b.length, 0);
        const merged = new Float32Array(n);
        let cursor = 0;
        for (const a of chunks) {
          merged.set(a, cursor);
          cursor += a.length;
        }
        geom.setAttribute(k, new THREE.BufferAttribute(merged, k === 'uv' ? 2 : 3));
      }
      geom.computeBoundingSphere();
      const mergedMesh = new THREE.Mesh(geom, list[0]!.material);
      for (const child of list) parent.remove(child);
      parent.add(mergedMesh);
    }
  };
  walk(scene);
}

export function dampAngle(a: number, b: number, t: number): number {
  const delta = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + delta * t;
}

export function updateCharacterRig(c: CharacterRig, dt: number, simTime: number): void {
  if (!c.active) return;
  if (c.target) {
    const [x, z] = c.target;
    const dx = x - c.g.position.x;
    const dz = z - c.g.position.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.055) {
      c.target = c.route.shift() || null;
      if (!c.target) {
        c.state = 'idle';
        c.pose = c.arrivalPose || 'idle';
        c.poseUntil = simTime + rnd(3.5, 7.5);
        if (c.arrivalFace != null) c.faceGoal = c.arrivalFace;
        c.next = c.poseUntil;
      }
    } else {
      c.faceGoal = Math.atan2(dx, dz);
      const dd = Math.min(d, c.speed * dt);
      c.g.position.x += (dx / d) * dd;
      c.g.position.z += (dz / d) * dd;
    }
  }
  c.face = dampAngle(c.face, c.faceGoal, Math.min(1, dt * 7));
  c.g.rotation.y = c.face;
  const walking = !!c.target;
  const talking = simTime < c.talkUntil;
  c.walking = walking;
  c.talking = talking;
  const cycle = simTime * (walking ? 8.4 : 2.0) + c.phase;
  c.cycle = cycle;
  const swing = walking ? Math.sin(cycle) * 0.42 : 0;
  c.rig.position.y = walking ? Math.abs(Math.sin(cycle)) * 0.033 : Math.sin(cycle) * 0.008;
  c.rig.rotation.y = Math.sin(cycle) * (walking ? 0.06 : 0.018);
  c.headPivot.rotation.x = talking ? 0.06 + Math.sin(cycle * 2) * 0.055 : c.pose === 'browse' ? 0.07 : Math.sin(cycle * 0.6) * 0.022;
  if (!walking && !talking && c.pose === 'nod') {
    c.headPivot.rotation.x = (1 - Math.cos(simTime * 9)) * 0.16;
  }
  c.headPivot.rotation.y = walking ? Math.sin(cycle * 0.55) * 0.065 : Math.sin(cycle * 0.85) * 0.10;
  c.mouth.scale.y = talking ? c.mouthRest * (1.25 + Math.abs(Math.sin(simTime * 11)) * 1.55) : c.mouthRest;
  if (simTime > c.blinkAt) {
    c.blinkEnd = simTime + 0.14;
    c.blinkAt = simTime + 3.2 + rnd(0, 4.8);
  }
  for (const eg of c.eyeGroups) eg.scale.y = simTime < c.blinkEnd ? 0.12 : 1;
  const k = c.limbs;
  k.l.hip.rotation.x = swing;
  k.r.hip.rotation.x = -swing;
  k.l.knee.rotation.x = walking ? Math.max(0, -Math.sin(cycle)) * 0.40 : 0;
  k.r.knee.rotation.x = walking ? Math.max(0, Math.sin(cycle)) * 0.40 : 0;
  k.l.shoulder.rotation.x = -swing * 0.75;
  k.r.shoulder.rotation.x = swing * 0.75;
  k.l.shoulder.rotation.z = -0.11;
  k.r.shoulder.rotation.z = 0.11;
  k.l.elbow.rotation.x = -0.12;
  k.r.elbow.rotation.x = -0.12;
  c.held.visible = false;
  c.phoneHeld.visible = false;
  if (!walking) {
    if (c.pose === 'browse' || c.pose === 'stock') {
      k.r.shoulder.rotation.x = -0.88 + Math.sin(cycle) * 0.20;
      k.r.elbow.rotation.x = -0.78;
      k.l.shoulder.rotation.x = -0.48;
      k.l.elbow.rotation.x = -0.91;
      c.held.visible = true;
      if (c.pose === 'stock') {
        k.r.shoulder.rotation.x = -1.24 + Math.sin(cycle) * 0.32;
        c.held.rotation.x = 0.25;
      }
    } else if (c.pose === 'phone') {
      k.r.shoulder.rotation.x = -1.02;
      k.r.shoulder.rotation.z = -0.25;
      k.r.elbow.rotation.x = -1.66;
      c.phoneHeld.visible = true;
    } else if (c.pose === 'wave') {
      k.r.shoulder.rotation.x = -1.57;
      k.r.elbow.rotation.x = -0.60;
      k.r.shoulder.rotation.z = 0.60 + Math.sin(simTime * 7) * 0.25;
    } else if (c.pose === 'carry') {
      k.r.shoulder.rotation.x = -0.84;
      k.r.elbow.rotation.x = -0.62;
      k.l.shoulder.rotation.x = -0.7;
      k.l.elbow.rotation.x = -0.7;
      c.held.visible = true;
    } else if (c.pose === 'point' || c.pose === 'talk' || talking) {
      k.r.shoulder.rotation.x = -0.73 - Math.sin(cycle * 1.6) * 0.30;
      k.r.elbow.rotation.x = -0.6 + Math.sin(cycle * 1.8) * 0.25;
      k.l.shoulder.rotation.x = -0.21;
      k.l.elbow.rotation.x = -0.3;
    } else if (c.pose === 'think') {
      k.r.shoulder.rotation.x = -0.45;
      k.r.elbow.rotation.x = -1.15;
    }
  }
  if (talking) c.headPivot.rotation.z = Math.sin(cycle * 1.2) * 0.035;
  else c.headPivot.rotation.z = 0;
}
