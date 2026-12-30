import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const metadataPath = path.join(root, 'src/build-info.json');
const packagePath = path.join(root, 'package.json');
const lockPath = path.join(root, 'package-lock.json');
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const metadata = read(metadataPath);
const pkg = read(packagePath);
const lock = read(lockPath);
const usage = 'Usage: npm run set-build -- [--version X.Y.Z] (--build N | --increment)';
const validVersion = v => typeof v === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(v);
const validBuild = v => typeof v === 'string' && /^[1-9]\d*$/.test(v) && Number.isSafeInteger(Number(v));
let version, build, increment = false;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--version' && version === undefined && i + 1 < args.length) version = args[++i];
  else if (args[i] === '--build' && build === undefined && i + 1 < args.length) build = args[++i];
  else if (args[i] === '--increment' && !increment) increment = true;
  else throw new Error(usage);
}
if ((build === undefined) === !increment) throw new Error(usage);
if (!validVersion(metadata.version) || !validBuild(metadata.build) || metadata.buildFormat !== 'integer') throw new Error('Invalid current build metadata.');
if (pkg.version !== metadata.version || pkg.issb?.version !== metadata.version || pkg.issb?.build !== metadata.build || pkg.issb?.buildFormat !== metadata.buildFormat || lock.version !== metadata.version || lock.packages?.['']?.version !== metadata.version) throw new Error('Current metadata is not synchronized.');
if (pkg.build?.buildVersion !== metadata.build) throw new Error('Native bundle build metadata is not synchronized.');
const nextVersion = version ?? metadata.version;
if (!validVersion(nextVersion)) throw new Error('Version must be a semantic version X.Y.Z.');
const a = metadata.version.split('.').map(BigInt), b = nextVersion.split('.').map(BigInt);
for (let i = 0; i < 3; i++) {
  if (a[i] > b[i]) throw new Error('Version cannot go backwards.');
  if (a[i] < b[i]) break;
}
const nextBuild = increment ? String(Number(metadata.build) + 1) : build;
if (!validBuild(nextBuild)) throw new Error('Build must be a positive safe integer.');
if (Number(nextBuild) < Number(metadata.build) || (nextVersion !== metadata.version && nextBuild === metadata.build)) throw new Error('Build cannot go backwards or be reused for a new version.');
metadata.version = nextVersion;
metadata.build = nextBuild;
pkg.version = nextVersion;
pkg.issb = {version: nextVersion, build: nextBuild, buildFormat: metadata.buildFormat};
pkg.build.buildVersion = nextBuild;
lock.version = nextVersion;
lock.packages[''].version = nextVersion;
for (const [p, value] of [[metadataPath, metadata], [packagePath, pkg], [lockPath, lock]]) fs.writeFileSync(p, JSON.stringify(value, null, 2) + '\n');
console.log(metadata.name + ': Version ' + nextVersion + ', Build ' + nextBuild);
