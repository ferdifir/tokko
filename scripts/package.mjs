import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const dist = path.join(root, 'dist');
const artifacts = path.join(root, 'artifacts');
const version = process.argv[2] ?? 'm1';
const name = `tugu-malang-living-store-${version}-dist.zip`;
const zipPath = path.join(artifacts, name);
fs.mkdirSync(artifacts, { recursive: true });
if (!fs.existsSync(path.join(dist, 'index.html'))) {
  throw new Error('dist/index.html not found; run npm run build first');
}
if (fs.existsSync(zipPath)) fs.rmSync(zipPath);
execFileSync('zip', ['-r', '-q', zipPath, 'index.html', 'assets', 'data'], { cwd: dist });
const hash = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex');
const shaPath = `${zipPath}.sha256`;
fs.writeFileSync(shaPath, `${hash}  ${name}\n`);
const size = fs.statSync(zipPath).size;
const files = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' }).split('\n').filter(Boolean);
const indexSize = fs.statSync(path.join(dist, 'index.html')).size;
console.log(JSON.stringify({ zipPath: path.relative(root, zipPath), sizeBytes: size, indexHtmlBytes: indexSize, files: files.length, sha256: hash }, null, 2));
if (indexSize >= 5 * 1024 * 1024) throw new Error('index.html exceeds 5MB LinkTok limit');
if (files.some((f) => f.startsWith('dist/') || f.includes('reference'))) throw new Error('ZIP must contain root index.html + assets/data only');
