#!/usr/bin/env node
// Build the scene and copy dist/ into LinkTok's private files/scene/ on a connected Android device.
// Usage: npm run deploy:device [-- --skip-build] [-- --serial <serial>] [-- --restart]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PKG = process.env.LINKTOK_PACKAGE ?? 'com.ferdifir.linktok';
const REMOTE = '/data/local/tmp/tokko-scene-dist.tar';

const args = process.argv.slice(2);
const skipBuild = args.includes('--skip-build');
const restart = args.includes('--restart');
const serialIndex = args.indexOf('--serial');
const serial = serialIndex >= 0 ? args[serialIndex + 1] : process.env.ANDROID_SERIAL;

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

function adb(...params) {
  return execFileSync('adb', serial ? ['-s', serial, ...params] : params, { encoding: 'utf8' });
}

function md5(file) {
  return createHash('md5').update(fs.readFileSync(file)).digest('hex');
}

// 1. Device
let devices;
try {
  devices = adb('devices')
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts[0] && parts[1] === 'device')
    .map((parts) => parts[0]);
} catch (error) {
  fail(`adb tidak bisa dijalankan: ${error.message}`);
}
if (!devices.length) fail('Tidak ada perangkat terdeteksi. Sambungkan HP dengan USB debugging aktif, lalu jalankan lagi.');
if (!serial && devices.length > 1) fail(`Ada ${devices.length} perangkat. Pilih dengan --serial <serial>: ${devices.join(', ')}`);
if (serial && !devices.includes(serial)) fail(`Perangkat ${serial} tidak ditemukan. Tersedia: ${devices.join(', ')}`);
console.log(`• Perangkat: ${serial ?? devices[0]}`);

// 2. Build
if (skipBuild) {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) fail('dist/ belum ada. Jalankan tanpa --skip-build.');
  console.log('• Build dilewati (--skip-build)');
} else {
  console.log('• Build…');
  execFileSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });
}

const bundleDir = path.join(DIST, 'assets', 'build');
if (!fs.existsSync(path.join(DIST, 'index.html')) || !fs.existsSync(bundleDir)) fail('dist/ tidak lengkap (index.html / assets/build hilang).');

// 3. Package the build
const tarPath = path.join(os.tmpdir(), 'tokko-scene-dist.tar');
execFileSync('tar', ['-C', DIST, '-cf', tarPath, '.']);

// 4. Push and unpack as the app user
adb('push', tarPath, REMOTE);
const unpack = `run-as ${PKG} sh -c 'cd files/scene && rm -rf assets data index.html && tar xf ${REMOTE}'`;
try {
  adb('shell', unpack);
} catch (error) {
  fail(`Gagal menulis ke files/scene (${PKG} harus debuggable). ${error.message}`);
} finally {
  try { adb('shell', 'rm', '-f', REMOTE); } catch { /* temp file cleanup is best effort */ }
  fs.rmSync(tarPath, { force: true });
}

// 5. Verify every pushed file matches
const localBundle = fs.readdirSync(bundleDir).filter((name) => name.endsWith('.js'));
if (localBundle.length !== 1) fail(`Harus ada tepat satu bundle di assets/build, ditemukan ${localBundle.length}.`);
const remoteListing = adb('shell', `run-as ${PKG} sh -c 'cd files/scene && md5sum index.html assets/build/${localBundle[0]}'`)
  .trim()
  .split('\n')
  .map((line) => line.trim().split(/\s+/));
const remote = new Map(remoteListing.map(([hash, file]) => [file, hash]));
const checks = [
  ['index.html', path.join(DIST, 'index.html')],
  [`assets/build/${localBundle[0]}`, path.join(bundleDir, localBundle[0])],
];
for (const [remotePath, localPath] of checks) {
  if (remote.get(remotePath) !== md5(localPath)) fail(`Verifikasi gagal: ${remotePath} tidak cocok.`);
}
console.log(`• Bundle: assets/build/${localBundle[0]}`);
console.log('✔ Scene terbaru sudah terpasang di perangkat.');

// 6. Optional restart
if (restart) {
  console.log('• Restart LinkTok…');
  try { adb('shell', 'am', 'force-stop', PKG); } catch { /* app may not be running */ }
  adb('shell', 'am', 'start', '-n', `${PKG}/.MainActivity`);
  console.log('✔ LinkTok dibuka ulang.');
} else {
  console.log('  Buka/reload halaman scene di LinkTok untuk memakai build ini (atau jalankan dengan --restart).');
}
