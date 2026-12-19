import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'storyboard-version-'));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.mkdirSync(path.join(root, 'src'));
  for (const filename of ['package.json', 'package-lock.json']) {
    fs.copyFileSync(path.join(sourceRoot, filename), path.join(root, filename));
  }
  fs.copyFileSync(path.join(sourceRoot, 'src/build-info.json'), path.join(root, 'src/build-info.json'));
  fs.copyFileSync(path.join(sourceRoot, 'scripts/set-build.mjs'), path.join(root, 'scripts/set-build.mjs'));
  return root;
}
function invoke(root: string, ...args: string[]) {
  return spawnSync(process.execPath, [path.join(root, 'scripts/set-build.mjs'), ...args], {encoding: 'utf8'});
}
function read(root: string, name: string) {
  return JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
}

test('BN.1 metadata is synchronized', () => {
  const m = read(sourceRoot, 'src/build-info.json'), p = read(sourceRoot, 'package.json'), l = read(sourceRoot, 'package-lock.json');
  assert.match(m.version, /^\d+\.\d+\.\d+$/);
  assert.match(m.build, /^[1-9]\d*$/);
  assert.ok(Number.isSafeInteger(Number(m.build)));
  assert.equal(m.buildFormat, 'integer');
  assert.equal(m.buildTimezone, undefined);
  assert.deepEqual(p.issb, {version:m.version, build:m.build, buildFormat:'integer'});
  assert.equal(p.version, m.version);
  assert.equal(p.build.buildVersion, m.build);
  assert.equal(l.version, m.version);
  assert.equal(l.packages[''].version, m.version);
});
test('BN.1 explicit build, increment, version update and dependency preservation', t => {
  const root = fixture();
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const m = read(root, 'src/build-info.json');
  const p = read(root, 'package.json'), l = read(root, 'package-lock.json');
  const n = Number(m.build);
  for (const args of [['--build',String(n)],['--increment'],['--version',String(BigInt(m.version.split('.')[0])+1n)+'.0.0','--build',String(n+2)]]) {
    const r = invoke(root,...args); assert.equal(r.status,0,r.stderr);
  }
  const next = read(root,'src/build-info.json');
  assert.equal(next.build,String(n+2));
  const expectedPackage = {...p,version:next.version,issb:{version:next.version,build:next.build,buildFormat:'integer'},build:{...p.build,buildVersion:next.build}};
  l.version=next.version; l.packages[''].version=next.version;
  assert.deepEqual(read(root,'package.json'),expectedPackage);
  assert.deepEqual(read(root,'package-lock.json'),l);
});
test('BN.1 invalid or backward inputs leave all metadata unchanged', t => {
  const root=fixture();
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const paths=['src/build-info.json','package.json','package-lock.json'];
  const before=paths.map(p=>fs.readFileSync(path.join(root,p),'utf8'));
  const m=read(root,paths[0]);
  for(const args of [[],['--build','0'],['--build','01'],['--build','1.5'],['--build','9007199254740992'],['--build',String(Number(m.build)-1)],['--version','0.0.0','--increment'],['--version','1.2','--increment'],['--increment','--build','103'],['--build','12132026.0112'],['--version','999.0.0','--build',m.build]]) {
    assert.notEqual(invoke(root,...args).status,0,args.join(' '));
    assert.deepEqual(paths.map(p=>fs.readFileSync(path.join(root,p),'utf8')),before);
  }
});
