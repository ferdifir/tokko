import * as THREE from 'three';
import type { StoreConfig } from '../config/types';
import { SceneKit, mat } from './kit';

export interface EnvironmentRefs {
  phone: THREE.Group;
}

export function buildEnvironment(kit: SceneKit, storeInfo: StoreConfig['storeInfo']): EnvironmentRefs {
  const { scene, materials, G } = kit;
  const B = kit.B.bind(kit);
  const box = kit.box.bind(kit);
  const ell = kit.ell.bind(kit);
  const cyl = kit.cyl.bind(kit);
  const group = kit.group.bind(kit);
  const mesh = kit.mesh.bind(kit);
  const inst = kit.inst.bind(kit);
  const shadow = kit.shadow.bind(kit);
  const texture = kit.texture.bind(kit);
  const planeSign = kit.planeSign.bind(kit);
  const textMaterial = kit.textMaterial.bind(kit);

  const hemi = new THREE.HemisphereLight(0xfff1d8, 0x796053, 1.48);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffdfbd, 2.16);
  sun.position.set(-2.8, 14.0, 3.8);
  sun.target.position.set(0, 0, -0.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -6.5;
  sun.shadow.camera.right = 6.5;
  sun.shadow.camera.top = 9.2;
  sun.shadow.camera.bottom = -9.2;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 28;
  sun.shadow.bias = -0.00017;
  sun.shadow.normalBias = 0.028;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  const fill = new THREE.DirectionalLight(0xd8e5ff, 0.56);
  fill.position.set(7, 6, -5);
  scene.add(fill);
  const key = new THREE.DirectionalLight(0xffd5a1, 0.72);
  key.position.set(0, 4, -7);
  scene.add(key);

  kit.floorPlane(8.95, 18.0, 2.15);

  // Back wall, wall panels, baseboard, low side shell so cameras remain inside space.
  B(materials.cream, 0, 2.50, -6.15, 8.9, 5.0, 0.18);
  B(materials.red2, 0, 3.77, -6.025, 8.9, 1.1, 0.065);
  B(materials.trim, 0, 3.72, -5.994, 8.9, 0.055, 0.07);
  B(materials.red2, 0, 2.77, -6.03, 8.87, 1.02, 0.05);
  B(materials.darkWood, 0, 0.1, -5.99, 8.9, 0.2, 0.1);
  B(materials.trim, 0, 2.25, -5.97, 8.9, 0.045, 0.10);
  for (const x of [-4.40, 4.40]) {
    B(materials.cream, x, 1.15, -0.2, 0.15, 2.3, 12.05);
    B(materials.red2, x, 2.37, -0.2, 0.17, 0.23, 12.05);
    B(materials.darkWood, x, 0.12, -0.2, 0.18, 0.18, 12.05);
  }

  // Layered dimensional brand plaque with warm gold ornament.
  box(scene, materials.darkWood, 0, 3.08, -5.92, 5.02, 1.40, 0.17, true);
  box(scene, materials.gold, 0, 3.08, -5.805, 4.86, 1.25, 0.095, true);
  box(scene, materials.red2, 0, 3.08, -5.728, 4.72, 1.13, 0.085, true);
  const brandTex = texture(1024, 384, (ct, w, h) => {
    const g = ct.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#8c242c');
    g.addColorStop(1, '#591a20');
    ct.fillStyle = g;
    ct.fillRect(0, 0, w, h);
    ct.strokeStyle = '#c8944b';
    ct.lineWidth = 5;
    ct.strokeRect(19, 18, w - 38, h - 36);
    ct.fillStyle = '#f9dca1';
    ct.beginPath();
    ct.moveTo(475, 95);
    ct.lineTo(490, 79);
    ct.lineTo(498, 29);
    ct.lineTo(512, 10);
    ct.lineTo(526, 29);
    ct.lineTo(534, 79);
    ct.lineTo(549, 95);
    ct.closePath();
    ct.fill();
    ct.font = 'bold 100px Georgia';
    ct.textAlign = 'center';
    ct.shadowColor = '#301211';
    ct.shadowBlur = 5;
    ct.shadowOffsetY = 5;
    ct.fillText('TUGU MALANG', 512, 203);
    ct.shadowBlur = 0;
    ct.shadowOffsetY = 0;
    ct.font = 'bold 36px Arial';
    ct.fillText('LAPIS KUKUS  •  BAKPIA BAKAR', 512, 270);
    ct.fillStyle = '#e3b878';
    ct.fillRect(265, 299, 494, 3);
    ct.font = '24px Arial';
    ct.fillText('Oleh-oleh khas Malang', 512, 340);
  });
  planeSign(new THREE.MeshBasicMaterial({ map: brandTex }), 0, 3.08, -5.675, 4.56, 1.07);

  const addrParts = storeInfo.address.split(',').map((s) => s.trim()).filter(Boolean);
  const infoHead = (addrParts[0] ?? storeInfo.address).toUpperCase();
  const infoLines = addrParts.slice(1);
  const storeInfoTex = texture(1024, 512, (ct, w, h) => {
    ct.fillStyle = '#f8eedc';
    ct.fillRect(0, 0, w, h);
    ct.fillStyle = '#74262a';
    ct.fillRect(0, 0, w, 106);
    ct.strokeStyle = '#bb914f';
    ct.lineWidth = 10;
    ct.strokeRect(9, 9, w - 18, h - 18);
    ct.textAlign = 'center';
    ct.fillStyle = '#ffe4aa';
    ct.font = 'bold 54px Georgia';
    ct.fillText('INFORMASI TOKO', w / 2, 70);
    ct.fillStyle = '#602d29';
    ct.font = 'bold 44px Arial';
    ct.fillText(infoHead, w / 2, 166);
    ct.fillStyle = '#68483c';
    ct.font = '32px Arial';
    const lineY = [218, 262, 306];
    infoLines.forEach((line, i) => ct.fillText(line, w / 2, lineY[i] ?? 306));
    ct.strokeStyle = '#c6a26f';
    ct.lineWidth = 2;
    ct.beginPath();
    ct.moveTo(90, 331);
    ct.lineTo(934, 331);
    ct.stroke();
    ct.font = 'bold 36px Arial';
    ct.fillStyle = '#27583b';
    ct.fillText(storeInfo.hoursDisplay, w / 2, 390);
    ct.fillStyle = '#6e2429';
    ct.font = 'bold 49px Arial';
    ct.fillText(storeInfo.contact, w / 2, 466);
  });
  const infoBoardMat = new THREE.MeshBasicMaterial({ map: storeInfoTex });

  // A diegetic information board in front and a readable wall sign.
  box(scene, materials.darkWood, 0, 4.15, -5.88, 4.02, 0.87, 0.08, true);
  planeSign(infoBoardMat, 0, 4.15, -5.825, 3.90, 0.78);

  const greenSign = textMaterial('BAKPIA BAKAR', '#285c40', '#fff1c7', 'TUGU MALANG', { size: 106 });
  const stockSign = textMaterial('GUDANG', '#744a30', '#fff0d8', '', { size: 110 });
  const miniSign = textMaterial('MINI PACK', '#84282b', '#fff0cc', '', { size: 110 });
  const regularSign = textMaterial('REGULAR PACK', '#84282b', '#fff0cc', '', { size: 110 });
  const counterSign = textMaterial('TUGU MALANG', '#a32e32', '#ffe3b2', '', { size: 98 });

  const poster = texture(256, 340, (ct, w, h) => {
    ct.fillStyle = '#f2d9ac';
    ct.fillRect(0, 0, w, h);
    ct.strokeStyle = '#8b5d39';
    ct.lineWidth = 8;
    ct.strokeRect(10, 10, w - 20, h - 20);
    ct.fillStyle = '#c6a77c';
    ct.beginPath();
    ct.moveTo(15, 230);
    ct.lineTo(93, 110);
    ct.lineTo(150, 175);
    ct.lineTo(200, 105);
    ct.lineTo(245, 230);
    ct.fill();
    ct.fillStyle = '#895a38';
    ct.fillRect(24, 236, 208, 12);
    ct.beginPath();
    ct.moveTo(92, 233);
    ct.lineTo(111, 216);
    ct.lineTo(117, 89);
    ct.lineTo(128, 54);
    ct.lineTo(140, 89);
    ct.lineTo(146, 216);
    ct.lineTo(167, 233);
    ct.fill();
    ct.textAlign = 'center';
    ct.font = 'bold 22px Arial';
    ct.fillText('KOTA MALANG', 128, 285);
  });
  const posterMat = new THREE.MeshBasicMaterial({ map: poster });
  for (const x of [-3.25, 3.25]) {
    box(scene, materials.darkWood, x, 2.83, -5.92, 1.12, 1.04, 0.11, true);
    planeSign(posterMat, x, 2.83, -5.854, 1.0, 0.92);
  }

  // Solid timber slats either side of the centre plaque.
  for (const side of [-1, 1]) {
    for (let j = 0; j < 8; j++) {
      const x = side * (2.62 + j * 0.15);
      B(kit.woodMat, x, 3.82, -5.925, 0.073, 0.67, 0.07);
    }
  }
  for (let i = 0; i < 3; i++) {
    B(materials.trim, -4.23, 0.55 + i * 0.44, -0.35, 0.05, 0.022, 10.5);
    B(materials.trim, 4.23, 0.55 + i * 0.44, -0.35, 0.05, 0.022, 10.5);
  }

  // Doorways: staff storage at back right + interior shelves.
  B(materials.darkWood, 3.46, 1.08, -5.9, 1.10, 2.14, 0.12);
  B(materials.dark, 3.46, 1.07, -5.81, 0.88, 1.94, 0.10);
  B(materials.walnut, 3.46, 0.5, -5.69, 0.78, 0.08, 0.12);
  B(materials.walnut, 3.46, 1.16, -5.69, 0.78, 0.07, 0.12);
  for (let y = 0.73; y < 1.6; y += 0.65) {
    B(materials.pale, 3.28, y, -5.62, 0.35, 0.34, 0.22);
    B(materials.oak, 3.65, y - 0.02, -5.62, 0.31, 0.3, 0.22);
  }
  planeSign(stockSign, 3.46, 2.25, -5.77, 1.05, 0.24);
  B(materials.darkWood, -3.46, 1.08, -5.89, 1.03, 2.12, 0.13);
  B(materials.walnut, -3.46, 1.08, -5.80, 0.87, 1.96, 0.09);
  B(materials.gold, -3.15, 1.0, -5.71, 0.09, 0.1, 0.09);

  const packageBox = (x: number, y: number, z: number, w: number, h: number, d: number, p: number, rot = 0): void => {
    inst(G.box, kit.boxMats[p % kit.boxMats.length]!, x, y, z, w, h, d, rot);
  };

  // Long wall shelving: each bay independently modelled, labels and light strip,
  const wallShelf = (side: number, z0: number, length: number, cat: number): void => {
    const x = side * 3.70;
    B(materials.darkWood, x, 1.06, z0, 0.22, 2.13, length + 0.1);
    B(materials.red2, side * 3.68, 0.14, z0, 0.99, 0.27, length + 0.11);
    B(materials.walnut, side * 3.68, 2.16, z0, 0.96, 0.12, length + 0.12);
    B(materials.trim, side * 3.19, 2.14, z0, 0.04, 0.07, length + 0.06);
    for (let n = 0; n < Math.floor(length / 0.45); n++) {
      const z = z0 - length / 2 + 0.24 + n * 0.45;
      packageBox(side * 3.54, 2.36, z, 0.57, 0.24, 0.39, Math.floor(n / 3) + cat, (side * Math.PI) / 2);
    }
    for (let j = 0; j < 4; j++) {
      const y = 0.38 + j * 0.48;
      B(kit.woodMat, side * 3.68, y, z0, 0.94, 0.10, length);
      B(materials.trim, side * 3.21, y + 0.017, z0, 0.065, 0.10, length);
      B(kit.ledMat, side * 3.185, y + 0.070, z0, 0.019, 0.018, length - 0.05);
      for (let n = 0; n < Math.floor(length / 0.37); n++) {
        const z = z0 - length / 2 + 0.21 + n * 0.37;
        const idx = (Math.floor(n / 3) + j * 2 + cat) % kit.boxMats.length;
        packageBox(side * 3.47, y + 0.19, z, 0.45, 0.28, 0.32, idx, (side * Math.PI) / 2);
        packageBox(side * 3.79, y + 0.16, z, 0.32, 0.21, 0.32, idx, (side * Math.PI) / 2);
      }
      for (let n = 0; n < Math.floor(length / 0.91); n++) {
        B(materials.cream, side * 3.17, y + 0.03, z0 - length / 2 + 0.39 + n * 0.91, 0.028, 0.06, 0.2);
      }
    }
    const segs = Math.round(length / 1.75);
    for (let k = 0; k <= segs; k++) {
      const z = z0 - length / 2 + (length * k) / segs;
      B(materials.walnut, side * 3.67, 1.09, z, 0.98, 2.1, 0.07);
      B(materials.trim, side * 3.17, 1.10, z, 0.065, 2.1, 0.075);
    }
    shadow(side * 3.56, z0, 1.46, length + 0.45);
  };
  wallShelf(-1, -0.18, 10.3, 0);
  wallShelf(1, -1.65, 7.55, 3);
  planeSign(miniSign, -3.16, 2.18, -0.7, 2.15, 0.31, Math.PI / 2);
  planeSign(regularSign, 3.16, 2.18, -2.0, 2.55, 0.31, -Math.PI / 2);

  // Rear bakpia shelf.
  B(materials.green, 0, 1.03, -5.81, 3.65, 2.05, 0.20);
  for (const x of [-1.80, 1.80]) B(materials.green, x, 1.03, -5.43, 0.135, 2.06, 0.86);
  B(materials.darkWood, 0, 0.12, -5.45, 3.72, 0.24, 0.93);
  box(scene, materials.green, 0, 2.12, -5.44, 3.74, 0.4, 0.90, true);
  planeSign(greenSign, 0, 2.12, -4.965, 3.50, 0.34);
  for (let i = 0; i < 3; i++) {
    const y = 0.43 + i * 0.5;
    B(materials.oak, 0, y, -5.41, 3.48, 0.085, 0.79);
    B(materials.trim, 0, y, -4.999, 3.48, 0.07, 0.04);
    B(kit.ledMat, 0, y + 0.055, -4.97, 3.48, 0.013, 0.016);
    for (let k = 0; k < 8; k++) {
      const x = -1.50 + k * 0.43;
      packageBox(x, y + 0.17, -5.29, 0.37, 0.25, 0.55, (k < 5 ? 7 : 4 + k) % kit.boxMats.length);
    }
  }
  shadow(0, -5.38, 4.2, 1.5);

  // Central island shelves. Low enough to reveal shoppers: double sided with neatly stacked boxes.
  const island = (x: number, z: number, len: number, type: number): void => {
    box(scene, materials.darkWood, x, 0.095, z, 1.27, 0.19, len, true);
    box(scene, kit.woodMat, x, 0.31, z, 1.22, 0.24, len - 0.05, true);
    box(scene, materials.walnut, x, 0.50, z, 1.01, 0.22, len - 0.16, true);
    box(scene, kit.litWoodMat, x, 0.79, z, 1.34, 0.13, len + 0.10, true);
    box(scene, materials.trim, x, 0.852, z, 1.36, 0.040, len + 0.12, true);
    for (const side of [-1, 1]) {
      box(scene, materials.walnut, x, 0.52, z + side * (len / 2 - 0.015), 1.24, 0.57, 0.115, true);
      box(scene, kit.creamPanelMat, x, 0.53, z + side * (len / 2 + 0.051), 1.04, 0.42, 0.025, true);
      planeSign(
        textMaterial(type === 7 ? 'BAKPIA' : 'LAPIS KUKUS', '#e4c69d', '#6f2b2b', '', { size: 122, border: '#c69a5c' }),
        x, 0.52, z + side * (len / 2 + 0.068), 0.90, 0.32, side === 1 ? 0 : Math.PI,
      );
    }
    for (let j = 0; j < 2; j++) {
      for (let k = 0; k < Math.floor((len - 0.20) / 0.49); k++) {
        const zi = z - len / 2 + 0.32 + k * 0.49;
        const idx = (type + Math.floor(k / 2) + j) % kit.boxMats.length;
        packageBox(x + (j ? -0.32 : 0.32), 0.99, zi, 0.52, 0.27, 0.43, idx, Math.PI * 0.5);
        if ((k + j) % 3 !== 0) packageBox(x + (j ? -0.32 : 0.32), 1.175, zi, 0.47, 0.10, 0.39, idx, Math.PI * 0.5);
        packageBox(x + (j ? -0.41 : 0.41), 0.52, zi, 0.28, 0.21, 0.42, idx, Math.PI * 0.5);
      }
    }
    shadow(x, z, 1.85, len + 0.45);
  };
  island(-1.16, -0.98, 4.15, 0);
  island(1.18, -0.98, 4.15, 7);

  // cashier front right: counter wraps front, staff station behind, not isolated.
  const cashier = group(scene, 2.68, 0, 3.28);
  box(cashier, materials.darkWood, 0, 0.10, 0, 2.35, 0.20, 1.05, true);
  box(cashier, materials.gold, 0, 0.20, 0, 2.30, 0.045, 1.015, true);
  box(cashier, materials.red, 0, 0.58, 0, 2.22, 0.88, 0.96, true);
  for (let i = 0; i < 22; i++) box(cashier, materials.red2, -1.02 + i * 0.097, 0.59, 0.494, 0.030, 0.78, 0.035, true);
  box(cashier, kit.litWoodMat, 0, 1.06, 0, 2.41, 0.15, 1.16, true);
  box(cashier, kit.ledMat, 0, 1.001, 0.535, 2.20, 0.022, 0.035, true);
  mesh(G.plane, counterSign, cashier, 0, 0.58, 0.521, 1.48, 0.35, 1);
  const infoStand = group(cashier, -0.95, 1.14, -0.26);
  infoStand.rotation.y = -0.1;
  box(infoStand, materials.darkWood, 0, 0.03, 0, 0.32, 0.06, 0.23, true);
  const infoPanel = group(infoStand, 0, 0.23, 0);
  infoPanel.rotation.x = -0.10;
  box(infoPanel, materials.cream, 0, 0, 0, 0.50, 0.38, 0.055, true);
  mesh(G.plane, infoBoardMat, infoPanel, 0, 0, 0.033, 0.465, 0.34, 1);
  const screenMat = texture(256, 160, (ct, w, h) => {
    ct.fillStyle = '#202f31';
    ct.fillRect(0, 0, w, h);
    ct.fillStyle = '#70d6af';
    ct.fillRect(13, 14, 230, 16);
    for (let i = 0; i < 5; i++) {
      ct.fillStyle = i % 2 ? '#681f25' : '#405e54';
      ct.fillRect(14, 43 + i * 20, 228, 13);
    }
  });
  const posStand = group(cashier, 0.65, 1.14, 0.04);
  box(posStand, materials.black, 0, 0.035, 0, 0.42, 0.07, 0.36, true);
  box(posStand, materials.black, 0, 0.19, -0.04, 0.10, 0.32, 0.10, true);
  const mon = box(posStand, materials.black, 0, 0.43, -0.07, 0.60, 0.40, 0.085, true);
  mon.rotation.x = -0.14;
  const monPlane = mesh(G.plane, new THREE.MeshBasicMaterial({ map: screenMat }), posStand, 0, 0.43, -0.021, 0.54, 0.34, 1);
  monPlane.rotation.x = -0.14;
  box(cashier, materials.black, 0.65, 1.16, 0.42, 0.46, 0.035, 0.18, true);
  box(cashier, materials.black, -0.06, 1.17, 0.32, 0.15, 0.09, 0.23, true);
  box(cashier, materials.steel, -0.06, 1.221, 0.32, 0.11, 0.008, 0.12);
  packageBox(2.35, 1.26, 3.62, 0.38, 0.21, 0.37, 0);
  box(cashier, materials.cream, -0.86, 1.24, 0.35, 0.2, 0.2, 0.19, true);
  shadow(2.68, 3.28, 2.9, 1.7);

  // adjacent glass cake display case and real 3D layered cakes.
  const cakeCase = group(scene, 3.05, 0, 4.62);
  box(cakeCase, materials.red2, 0, 0.37, 0, 1.70, 0.72, 0.95, true);
  box(cakeCase, kit.litWoodMat, 0, 0.78, 0, 1.82, 0.12, 1.05, true);
  box(cakeCase, kit.ledMat, 0, 0.78, 0.52, 1.72, 0.025, 0.018);
  for (const y of [0.92, 1.27]) {
    box(cakeCase, materials.trim, 0, y, 0, 1.65, 0.055, 0.85);
    for (let i = 0; i < 3; i++) {
      const x = -0.54 + i * 0.54;
      box(cakeCase, materials.darkWood, x, y + 0.085, 0, 0.44, 0.12, 0.57, true);
      box(cakeCase, [materials.cream, materials.gold, materials.green][i]!, x, y + 0.18, 0, 0.44, 0.115, 0.57, true);
      for (let a = 0; a < 4; a++) {
        for (let b = 0; b < 3; b++) {
          box(cakeCase, materials.pale, x - 0.14 + a * 0.09, y + 0.243, -0.18 + b * 0.17, 0.06, 0.034, 0.08, true);
        }
      }
    }
  }
  box(cakeCase, materials.glass, 0, 1.23, 0.48, 1.76, 0.91, 0.025);
  box(cakeCase, materials.glass, 0, 1.67, 0, 1.78, 0.025, 0.97);
  for (const x of [-0.88, 0.88]) {
    box(cakeCase, materials.glass, x, 1.23, 0, 0.025, 0.9, 0.95);
    box(cakeCase, materials.steel, x, 1.22, 0.48, 0.036, 0.92, 0.035);
  }
  shadow(3.05, 4.62, 2, 1.4);

  // Entrance mat and threshold, front open doorway, foreground frame accent.
  const rugTex = texture(512, 256, (ct, w, h) => {
    ct.fillStyle = '#923433';
    ct.fillRect(0, 0, w, h);
    ct.strokeStyle = '#e1bd85';
    ct.lineWidth = 9;
    ct.strokeRect(12, 12, w - 24, h - 24);
    ct.fillStyle = '#ffddb2';
    ct.font = 'bold 45px Arial';
    ct.textAlign = 'center';
    ct.fillText('TUGU MALANG', w / 2, h / 2 + 18);
  });
  const rug = mesh(G.plane, new THREE.MeshBasicMaterial({ map: rugTex }), scene, -1.25, 0.019, 5.51, 2.35, 1.17, 1);
  rug.rotation.x = -Math.PI / 2;
  B(materials.darkWood, -4.27, 1.00, 5.7, 0.16, 2, 0.18);
  B(materials.darkWood, 4.27, 1.00, 5.7, 0.16, 2, 0.18);
  B(materials.gold, -4.27, 1.08, 5.64, 0.19, 0.09, 0.18);
  B(materials.gold, 4.27, 1.08, 5.64, 0.19, 0.09, 0.18);
  const entryInfo = group(scene, -3.57, 0, 5.05);
  box(entryInfo, materials.darkWood, 0, 0.10, 0, 0.62, 0.20, 0.47, true);
  box(entryInfo, materials.gold, 0, 0.84, 0, 0.08, 1.48, 0.08, true);
  const entryBoard = group(entryInfo, 0, 1.56, 0);
  entryBoard.rotation.y = 0.12;
  box(entryBoard, materials.darkWood, 0, 0, 0, 0.94, 0.66, 0.09, true);
  mesh(G.plane, infoBoardMat, entryBoard, 0, 0, 0.051, 0.89, 0.61, 1);

  // decor: planters and leaf geometry, not excessive foliage
  const leafMats = [mat('#35623d', 0.70), mat('#638b4b', 0.65), mat('#91a95a', 0.67)];
  const stemMat = mat('#597246', 0.85);
  const leafGeo = (() => {
    const g = new THREE.BufferGeometry();
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const rows = 9;
    for (let i = 0; i <= rows; i++) {
      const t = i / rows;
      const w = Math.sin(Math.PI * t) * 0.11;
      for (let j = 0; j < 3; j++) {
        const xx = (j - 1) * w;
        pos.push(xx, t * 0.36, Math.sin(t * Math.PI) * 0.062 + (j === 1 ? 0.022 : 0));
        uv.push(j / 2, t);
      }
    }
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < 2; j++) {
        const n = i * 3 + j;
        idx.push(n, n + 1, n + 3, n + 1, n + 4, n + 3);
      }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  })();
  for (const m of leafMats) m.side = THREE.DoubleSide;
  const plant = (x: number, z: number, s = 1, top = 0): void => {
    const p = group(scene, x, top, z);
    p.scale.setScalar(s);
    const potGeo = new THREE.LatheGeometry(
      [[0, 0], [0.20, 0], [0.24, 0.025], [0.235, 0.10], [0.29, 0.41], [0.30, 0.44], [0.28, 0.46], [0.26, 0.45], [0.25, 0.41], [0, 0.40]]
        .map((v) => new THREE.Vector2(v[0]!, v[1]!)),
      24,
    );
    mesh(potGeo, materials.cream, p);
    cyl(p, mat('#67452a'), 0, 0.425, 0, 0.259, 0.035);
    for (let i = 0; i < 15; i++) {
      const a = i * 2.399;
      const height = 0.47 + (i % 4) * 0.10;
      const leaf = group(p, 0, height, 0);
      leaf.rotation.y = a;
      leaf.rotation.z = 0.36 * (i % 2 ? 1 : -1);
      leaf.rotation.x = 1.15 + (i % 3) * 0.22;
      const k = 1.04 + (i % 5) * 0.12;
      mesh(leafGeo, leafMats[i % 3]!, leaf, 0, 0.04, 0, k * 1.25, k * 1.26, k);
      const st = cyl(leaf, stemMat, 0, -0.04, 0, 0.012, 0.17);
      st.rotation.x = 0.15;
    }
    if (top === 0) shadow(x, z, 0.95 * s, 0.95 * s);
  };
  plant(-3.76, 4.84, 1.05);
  plant(3.8, 5.6, 0.9);
  plant(-2.50, -5.43, 0.75);
  plant(2.48, -5.38, 0.7);
  plant(-1.16, -2.8, 0.68, 1.12);
  plant(1.18, 0.82, 0.68, 1.12);
  plant(1.18, -2.52, 0.55, 1.12);

  const carton = mat('#c79a60');
  const tape = mat('#f0cf96');
  const cartonBox = (parent: THREE.Object3D, x: number, y: number, z: number, w = 0.43, h = 0.35, d = 0.43): void => {
    box(parent, carton, x, y, z, w, h, d, true);
    box(parent, tape, x, y + h / 2 + 0.004, z, 0.07, 0.01, d);
  };
  const paperBag = (x: number, y: number, z: number, s = 1): void => {
    const g = group(scene, x, y, z);
    g.scale.setScalar(s);
    box(g, materials.red2, 0, 0.26, 0, 0.41, 0.52, 0.25, true);
    const h = new THREE.TorusGeometry(0.103, 0.01, 6, 18, Math.PI);
    for (const e of [-0.082, 0.082]) {
      const o = mesh(h, materials.gold, g, 0, 0.54, e);
      o.rotation.z = 0;
    }
    mesh(G.plane, counterSign, g, 0, 0.28, 0.13, 0.34, 0.15, 1);
  };
  paperBag(3.78, 1.12, 3.45, 0.72);
  paperBag(3.52, 0, 2.42, 0.86);
  const shipment = group(scene, 2.86, 0, -4.37);
  cartonBox(shipment, 0, 0.25, 0, 0.48, 0.48, 0.43);
  cartonBox(shipment, 0.05, 0.68, 0.03, 0.41, 0.35, 0.34);

  // Phone on desk.
  const phone = group(scene, 3.34, 1.18, 3.03);
  box(phone, materials.black, 0, 0.04, 0, 0.15, 0.07, 0.25, true);
  box(phone, materials.steel, 0, 0.084, 0, 0.11, 0.017, 0.17, true);

  // Warm lamp fixtures on back wall, tiny brass hardware.
  const bulb = new THREE.MeshBasicMaterial({ color: '#ffd7a0' });
  for (const x of [-2.51, 2.51]) {
    B(materials.darkWood, x, 2.54, -5.82, 0.14, 0.1, 0.22);
    cyl(scene, materials.gold, x, 2.49, -5.68, 0.12, 0.14, 0.07);
    ell(scene, bulb, x, 2.405, -5.68, 0.066, 0.045, 0.066);
  }
  kit.flushBatches();
  return { phone };
}
