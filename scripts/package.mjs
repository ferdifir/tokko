import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const dist = path.join(root, 'dist');
const artifacts = path.join(root, 'artifacts');
const { version: packageVersion } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const version = process.argv[2] ?? packageVersion.split('-').at(-1);
if (!/^[a-z0-9][a-z0-9.-]{0,40}$/i.test(version)) throw new Error('Unsafe release name');
const name = `tugu-malang-living-store-${version}-dist.zip`;
const zipPath = path.join(artifacts, name);
const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function list(relative) {
  if (!fs.lstatSync(path.join(dist, relative)).isDirectory()) throw new Error(`Invalid archive directory: ${relative}`);
  const entries = fs.readdirSync(path.join(dist, relative), { withFileTypes: true });
  return entries.flatMap((entry) => {
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(entry.name)) throw new Error(`Unsafe archive entry: ${entry.name}`);
    const child = `${relative}/${entry.name}`;
    if (entry.isDirectory()) return list(child);
    if (!entry.isFile()) throw new Error(`Archive entry must be a regular file: ${child}`);
    return [child];
  });
}

const index = fs.lstatSync(path.join(dist, 'index.html'));
if (!index.isFile() || index.size >= 5 * 1024 * 1024) throw new Error('LinkTok requires a regular index.html below 5 MiB');
const files = ['index.html', ...list('assets'), ...list('data')].sort();
const records = files.map((file) => {
  const source = path.join(dist, file);
  return { path: file, bytes: fs.statSync(source).size, sha256: hash(source) };
});
const distBytes = records.reduce((sum, file) => sum + file.bytes, 0);
if (distBytes > 25 * 1024 * 1024) throw new Error('LinkTok release exceeds the 25 MiB import target');

fs.mkdirSync(artifacts, { recursive: true });
const staging = fs.mkdtempSync(path.join(artifacts, '.package-'));
const copyRoot = path.join(staging, 'files');
const temporaryZip = path.join(staging, name);
try {
  const timestamp = new Date('2000-01-01T00:00:00Z');
  for (const file of files) {
    const target = path.join(copyRoot, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(dist, file), target);
    fs.chmodSync(target, 0o644);
    fs.utimesSync(target, timestamp, timestamp);
  }
  execFileSync('zip', ['-X', '-q', temporaryZip, '-@'], {
    cwd: copyRoot, env: { ...process.env, TZ: 'UTC' }, input: files.join('\n') + '\n',
  });
  execFileSync('unzip', ['-tq', temporaryZip]);
  const sha256 = hash(temporaryZip);
  const git = (...args) => {
    try {
      return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return null;
    }
  };
  const manifest = {
    schemaVersion: 1,
    packageVersion,
    sourceHead: git('rev-parse', 'HEAD'),
    sourceHasChanges: git('status', '--porcelain', '--', 'src', 'index.html', 'package.json', 'package-lock.json', 'public', 'vite.config.ts') !== '',
    lockSha256: hash(path.join(root, 'package-lock.json')),
    archive: { name, bytes: fs.statSync(temporaryZip).size, sha256 },
    distBytes,
    files: records,
  };
  fs.renameSync(temporaryZip, zipPath);
  fs.writeFileSync(`${zipPath}.sha256`, `${sha256}  ${name}\n`);
  fs.writeFileSync(`${zipPath}.manifest.json`, JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify({ ...manifest, files: records.length }, null, 2));
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}
