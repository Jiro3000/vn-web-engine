#!/usr/bin/env node
// Read-only headless Ghidra decompile runner for leaf verification (static analysis only).
// Never executes target binaries. Output is written under ignored targetgame/siglus-inventory/exports/.
//
// Usage:
//   node tools/siglus-inventory/decompile.mjs <outName> <va...>                 (flat batch)
//   node tools/siglus-inventory/decompile.mjs --tree D N <outName> <va...>      (callee tree, depth D, max N fns)
//   env SIGLUS_BINARY=<corpus id> selects the binary (default anemoi).
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const CORPUS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'corpus.json'), 'utf8'));
const SCRIPT_DIR = path.join(import.meta.dirname, 'ghidra');
const INVENTORY_ROOT = path.join(REPO_ROOT, 'targetgame/siglus-inventory');
const EXPORTS_DIR = path.join(INVENTORY_ROOT, 'exports');
const GHIDRA_DIR = path.join(INVENTORY_ROOT, 'ghidra');
const GHIDRA_INSTALL = process.env.GHIDRA_INSTALL ?? '/opt/homebrew/opt/ghidra/libexec';
const JDK_BIN = process.env.JDK_BIN ?? '/opt/homebrew/opt/openjdk@21/bin';

const argv = process.argv.slice(2);
let tree = null;
if (argv[0] === '--tree') {
  tree = {depth: argv[1], max: argv[2]};
  argv.splice(0, 3);
}
const [outName, ...vas] = argv;
if (!outName || vas.length === 0) {
  console.error('usage: decompile.mjs [--tree D N] <outName> <va...>');
  process.exit(2);
}
const binaryId = process.env.SIGLUS_BINARY ?? 'anemoi';
const binaries = CORPUS.binaries ?? CORPUS.entries ?? CORPUS;
const entry = binaries.find((b) => b.id === binaryId);
if (!entry) throw new Error(`unknown binary ${binaryId}`);

let projDir;
let projName;
let program;
if (entry.existingGhidraProject && fs.existsSync(path.resolve(REPO_ROOT, entry.existingGhidraProject.dir))) {
  projDir = path.resolve(REPO_ROOT, entry.existingGhidraProject.dir);
  projName = entry.existingGhidraProject.name;
  program = entry.existingGhidraProject.program;
} else {
  projDir = path.join(GHIDRA_DIR, entry.id);
  projName = `Siglus_${entry.id.replace(/[^a-zA-Z0-9_]/g, '_')}`;
  program = null;
}

const outPath = path.join(EXPORTS_DIR, outName);
fs.mkdirSync(EXPORTS_DIR, {recursive: true});
const settings = path.join(GHIDRA_DIR, '_ghidra-settings');
const home = path.join(GHIDRA_DIR, '_ghidra-home');
const temp = path.join(GHIDRA_DIR, '_ghidra-temp');
for (const d of [settings, home, temp]) fs.mkdirSync(d, {recursive: true});
const args = [projDir, projName, '-process'];
if (program) args.push(program);
args.push('-noanalysis', '-readOnly', '-scriptPath', SCRIPT_DIR, '-postScript');
if (tree) args.push('SiglusDecompileTree.java', outPath, tree.depth, tree.max, ...vas);
else args.push('SiglusDecompileBatch.java', outPath, ...vas);
const res = spawnSync(path.join(GHIDRA_INSTALL, 'support/analyzeHeadless'), args, {
  env: {
    ...process.env,
    PATH: `${JDK_BIN}:${process.env.PATH ?? ''}`,
    JAVA_TOOL_OPTIONS: `-Dapplication.settingsdir=${settings} -Duser.home=${home} -Djava.io.tmpdir=${temp}`,
  },
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
});
const ok = /SIGLUS_DECOMPILE_(BATCH|TREE)_OK/.test(res.stdout ?? '');
if (!ok) {
  console.error((res.stdout ?? '').slice(-4000));
  console.error((res.stderr ?? '').slice(-4000));
  process.exit(1);
}
console.log(`[ok] ${path.relative(REPO_ROOT, outPath)} (${fs.statSync(outPath).size} bytes)`);
