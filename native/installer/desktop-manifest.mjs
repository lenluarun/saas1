// Produce checksums for a single target or a directory of assembled assets.
// Inspection files are never eligible for a stable manifest.
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, version, mode] = process.argv.slice(2);
if (!/^[1-9]\d{0,7}\.\d\.\d$/.test(version) || Number(version.replaceAll('.', '')) < 105 ||
    !['--candidate', '--stable'].includes(mode)) throw Error('Expected output directory, version and --candidate or --stable');
const types = {
  win: 'Windows-x64-Setup.exe', linux: 'Linux-x64.tar.gz',
  macarm: 'macOS-arm64.zip', macintel: 'macOS-x64.zip',
};
const edition=process.env.BM_EDITION;
if (!['cloud','local'].includes(edition)) throw Error('Choose a native edition');
const names = readdirSync(dir);
const files = [];
for (const [platform, suffix] of Object.entries(types)) {
  const expected = 'Lenlu-BM-' + edition + '-' + version + '-' + suffix;
  const found = names.filter(name => name === expected || name === 'Inspection-' + expected);
  if (found.length > 1 || (mode === '--stable' && found[0] !== expected))
    throw Error('Expected exactly one release package for ' + platform);
  if (!found.length) continue;
  const name = found[0], path = join(dir, name), info = lstatSync(path);
  if (!info.isFile() || info.size < 1 || info.size > 2147483648) throw Error('Invalid package ' + name);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  files.push({ platform, name, size: info.size, sha256: hash.digest('hex') });
}
if (!files.length) throw Error('No matching desktop packages');
const manifest = { product: 'Lenlu BM', edition, version, candidate: mode === '--candidate', files };
writeFileSync(join(dir,'desktop-manifest.json'), JSON.stringify(manifest,null,2)+'\n');
writeFileSync(join(dir,'SHA256SUMS.txt'), files.map(f=>f.sha256+'  '+f.name+'\n').join(''));
