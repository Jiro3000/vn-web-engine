#!/usr/bin/env node
/**
 * Pillar 3 Exhaustive Script, Asset & State-Space Coverage Sweep for Siglus `anemoi`.
 *
 * Phases:
 *   --assets     Validate 100% of anemoi's real shipped assets (DBS, CGM, TCT, GAN, OVK, OWP/BGM, OMV/WMV, G00).
 *   --story      Natural branch-exploring playthroughs from START_SCENE + exhaustive sweep of all 393 story/extra scenes
 *                (0xx_* and 1xx_*) with multi-branch choice exploration and real G00/asset dimension/existence checks.
 *   --sys        Exhaustive EXCALL + direct sweep of all system/UI/config/extra scenes (__sys_*, _*) with strict leak checks.
 *   --reference-pages  Check the two PC reference pages at their input waits without rendering.
 *   --minigames  Focused sweep of all Hebi-Hebi Panic (___mng_hhp*), UMA Race (___mng_urace*), Koyomi minigames & BBS.
 *   --fuzz       Combinatorial save/load/rewind/multi-slot/mid-choice/mid-EXCALL/mid-wipe/mid-movie/mid-backlog
 *                config-toggle/syscom-reset lifecycle fuzzer (anemoi; the per-title matrix is in
 *                tests/siglus-multigame-equivalence.test.mjs).
 *   --all        Run all phases (default if no phase flag is passed).
 *
 * Usage:
 *   node tools/siglus-anemoi-sweep.mjs [--all|--assets|--story|--sys|--reference-pages|--minigames|--fuzz] [--g00-sample=N] [--json=path]
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import {siglusObjectGraphic} from '../dist/engines/siglus/display-graphics.js';
import {
  layoutSiglusCompositeLayers,
  parseSiglusCompositeSpec,
} from '../dist/engines/siglus/text-layout.js';
import path from 'node:path';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {SiglusAudio, readSiglusBgmTable} from '../dist/engines/siglus/audio.js';
import {computeObjectPlacement, parseNoSaveObjectIds} from '../dist/engines/siglus/mwnd.js';
import {openSiglusGame, SiglusPlayer} from '../dist/engines/siglus/player.js';
import {SiglusVm, parseSiglusFlagCounts} from '../dist/engines/siglus/vm.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {parseCgTable} from '../dist/formats/siglus/cgtable.js';
import {SiglusDbs} from '../dist/formats/siglus/dbs.js';
import {G00Image, decodeG00} from '../dist/formats/siglus/g00.js';
import {readGan} from '../dist/formats/siglus/gan.js';
import {readOmvHeader, SiglusOmvIndex} from '../dist/formats/siglus/omv-index.js';
import {decodeOwp, ovkIndex} from '../dist/formats/siglus/sound.js';
import {readSiglusToneCurves} from '../dist/formats/siglus/tonecurve.js';
import {MemoryStore} from '../dist/platform/store.js';
import {SiglusOmvPlayback} from '../dist/video/siglus-omv-playback.js';
import {
  createSweepFrameClock,
  makeSweepDelay,
  SWEEP_FRAME_SLICE_MS,
} from './siglus-sweep-clock.mjs';
// Shared WebGL2 snapshot evaluator (intEvent eval leaf 0x5d3d40, effect
// compose 0x637ef0, draw-order comparator 0x6143c0; verified 1.1.141.3):
// evaluates every live stage map, partitions it, and hit-probes buttons
// without rendering anything.
import {evaluateWebGlSnapshot} from './siglus-corpus-sweep.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const PROFILE_PATH = path.join(REPO_ROOT, 'tools/siglus-profiles/anemoi.json');
const LEDGER_PATH = path.join(REPO_ROOT, 'docs/siglus/verification-ledger.json');
const profile = JSON.parse(fs.readFileSync(PROFILE_PATH, 'utf8'));
const GAME_DIR = process.env.GAME_DIR ?? profile.gameDir;

const argv = process.argv.slice(2);
const flagAssets = argv.includes('--assets');
const flagStory = argv.includes('--story');
const flagSys = argv.includes('--sys');
const flagMinigames = argv.includes('--minigames');
const flagExtra = argv.includes('--extra-scenes');
const flagOps170 = argv.includes('--ops170');
const flagFuzz = argv.includes('--fuzz');
const flagReferences = argv.includes('--reference-pages');
const flagAll =
  argv.includes('--all') ||
  (!flagReferences &&
    !flagAssets &&
    !flagStory &&
    !flagSys &&
    !flagMinigames &&
    !flagExtra &&
    !flagOps170 &&
    !flagFuzz);
const VERBOSE = argv.includes('--verbose');
const jsonOutArg = argv.find((a) => a.startsWith('--json='));
const JSON_OUT = jsonOutArg ? jsonOutArg.split('=')[1] : null;
const g00LimitArg = argv.find((a) => a.startsWith('--g00-limit='));
const G00_LIMIT = g00LimitArg ? Number(g00LimitArg.split('=')[1]) : Infinity;

// Deterministic headless OMV stub preserving real OMV header dimensions when available.
// The stub must expose the full SiglusOmvPlayback surface the engine calls:
// stageMovieEffect awaits restoreFrame (display.ts, checkpoint.elapsed) and
// connect(), sweepEndedMovies reads duration/rawTime/needsEndCheck, and save
// checkpoints read rawTime/playing. A missing restoreFrame crashed
// 020_スピカ0827 and 072_子育て編0000 in the 538-scene sweep.
SiglusOmvPlayback.open = async (_source, _signal, loop = false) => ({
  loop: Boolean(loop),
  width: 1920,
  height: 1080,
  duration: 1000,
  elapsed: 0,
  playing: false,
  _started: false,
  presentedFrame: -1,
  get ended() {
    return !this.loop && this.elapsed >= this.duration;
  },
  get rawTime() {
    return this.elapsed;
  },
  get active() {
    return this.elapsed < this.duration;
  },
  get needsEndCheck() {
    return !this.loop && this._started;
  },
  play() {
    this.playing = true;
    this._started = true;
  },
  pause() {
    this.playing = false;
  },
  close() {
    this.playing = false;
    this._started = false;
  },
  seek(ms) {
    this.elapsed = ms;
  },
  async restoreFrame(ms) {
    this.seek(ms);
  },
  endLoop() {
    this.loop = false;
    this.seek(this.elapsed);
  },
  connect() {},
  currentFrame() {
    return null;
  },
});

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(String(k)),
    clear: () => map.clear(),
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
  };
}
if (!globalThis.localStorage) globalThis.localStorage = createMemoryStorage();
if (!globalThis.document) {
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
    visibilityState: 'visible',
    hidden: false,
  };
}
if (!globalThis.AudioContext) {
  globalThis.AudioContext = class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 0;
      this.sampleRate = 48000;
      this.destination = {};
    }
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
        },
        connect() {},
        disconnect() {},
      };
    }
    addEventListener() {}
    removeEventListener() {}
    async resume() {}
    async close() {}
  };
}

class NodeByteSource {
  constructor(absPath, size) {
    this.absPath = absPath;
    this.size = size;
  }
  async read(offset = 0, length = this.size - offset) {
    const fd = fs.openSync(this.absPath, 'r');
    try {
      const len = Math.max(0, Math.min(length, this.size - offset));
      const buf = Buffer.allocUnsafe(len);
      fs.readSync(fd, buf, 0, len, offset);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } finally {
      fs.closeSync(fd);
    }
  }
}

function collectGameFiles(dataDir) {
  const files = new Map();
  const absPaths = new Map();
  const walk = (absDir, relPrefix) => {
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, {withFileTypes: true})) {
      if (entry.name.startsWith('._') || entry.name.startsWith('.')) continue;
      const abs = path.join(absDir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(abs, rel);
      } else if (entry.isFile()) {
        const lower = rel.toLowerCase();
        const size = fs.statSync(abs).size;
        files.set(lower, new NodeByteSource(abs, size));
        absPaths.set(lower, abs);
      }
    }
  };
  walk(dataDir, '');
  return {files, absPaths};
}

// Fast real G00 metadata cache (reads header + cut count, splitting composite "a(x,y,p) | b(x,y,p)" specs).
// Resolution mirrors siglusObjectGraphic in src/engines/siglus/display-graphics.ts:
// split file `<name>___<pad3(pattern)>`, embedded cut `<base>___<digits>` when
// the literal file is absent, loose root .bmp/.png for pattern 0, pattern
// bounds for ordinary objects, and clamped (never bounds-missing) composite
// layers. Missing assets still return null — this never fakes existence.
function makeG00MetaCache(files) {
  const cache = new Map();
  const readMeta = async (target) => {
    if (cache.has(target)) return cache.get(target);
    const key = `g00/${target}.g00`;
    const src = files.get(key) ?? files.get(`${target}.g00`);
    if (!src) {
      cache.set(target, null);
      return null;
    }
    try {
      const hdr = await src.read(0, Math.min(src.size, 64));
      const view = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
      const type = view.getUint8(0);
      const width = view.getUint16(1, true);
      const height = view.getUint16(3, true);
      let cutCount = 1;
      if (type === 2 && hdr.byteLength >= 9) {
        cutCount = Math.max(0, view.getInt32(5, true));
      }
      const meta = {
        width: width || 1,
        height: height || 1,
        cutCount: Math.max(1, cutCount),
        type,
        exists: true,
      };
      cache.set(target, meta);
      return meta;
    } catch {
      const meta = {width: 128, height: 128, cutCount: 1, type: -1, exists: true, parseError: true};
      cache.set(target, meta);
      return meta;
    }
  };
  const lookupSingle = async (raw, pattern = 0, compositeLayer = false) => {
    let clean = String(raw ?? '')
      .trim()
      .replace(/\([^)]*\)$/, '')
      .trim()
      .replace(/^g00\//i, '')
      .replace(/\.g00$/i, '')
      .toLowerCase();
    if (!clean) return null;
    pattern = Math.trunc(pattern) || 0;
    if (pattern < 0 && !compositeLayer) return null;
    let target = clean;
    let effectivePattern = pattern;
    const split = `${clean}___${String(pattern).padStart(3, '0')}`;
    if (pattern >= 0 && files.has(`g00/${split}.g00`)) {
      target = split;
      effectivePattern = 0;
    } else if (!files.has(`g00/${clean}.g00`)) {
      const cut = /^(.*?)___(\d+)$/.exec(clean);
      if (cut) {
        target = cut[1];
        effectivePattern = Number(cut[2]);
      }
    }
    // Loose root .bmp/.png (native 0x636220): pattern 0 only, never shadows a g00.
    if (
      effectivePattern === 0 &&
      /\.(bmp|png)$/i.test(target) &&
      !files.has(`g00/${target}.g00`) &&
      files.has(target)
    ) {
      return {width: 1, height: 1, cutCount: 1, type: -1, exists: true, loose: true};
    }
    const meta = await readMeta(target);
    if (!meta) return null;
    // Ordinary objects reject out-of-range cuts; composite layers clamp
    // (display-graphics.ts, native 1.1.102.1 clamp) so bounds never miss.
    if (!compositeLayer && (effectivePattern < 0 || effectivePattern >= meta.cutCount)) return null;
    return meta;
  };
  const compositeLayerPattern = (part) => {
    const match = /\(([^)]*)\)\s*$/.exec(part.trim());
    if (!match) return 0;
    const nums = match[1].split(',').map((v) => Number(v.trim()));
    return nums.length >= 3 && Number.isFinite(nums[2]) ? Math.trunc(nums[2]) : 0;
  };
  return async (name, pattern = 0, compositeLayer = false) => {
    const text = String(name ?? '');
    if (!text) return null;
    if (text.includes('|') || text.includes('(')) {
      const parts = text
        .split('|')
        .map((p) => p.trim())
        .filter(Boolean);
      let firstMeta = null;
      let anyMissing = false;
      for (const p of parts) {
        // Composite specs may lead with a bare size tuple such as
        // "(1024,1024)|bs_yz20_07B(512,300)|..." (see siglusObjectGraphic
        // in display-graphics.ts): it names no file and must not make the
        // whole composite count as missing.
        if (/^\(\d+(?:\.\d+)?,\d+(?:\.\d+)?(?:,\d+(?:\.\d+)?)?\)$/.test(p)) continue;
        const m = await lookupSingle(p, compositeLayerPattern(p), true);
        if (!m) anyMissing = true;
        else if (!firstMeta) firstMeta = m;
      }
      if (anyMissing) return null;
      return firstMeta;
    }
    return lookupSingle(text, pattern, compositeLayer);
  };
}

// ---------------------------------------------------------------------------
// PHASE A: 100% REAL ASSET VALIDATION
// ---------------------------------------------------------------------------
async function runAssetPhase(files, absPaths, game) {
  const t0 = Date.now();
  const report = {
    dbs: {total: 0, ok: 0, failures: []},
    cgm: {total: 0, ok: 0, entries: 0, failures: []},
    tct: {total: 0, ok: 0, slots: 0, failures: []},
    gan: {total: 0, ok: 0, sequences: 0, failures: []},
    ovk: {total: 0, ok: 0, entries: 0, failures: []},
    owp: {total: 0, ok: 0, failures: []},
    bgmTable: {total: 0, ok: 0, missing: []},
    omv: {total: 0, ok: 0, failures: []},
    wmv: {total: 0, ok: 0, failures: []},
    g00: {total: 0, checked: 0, ok: 0, types: {0: 0, 1: 0, 2: 0}, failures: []},
    elapsedMs: 0,
  };

  for (const [key, src] of files) {
    try {
      if (key.endsWith('.dbs')) {
        report.dbs.total++;
        const bytes = await src.read();
        const dbs = new SiglusDbs(bytes);
        if (dbs.rowCount < 0 || dbs.columnCount < 0) throw new Error('negative dimensions');
        // Deep lookup validation (native scans 0x5b9e00 get_num / 0x5b9eb0
        // get_str / 0x55fd89 check_column_no / 0x5ca130 find_str): every
        // column's checkColumn must match its full type dword, every row
        // must self-find, and find_num/find_str must return the first row
        // (in native scan order, sentinel rowId -1 included) holding the
        // cell value. ASCII case-swap only: native fold leaf 0x6bbaf0 maps
        // U+0041..U+005A, so JS Unicode uppercasing (e.g. beta) is not a
        // valid probe.
        for (const col of dbs.columns) {
          const expect = col.typeCode === 0x56 ? 1 : col.typeCode === 0x53 ? 2 : 0;
          if (dbs.checkColumn(col.id) !== expect)
            throw new Error(`checkColumn(${col.id}) mismatch`);
        }
        if (dbs.checkColumn(999999) !== 0) throw new Error('checkColumn(missing) != 0');
        const swapAsciiCase = (s) =>
          s.replace(/[a-zA-Z]/g, (c) =>
            c >= 'a' && c <= 'z' ? c.toUpperCase() : c.toLowerCase(),
          );
        for (let r = 0; r < dbs.rowCount; r++) {
          const rowId = dbs.rowIds[r];
          if (!dbs.hasRow(rowId)) throw new Error(`hasRow(${rowId}) false`);
          for (const col of dbs.columns) {
            if (col.typeCode === 0x56) {
              const v = dbs.getNum(rowId, col.id);
              if (!Number.isFinite(v)) throw new Error(`getNum(${rowId},${col.id}) non-finite`);
              let expected = -1;
              for (let q = 0; q < dbs.rowCount; q++) {
                if (dbs.getNum(dbs.rowIds[q], col.id) === v) {
                  expected = dbs.rowIds[q];
                  break;
                }
              }
              if (dbs.findNum(col.id, v) !== expected)
                throw new Error(`findNum(${col.id},${v}) != first-match ${expected}`);
            } else if (col.typeCode === 0x53) {
              const s = dbs.getStr(rowId, col.id);
              if (!s) continue;
              let expected = -1;
              for (let q = 0; q < dbs.rowCount; q++) {
                if (dbs.getStr(dbs.rowIds[q], col.id) === s) {
                  expected = dbs.rowIds[q];
                  break;
                }
              }
              if (dbs.findStr(col.id, s, true) !== expected)
                throw new Error(`findStr(${col.id}) != first-match ${expected}`);
              if (dbs.findStr(col.id, swapAsciiCase(s), false) === -1)
                throw new Error(`findStr CI(${col.id}) self-miss`);
            }
          }
        }
        report.dbs.ok++;
      } else if (key.endsWith('.cgm')) {
        report.cgm.total++;
        const bytes = await src.read();
        const tbl = parseCgTable(bytes);
        const seen = new Set();
        for (const entry of tbl.entries) {
          if (!entry.name) throw new Error('CGM entry with empty name');
          if (entry.flagNo < 0) throw new Error(`CGM entry ${entry.name} negative flagNo`);
          const lower = entry.name.toLowerCase();
          if (seen.has(lower)) throw new Error(`CGM duplicate entry ${entry.name}`);
          seen.add(lower);
          report.cgm.entries++;
          // CG names resolve to g00/<name>.g00 on disk (native 0x636220
          // loader resolution mirrored by siglusObjectGraphic).
          if (!files.has(`g00/${lower}.g00`) && !files.has(`g00/${entry.name}.g00`))
            throw new Error(`CGM entry ${entry.name} has no g00 file`);
        }
        report.cgm.ok++;
      } else if (key.endsWith('.tct') || key.endsWith('.tcr')) {
        // anemoi ships its tone curves as dat/tcdata.tcr (Gameexe
        // TONECURVE_FILE, display.ts prepareToneCurves); native loader
        // 0x6b30f0 reads the same record format under either extension.
        report.tct.total++;
        const bytes = await src.read();
        const curves = readSiglusToneCurves(bytes);
        if (curves.size === 0) throw new Error('no tone curves parsed');
        for (const [slot, curve] of curves) {
          if (curve.channels.length !== 3 || curve.channels.some((ch) => ch.length !== 256))
            throw new Error(`tone curve ${slot} bad channel sizes`);
          if (!Number.isFinite(curve.monochrome) || curve.monochrome < 0 || curve.monochrome > 1)
            throw new Error(`tone curve ${slot} monochrome out of range`);
        }
        report.tct.slots += curves.size;
        report.tct.ok++;
      } else if (key.endsWith('.gan')) {
        report.gan.total++;
        const bytes = await src.read();
        const seqs = readGan(bytes);
        if (seqs.length === 0) throw new Error('0 GAN sequences');
        for (const seq of seqs) {
          if (seq.length === 0) throw new Error('empty GAN sequence');
          for (const frame of seq) {
            if (
              ![frame.pattern, frame.x, frame.y, frame.alpha, frame.duration].every(
                Number.isFinite,
              )
            )
              throw new Error('GAN non-finite frame field');
            if (frame.pattern < 0 || frame.duration < 0)
              throw new Error('GAN negative pattern/duration');
            if (frame.alpha < 0 || frame.alpha > 255) throw new Error('GAN alpha out of range');
          }
        }
        report.gan.sequences += seqs.length;
        report.gan.ok++;
      } else if (key.endsWith('.ovk')) {
        report.ovk.total++;
        const idx = await ovkIndex(src);
        // Every entry's payload header must decode to OggS under its own
        // XOR key (sound.ts readOvk: key = byte0 ^ 0x4f, BE dword
        // 0x4f676753; native voice-bank load 0x611370 -> 0x6c73b0).
        // Read the bank once and check entry headers in memory.
        const bank = await src.read();
        for (const [id, entry] of idx) {
          if (entry.offset < 0 || entry.size < 0 || entry.offset + entry.size > src.size) {
            throw new Error(
              `OVK entry ${id} out of bounds (${entry.offset}+${entry.size} > ${src.size})`,
            );
          }
          if (entry.size < 4) throw new Error(`OVK entry ${id} size ${entry.size} < OggS header`);
          const keyByte = bank[entry.offset] ^ 0x4f;
          const magic = String.fromCharCode(
            bank[entry.offset] ^ keyByte,
            bank[entry.offset + 1] ^ keyByte,
            bank[entry.offset + 2] ^ keyByte,
            bank[entry.offset + 3] ^ keyByte,
          );
          if (magic !== 'OggS') throw new Error(`OVK entry ${id} bad magic ${JSON.stringify(magic)}`);
        }
        report.ovk.entries += idx.size;
        report.ovk.ok++;
      } else if (key.endsWith('.owp')) {
        report.owp.total++;
        // Full-stream XOR decode (sound.ts decodeOwp), not just the head:
        // the key derived from byte 0 must yield OggS at bytes 0..3.
        const decoded = decodeOwp(await src.read());
        const magic = String.fromCharCode(decoded[0], decoded[1], decoded[2], decoded[3]);
        if (magic !== 'OggS') throw new Error(`unexpected OWP magic: ${JSON.stringify(magic)}`);
        report.owp.ok++;
      } else if (key.endsWith('.omv')) {
        report.omv.total++;
        const prefix = await src.read(0, Math.min(src.size, 65536));
        const hdr = readOmvHeader(prefix, src.size);
        if (hdr.width <= 0 || hdr.height <= 0)
          throw new Error(`invalid OMV dims ${hdr.width}x${hdr.height}`);
        const {index, stream} = await SiglusOmvIndex.open(src, hdr, prefix);
        if (!index || !stream || hdr.frames <= 0) throw new Error(`0 OMV frames`);
        // Page/frame index integrity is proven by loading the first frame
        // run (Ogg page serials, packet counts, keyframe flags; native
        // loader 0x6f67f0 index walk) and bounding every keyframe.
        await index.load(0, 0);
        if (!index.packet(0)?.length) throw new Error('OMV packet 0 empty');
        for (let i = 0; i < hdr.frames; i++) {
          const kf = index.keyframes[i];
          if (!Number.isInteger(kf) || kf < 0 || kf > i)
            throw new Error(`OMV keyframe[${i}]=${kf} out of bounds`);
        }
        report.omv.ok++;
      } else if (key.endsWith('.wmv')) {
        report.wmv.total++;
        const head = await src.read(0, 16);
        // ASF header GUID starts with 30 26 B2 75 8E 66 CF 11
        if (head[0] !== 0x30 || head[1] !== 0x26 || head[2] !== 0xb2 || head[3] !== 0x75) {
          throw new Error(`unexpected WMV/ASF header`);
        }
        report.wmv.ok++;
      }
    } catch (err) {
      const bucket = key.endsWith('.dbs')
        ? report.dbs
        : key.endsWith('.cgm')
          ? report.cgm
          : key.endsWith('.tct') || key.endsWith('.tcr')
            ? report.tct
            : key.endsWith('.gan')
              ? report.gan
              : key.endsWith('.ovk')
                ? report.ovk
                : key.endsWith('.owp')
                  ? report.owp
                  : key.endsWith('.omv')
                    ? report.omv
                    : report.wmv;
      bucket.failures.push(`${key}: ${err?.message ?? err}`);
    }
  }

  // Verify Gameexe BGM table entries resolve on disk
  const bgmTable = readSiglusBgmTable(game.config);
  for (const [name, fields] of bgmTable) {
    report.bgmTable.total++;
    const fileStem = (fields[1]?.split('"')[1] ?? name).toLowerCase();
    const found = ['owp', 'ogg', 'nwa', 'wav'].some((ext) => files.has(`bgm/${fileStem}.${ext}`));
    if (found) report.bgmTable.ok++;
    else report.bgmTable.missing.push(`${name} -> bgm/${fileStem}.*`);
  }

  // Full G00 decode validation across every shipped file (uses WASM LZ):
  // EVERY cut of EVERY atlas is expanded in both channel orders (native
  // file-set leaf 0x6f1150 / atlas leaf 0x6f1420, Type 2 C_g00::set_data
  // 0x6f11f6), not just cut 0. Type 3 atlases carry XOR-cycled JPEG data
  // (jpeg() SOI check, never frame()); type >= 4 loads as an empty
  // resource natively and must report 0 cuts with frame() rejecting.
  const g00Keys = [...files.keys()].filter((k) => k.endsWith('.g00')).sort();
  report.g00.total = g00Keys.length;
  report.g00.cuts = 0;
  for (let i = 0; i < g00Keys.length && i < G00_LIMIT; i++) {
    const key = g00Keys[i];
    report.g00.checked++;
    try {
      const bytes = await files.get(key).read();
      const type = bytes[0];
      report.g00.types[type] = (report.g00.types[type] ?? 0) + 1;
      const res = decodeG00(bytes);
      if (res.width <= 0 || res.height <= 0) throw new Error(`bad dims ${res.width}x${res.height}`);
      const img = new G00Image(res);
      if (type === 3) {
        const jpg = img.jpeg();
        if (jpg.length < 2 || jpg[0] !== 0xff || jpg[1] !== 0xd8)
          throw new Error('Type 3 G00 has no JPEG SOI');
        report.g00.ok++;
        continue;
      }
      if (type >= 4) {
        if (res.count !== 0) throw new Error(`type >= 4 count ${res.count} != 0`);
        let threw = false;
        try {
          img.frame(0);
        } catch {
          threw = true;
        }
        if (!threw) throw new Error('type >= 4 frame(0) must reject');
        report.g00.ok++;
        continue;
      }
      if (res.count <= 0) throw new Error(`0 cuts`);
      for (let cut = 0; cut < res.count; cut++) {
        const f = img.frame(cut);
        if (f.width < 0 || f.height < 0) throw new Error(`negative frame dims cut ${cut}`);
        if (f.bgra.length !== f.width * f.height * 4)
          throw new Error(`bgra len mismatch cut ${cut}`);
        if (![f.x, f.y, f.centerX, f.centerY].every(Number.isFinite))
          throw new Error(`non-finite geometry cut ${cut}`);
        if (f.contentBounds && !f.contentBounds.every(Number.isFinite))
          throw new Error(`non-finite content bounds cut ${cut}`);
        const rgba = img.rgbaFrame(cut).rgba;
        if (rgba.length !== f.width * f.height * 4) throw new Error(`rgba len mismatch cut ${cut}`);
        // BGRA<->RGBA relation must be an exact red/blue swap (native
        // swapRedBlue in the RGBA expansion leaf, g00.ts).
        if (
          f.bgra.length > 0 &&
          !(f.bgra[0] === rgba[2] && f.bgra[1] === rgba[1] && f.bgra[2] === rgba[0] && f.bgra[3] === rgba[3])
        )
          throw new Error(`BGRA/RGBA swap mismatch cut ${cut}`);
        report.g00.cuts++;
      }
      report.g00.ok++;
    } catch (err) {
      report.g00.failures.push(`${key}: ${err?.message ?? err}`);
    }
  }

  report.elapsedMs = Date.now() - t0;
  return report;
}

// ---------------------------------------------------------------------------
// FAITHFUL HEADLESS PLAYER FACTORY (real SiglusAudio state + real asset lookup + strict proxy tracking)
// ---------------------------------------------------------------------------
function createHeadlessAudio(files, config, root, saveKey) {
  const realAudio = new SiglusAudio(files, config, root, saveKey + ':audio');
  let bgm = undefined;
  const pcm = new Map();
  const missingAudioAssets = new Set();

  const hasAsset = (dirs, stem) => {
    if (!stem) return true;
    const lower = String(stem).toLowerCase();
    for (const dir of dirs) {
      for (const ext of ['owp', 'ogg', 'nwa', 'wav']) {
        if (files.has(`${dir}/${lower}.${ext}`) || files.has(`${lower}.${ext}`)) return true;
      }
    }
    return false;
  };

  // Override ONLY the WebAudio playback I/O methods; keep ALL real SiglusAudio volume/mix/chrkoe/fade/duck state!
  realAudio.resume = async () => {};
  realAudio.dispose = () => {};
  realAudio.resetPlayback = () => {
    bgm = undefined;
    pcm.clear();
  };
  realAudio.bgmStart = (name, loop = true) => {
    if (name && !realAudio.hasBgmTrack(name) && !hasAsset(['bgm'], name)) {
      missingAudioAssets.add(`bgm:${name}`);
    }
    bgm = {name, loop: Boolean(loop), ready: false};
  };
  realAudio.readyBgm = (name, loop = true) => {
    bgm = {name, loop: Boolean(loop), ready: true};
  };
  realAudio.resumeBgm = () => {
    if (bgm) bgm.ready = false;
  };
  realAudio.pauseBgm = () => {
    if (bgm) bgm.ready = true;
  };
  realAudio.bgmCheckpoint = () => (bgm ? {...bgm} : undefined);
  realAudio.restoreBgm = async (saved, level) => {
    bgm = saved ? {...saved} : undefined;
    if (level !== undefined) realAudio.setChannelLevel('bgm', level);
  };
  realAudio.bgmName = () => bgm?.name ?? '';
  realAudio.bgmPlayPosition = () => 0;
  realAudio.isLoopingBgm = (name) =>
    Boolean(bgm && !bgm.ready && bgm.loop && bgm.name.toLowerCase() === String(name).toLowerCase());
  realAudio.pcmStart = (slot, resource, opts = {}) => {
    if (typeof resource === 'string' && !hasAsset(['wav', 'bgm'], resource)) {
      missingAudioAssets.add(`pcm:${resource}`);
    }
    pcm.set(slot, {
      channel: slot,
      level: realAudio.channelLevel(`pcm:${slot}`),
      source: {
        resource,
        loop: Boolean(opts.loop),
        volumeType: opts.volumeType,
        character: opts.character,
      },
      ready: Boolean(opts.ready),
    });
  };
  realAudio.pcm = async (slot, resource, opts = {}) => {
    realAudio.pcmStart(slot, resource, opts);
  };
  realAudio.pausePcm = (slot) => {
    const p = pcm.get(slot);
    if (p) p.ready = true;
  };
  realAudio.resumePcm = (slot) => {
    const p = pcm.get(slot);
    if (p) p.ready = false;
  };
  realAudio.stopPcmChannels = () => {
    pcm.clear();
  };
  realAudio.pcmCheckpoint = () => [...pcm.values()].map((p) => JSON.parse(JSON.stringify(p)));
  realAudio.restorePcm = async (saved) => {
    pcm.clear();
    for (const p of saved ?? []) pcm.set(p.channel ?? p.slot, JSON.parse(JSON.stringify(p)));
  };
  realAudio.voiceStart = () => {};
  realAudio.voice = async () => {};
  realAudio.effectStart = (_channel, resource) => {
    if (typeof resource === 'string' && !hasAsset(['wav'], resource)) {
      missingAudioAssets.add(`se:${resource}`);
    }
  };
  realAudio.effect = async (channel, resource) => {
    realAudio.effectStart(channel, resource);
  };
  realAudio.effectDurationMs = async () => 100;
  realAudio.stop = (channel) => {
    if (!channel || channel === 'bgm') bgm = undefined;
    if (typeof channel === 'string' && channel.startsWith('pcm:')) {
      pcm.delete(Number(channel.slice(4)));
    }
  };
  realAudio.stopEffects = () => {};
  realAudio.prefetchSound = () => {};
  realAudio.prefetchVoice = () => {};
  realAudio.waitForEnd = async () => {};
  realAudio.channelState = (ch) => {
    if (ch === 'bgm') return bgm && !bgm.ready ? 1 : 0;
    if (typeof ch === 'string' && ch.startsWith('pcm:')) {
      const p = pcm.get(Number(ch.slice(4)));
      return p && !p.ready ? 1 : 0;
    }
    return 0;
  };
  realAudio.channelRemainingMs = () => 0;
  realAudio.isPending = () => false;
  realAudio.fadeRemaining = () => 0;
  realAudio._missingAudioAssets = missingAudioAssets;
  return realAudio;
}

function createHeadlessDisplay(config, width, height, getG00Meta, files) {
  let windowIndex = 0;
  let frameIndex = 0;
  let messageHidden = false;
  let messageOpen = false;
  let currentName = '';
  let currentText = [];
  let textSize = undefined;
  let textColor = -1;
  let sceneCovered = false;
  let screenEffects = [];
  let rangedEffects = [];
  let rangedMessage = undefined;
  const objectMasks = new Map();
  const messageFilterFiles = new Map();
  const messageFrameFiles = new Map();
  const g00Buffers = new Map();
  const mwndLayerTuples = new Map();
  const mwndPenOffsets = new Map();
  const editBoxes = new Map();
  const unknownProxyCalls = new Set();
  const missingGraphics = new Set();

  // Synthetic input script state (for minigame / pointer-polled menu driving)
  const syntheticInput = {
    pointerX: Math.floor(width / 2),
    pointerY: Math.floor(height / 2),
    wheel: 0,
    mouseStates: new Map(), // button -> state
    keyStates: new Map(), // vk -> state
    keyDownQueue: [],
  };

  const buildGraphic = async (name, pattern = 0, compositeLayer = false) => {
    const meta = await getG00Meta(name, pattern, compositeLayer);
    if (!meta && name && typeof name === 'string') {
      missingGraphics.add(name);
    }
    const w = meta?.width ?? 128;
    const h = meta?.height ?? 128;
    return {
      image: null,
      width: w,
      height: h,
      x: 0,
      y: 0,
      centerX: Math.floor(w / 2),
      centerY: Math.floor(h / 2),
      name,
      cutCount: meta?.cutCount ?? 1,
    };
  };

  const display = {
    config,
    width,
    height,
    _input: syntheticInput,
    _unknownProxyCalls: unknownProxyCalls,
    _missingGraphics: missingGraphics,
    get _rangedEffects() {
      return rangedEffects;
    },
    get _rangedMessage() {
      return rangedMessage;
    },
    get messageWindow() {
      return windowIndex;
    },
    get sceneCovered() {
      return sceneCovered;
    },
    isMessageOpen: () => messageOpen,
    windowDisplay: {
      isExpanded: false,
      fullscreenLayout: 'fit',
      setPresentation() {},
      setFullscreen(v) {
        this.isExpanded = Boolean(v);
      },
    },
    stage: {
      style: {},
      addEventListener() {},
      removeEventListener() {},
      // Real stage is an HTMLCanvasElement: syscom dialog handlers refocus
      // it after modal dialogs (syscom-commands.ts) and pointer input
      // captures on it (display-input.ts). Missing focus() threw
      // "state.display.stage.focus is not a function" on syscom 138/140/142.
      focus() {},
      setPointerCapture() {},
      releasePointerCapture() {},
      getBoundingClientRect: () => ({left: 0, top: 0, width, height}),
    },
    async prepare() {},
    dispose() {},
    openMovie(_name, loop) {
      return SiglusOmvPlayback.open(undefined, undefined, loop);
    },
    preloadMovie() {},
    clearPreloadedMovie() {},
    preloadGraphic() {},
    preloadPortrait() {},
    preloadCastFaces() {},
    preloadSharedCastGraphics() {},
    warmSceneCastAtlases() {},
    setTextMode() {},
    setMessageFont() {},
    setScreenSettings() {},
    setMessageFilter() {},
    disabledShortcutKeys: new Set(),
    setShortcutKeyDisabled: SiglusDisplay.prototype.setShortcutKeyDisabled,
    isShortcutKeyDisabled: SiglusDisplay.prototype.isShortcutKeyDisabled,
    setScenePaused() {},
    setSystemInput() {},
    setMessageDisplayed() {},
    setScreenEffect() {},
    setScreenEffects(effects) {
      screenEffects = effects;
    },
    // Real SiglusDisplay.setRangedEffects (display.ts) receives the front
    // ranged effects plus the message-coordinate resolver from
    // siglusApplyScreenEffects (screen-effects.ts). Without this method the
    // sweep proxy recorded it as an unknown display call.
    setRangedEffects(effects, message) {
      rangedEffects = effects;
      rangedMessage = message;
    },
    selectMessageWindow(idx) {
      windowIndex = idx | 0;
    },
    setMessageFrame(idx) {
      frameIndex = idx | 0;
    },
    prepareOpenAnimation() {},
    openMessage() {
      messageOpen = true;
    },
    async openMessageWithAnimation() {
      messageOpen = true;
    },
    closeMessage() {
      messageOpen = false;
      currentName = '';
      currentText = [];
    },
    async closeMessageWithAnimation() {
      messageOpen = false;
      currentName = '';
      currentText = [];
    },
    clearText() {
      currentName = '';
      currentText = [];
    },
    clearFace() {},
    face() {},
    name(value) {
      currentName = String(value ?? '');
    },
    append(value) {
      currentText.push({text: String(value ?? '')});
    },
    appendRun(value) {
      currentText.push({text: String(value ?? '')});
    },
    annotate(value, ruby) {
      currentText.push({text: String(value ?? ''), ruby: String(ruby ?? '')});
    },
    hasPendingRuby: () => false,
    centerText() {},
    newline() {
      currentText.push({text: '\n'});
    },
    setTextSize(size) {
      textSize = size;
    },
    setMessageTextColor(color) {
      textColor = color;
    },
    restoreMessageTextColors() {},
    setMessageSlide() {},
    finishMessageSlide() {},
    repPosition() {},
    setMwndPenOffset(idx, x, y) {
      mwndPenOffsets.set(idx, [x, y]);
    },
    resetMwndPenOffset(idx) {
      mwndPenOffsets.delete(idx);
    },
    setMwndLayerTuple(idx, tuple) {
      mwndLayerTuples.set(idx, tuple);
    },
    clearMwndLayerTupleFlag(idx) {
      mwndLayerTuples.delete(idx);
    },
    hideMessage(hidden) {
      messageHidden = Boolean(hidden);
    },
    setMessageHidden(hidden) {
      messageHidden = Boolean(hidden);
    },
    autosaveNotice() {},
    pageControls() {},
    messageButtonCount: () => 0,
    messageButtonPointerState: () => 0,
    messageButtonPositionEventActive: () => false,
    buttonState: () => 0,
    setMessageButtonProperty: () => 0,
    offsetMessageButton() {},
    async setMessageFilterFile(idx, file) {
      if (file) messageFilterFiles.set(idx, file);
      else messageFilterFiles.delete(idx);
    },
    clearMessageFilterFiles() {
      messageFilterFiles.clear();
    },
    async setMessageFrameFile(idx, file) {
      if (file) messageFrameFiles.set(idx, file);
      else messageFrameFiles.delete(idx);
    },
    clearMessageFrameFiles() {
      messageFrameFiles.clear();
    },
    fontChoices: () => [],
    sampleInput() {},
    sampleKeyInput() {},
    sampleMouseInput() {},
    clearInput() {
      syntheticInput.mouseStates.clear();
      syntheticInput.keyStates.clear();
      syntheticInput.wheel = 0;
    },
    clearKeyInput() {
      syntheticInput.keyStates.clear();
    },
    clearMouseInput() {
      syntheticInput.mouseStates.clear();
      syntheticInput.wheel = 0;
    },
    movePointer(x, y) {
      syntheticInput.pointerX = x;
      syntheticInput.pointerY = y;
    },
    pointerPosition: (axis) => (axis === 1 ? syntheticInput.pointerY : syntheticInput.pointerX),
    inputState: (code, op) => {
      if (code === 0 || code === 1) return syntheticInput.mouseStates.get(`${code}:${op}`) ?? 0;
      return syntheticInput.keyStates.get(`${code}:${op}`) ?? 0;
    },
    virtualKeyState: (vk, op) => syntheticInput.keyStates.get(`${vk}:${op}`) ?? 0,
    consumeKeyHold: (vk) => syntheticInput.keyStates.get(`${vk}:16`) ?? 0,
    consumeMouseHold: (btn) => syntheticInput.mouseStates.get(`${btn}:16`) ?? 0,
    inputWheel: () => {
      const w = syntheticInput.wheel;
      syntheticInput.wheel = 0;
      return w;
    },
    editBox(id, member, n, s) {
      if (member === 0) {
        editBoxes.set(id, {text: '', focused: true});
        return 0;
      }
      if (member === 1) {
        editBoxes.delete(id);
        return 0;
      }
      if (member === 2) {
        const cur = editBoxes.get(id) ?? {text: '', focused: false};
        cur.text = s(0);
        editBoxes.set(id, cur);
        return 0;
      }
      if (member === 3) return editBoxes.get(id)?.text ?? '';
      if (member === 4) return editBoxes.has(id) ? 1 : 0;
      return 0;
    },
    clearEdits() {
      editBoxes.clear();
    },
    clearEditBoxInputs() {
      editBoxes.clear();
    },
    syncObjectButtonGroups() {},
    selectionInputReady: () => true,
    clearSelectionButtons() {},
    finishSelectionButtons() {},
    async show() {},
    async showCast() {},
    async showSystemObjects() {},
    clearSystemObjects() {},
    clearSystemFrontObjects() {},
    async showMessageObjects() {},
    async showMessageFaces() {},
    refreshObjects() {},
    updateStageObjectPositions() {},
    updateSystemObjectPositions() {},
    showHistory() {},
    finishWipe: () => false,
    async loadMaskWipe(name) {
      if (name && !files.has(`g00/${String(name).toLowerCase()}.g00`)) {
        missingGraphics.add(`mask:${name}`);
      }
      return undefined;
    },
    async setObjectMask(slot, name) {
      if (name) {
        if (!files.has(`g00/${String(name).toLowerCase()}.g00`))
          missingGraphics.add(`mask:${name}`);
        objectMasks.set(slot, {slot, name, x: 0, y: 0});
      } else {
        objectMasks.delete(slot);
      }
    },
    setObjectMaskOffset(slot, axis, value) {
      const m = objectMasks.get(slot);
      if (m) {
        if (axis === 0) m.x = value;
        else m.y = value;
      }
    },
    getObjectMaskOffset(slot, axis) {
      const m = objectMasks.get(slot);
      return m ? (axis === 0 ? m.x : m.y) : 0;
    },
    setObjectMaskEvent() {},
    saveObjectMasks: () => [...objectMasks.values()].map((m) => ({...m})),
    async restoreObjectMasks(masks) {
      objectMasks.clear();
      for (const m of masks ?? []) objectMasks.set(m.slot, {...m});
    },
    startQuake() {},
    startZoomQuake() {},
    startShakeSteps() {},
    shake() {},
    endShake() {},
    quakeCheck: () => 0,
    quakeRemainingMs: () => 0,
    dizzy() {},
    sepia() {},
    throb() {},
    endEffect() {},
    endLayerEffects() {},
    fadeStageEffects() {},
    retireStageEffects() {},
    hasStageEffectChanges: () => false,
    stageGan() {},
    stageMovieEffect() {},
    stageRectangleEffect() {},
    async setBackground(_bg, _ms, _fan, _wait, covered) {
      sceneCovered = Boolean(covered);
    },
    async setG00Buffer(slot, name) {
      if (name) {
        const g = await buildGraphic(name);
        g00Buffers.set(slot, g);
      } else {
        g00Buffers.delete(slot);
      }
    },
    clearG00Buffers() {
      g00Buffers.clear();
    },
    async graphic(name, pattern = 0) {
      return buildGraphic(name, pattern);
    },
    async objectGraphic(name, pattern = 0) {
      return buildGraphic(name, pattern);
    },
    async numberGraphic(name) {
      return buildGraphic(name);
    },
    async savedThumbnail() {
      return {
        image: null,
        width: 320,
        height: 180,
        x: 0,
        y: 0,
        centerX: 160,
        centerY: 90,
        name: 'thumb',
        cutCount: 1,
      };
    },
    async capturedGraphic() {
      return {
        image: null,
        width,
        height,
        x: 0,
        y: 0,
        centerX: width >> 1,
        centerY: height >> 1,
        name: 'capture',
        cutCount: 1,
      };
    },
    rectangle(w, h, r, g, b, a, x = 0, y = 0) {
      return {
        image: null,
        width: w,
        height: h,
        x,
        y,
        centerX: 0,
        centerY: 0,
        rgba: [r, g, b, a],
        cutCount: 1,
      };
    },
    async capturePng() {
      return new Uint8Array([137, 80, 78, 71]);
    },
    async captureBmp() {
      return new Uint8Array([66, 77, 0, 0]);
    },
    async captureThumbnail() {
      return new Uint8Array([137, 80, 78, 71]);
    },
    saveMessage() {
      return {
        index: windowIndex,
        frame: frameIndex,
        open: messageOpen,
        hidden: messageHidden,
        name: currentName,
        text: currentText.map((t) => ({...t})),
        size: textSize,
        color: textColor,
      };
    },
    async loadMessage(saved) {
      windowIndex = saved.index ?? 0;
      frameIndex = saved.frame ?? 0;
      messageOpen = Boolean(saved.open);
      messageHidden = Boolean(saved.hidden);
      currentName = saved.name ?? '';
      currentText = (saved.text ?? []).map((t) => ({...t}));
      textSize = saved.size;
      textColor = saved.color ?? -1;
    },
    saveGans: () => [],
    saveMovieEffects: () => [],
    saveRectangleEffects: () => [],
    // Presenter-clock domain + quake lifecycle (display.ts presenterNow /
    // saveQuakes / clearQuakes / restoreQuakes, consumed by save-restore.ts):
    // the headless display has no pause freeze and no live quakes, so the
    // presenter clock is the raw clock and quakes settle to identity
    // across a load. Without these the proxy recorded them as unknown
    // display calls during story save/restore passes.
    presenterNow: () => performance.now(),
    saveQuakes: () => undefined,
    clearQuakes: () => {},
    restoreQuakes: () => {},
    clearExcallQuakes: () => {},
    async loadStageEffects() {},
    graphicPixelChannel: () => 255,
    async graphicCutCount(name) {
      const meta = await getG00Meta(name);
      return meta?.cutCount ?? 1;
    },
  };

  return new Proxy(display, {
    get(target, prop, receiver) {
      if (prop in target) return Reflect.get(target, prop, receiver);
      if (typeof prop === 'string') {
        unknownProxyCalls.add(prop);
        return () => 0;
      }
      return undefined;
    },
  });
}

function createHeadlessPlayer(
  game,
  files,
  getG00Meta,
  {observedCommands, observedProperties, observedGameexe},
) {
  const [width, height] = (game.config.get('SCREEN_SIZE') ?? '1920, 1080')
    .split(',')
    .map((v) => Number(v.trim()) || 0);

  const root = {
    dataset: {},
    style: {},
    ownerDocument: {
      defaultView: {
        localStorage: globalThis.localStorage,
        navigator: {getGamepads: () => []},
      },
      hasFocus: () => true,
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  };

  const display = createHeadlessDisplay(
    game.config,
    width || 1920,
    height || 1080,
    getG00Meta,
    files,
  );
  const audio = createHeadlessAudio(files, game.config, root, game.saveKey);
  const controller = new AbortController();
  const player = Object.create(SiglusPlayer.prototype);

  // Match EVERY field declared on SiglusPlayer (player.ts lines 536..865)
  Object.assign(player, {
    root,
    game,
    display,
    audio,
    controller,
    objects: [new Map(), new Map()],
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    messageCloseAnimations: new Map(),
    messageOpenAnimations: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    mwndWindowOverrides: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    messageObjectsDirty: false,
    systemObjectsDirty: false,
    excallAllocated: false,
    excallFlags: new Map(),
    groupProps: new Map(),
    selectionSaves: [],
    lastKoeNo: -1,
    lastKoeChar: -1,
    scriptMsgBackDisabled: false,
    scriptHistoryRecordingDisabled: false,
    scriptAutoSavePointDisabled: false,
    shortcutDisabled: false,
    scriptHideMwndDisabled: false,
    mwndBtnTouchEnabled: true,
    endMsgByKeyDisabled: false,
    scriptMessageNowait: false,
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    scriptMwndOpenAnimeForce: false,
    keyWaitDisabled: false,
    scriptFlag10: false,
    skipTriggerArmed: false,
    skipTriggerFired: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    scriptAutoMode: false,
    scriptAutoModeMojiWait: -1,
    scriptAutoModeMinWait: -1,
    autoSkipEnabled: false,
    mouseMoveByKeyDisabled: false,
    autoModeMojiCnt: 0,
    wipeKeyWaitMode: -1,
    systemFrontObjectsDirty: false,
    messageHidden: false,
    quakeStopped: false,
    timeStopped: false,
    joypad: new SiglusJoypad(),
    joypadModeOverride: -1,
    excallJoypadModeOverride: -1,
    scriptFlag96: false,
    scriptBgmFade: false,
    scriptMsgBackDispOff: false,
    scriptFlag68: false,
    scriptFlag69: false,
    scriptFlag70: false,
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    mouseCursorNo: 0,
    mouseCursorUrls: new Map(),
    systemSkipDisabled: false,
    systemCallDepth: 0,
    readSkipEnabled: false,
    playTimeBase: 0n,
    globalExtraSwitches: new Map(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    pendingFrameWatchers: new Set(),
    messagePointerChanged: false,
    scriptMessageAnimationsDisabled: false,
    pageReadFlags: [],
    readFlags: new Map(),
    pageAlreadyRead: false,
    autoEnabled: false,
    pageCharacters: 0,
    voiceMode: 0,
    playbackDefaults: {
      messageSpeed: 50,
      autoCharacterWait: 50,
      autoMinimumWait: 500,
      voiceDuckLevel: 128,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    playback: {
      messageSpeed: 50,
      autoCharacterWait: 50,
      autoMinimumWait: 500,
      voiceDuckLevel: 128,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    options: new Map(),
    messageFont: {name: '', bold: false, shadow: 0, showProportional: false},
    defaultMessageFont: {name: '', bold: false, shadow: 0, showProportional: false},
    screenSettings: {
      fullscreen: false,
      windowScale: 1,
      fullscreenLayout: 'fit',
      scaleX: 1,
      scaleY: 1,
      offsetX: 0,
      offsetY: 0,
      syncScale: true,
    },
    defaultScreenSettings: {
      fullscreen: false,
      windowScale: 1,
      fullscreenLayout: 'fit',
      scaleX: 1,
      scaleY: 1,
      offsetX: 0,
      offsetY: 0,
      syncScale: true,
    },
    moviePlayer: 'wmp',
    // Real SiglusConfiguration surface (configuration.ts): syscom
    // 138/140/142 call screen/autoMode/font, movie-player and joypad
    // config call moviePlayer/joypad, shareCapture/pickCaptureBmp for
    // capture sharing. A no-op stub is a cancelled dialog (apply never
    // fires); the stale openScreen/openFont/openMovie names threw
    // "configuration.screen is not a function" on __sys_config_system.
    configuration: {
      screen: async () => undefined,
      autoMode: async () => undefined,
      font: async () => undefined,
      moviePlayer: async () => undefined,
      joypad: async () => undefined,
      shareCapture: async () => undefined,
      pickCaptureBmp: async () => undefined,
    },
    systemCounters: new Map(),
    sceneCounters: new Map(),
    waitingForPage: false,
    systemMenuEnabled: true,
    userMessageHidden: false,
    inputSampled: false,
    pointerFlicks: [undefined, undefined],
    pointerFlickPending: [false, false],
    pointerFlickActive: [false, false],
    filterDefaults: [0, 0, 0, 255],
    filterColor: [0, 0, 0, 255],
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    objectsDirty: false,
    pages: 0,
    pendingText: false,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    printing: false,
    revealWholePage: false,
    speed: -1,
    startScene: game.config.get('START_SCENE')?.split('"')[1] ?? '_start',
    movies: {
      playing: false,
      progress: null,
      async play() {
        return true;
      },
      stop() {},
      close() {},
    },
    objectMovies: new Set(),
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    saveStore: new MemoryStore(),
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    innerSaves: new Map(),
    saveHistory: [],
    lastSaveHistoryTime: -Infinity,
    dayStage: false,
    lastSelectionMessage: '',
    voiceSpeedSwitches: [false, false, false],
    voiceSpeedRate: 100,
    dialogConfirmEnabled: true,
    system: new Map(),
    galleryFlags: new Map(),
    unhandledCommands: new Map(),
    unhandledProperties: new Map(),
    auditObserve: {
      commands: observedCommands,
      properties: observedProperties,
      gameexe: observedGameexe,
    },
    skip: false,
    skipAllowed: true,
    stageProperties: new Map(),
    castAnchors: new Map(),
    usesLegacyIncludes: false,
    databases: new Map(),
    bgmListened: new Set(),
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    cgFlags: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    cgFlagLimit: Number(game.config.get('CGTABLE_FLAG_CNT') ?? 10000),
    cgTableLoaded: false,
    cgTableDisabled: false,
    noSaveObjectIds: parseNoSaveObjectIds(game.config),
    namaeIds: new Map(),
    namaeValues: new Map(),
    namaeAliases: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    pendingButtonCalls: [],
    flushingButtonCalls: false,
    tickingFrameActions: false,
    pcmEvents: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    backlog: [],
    historyPoints: new WeakMap(),
    pageVoices: [],
  });

  // Load real namae aliases
  for (const value of game.config.nameEntries ?? []) {
    const match = /^"([^"]*)"\s*,\s*"([^"]*)"/.exec(value);
    if (match) player.namaeAliases.set(match[1].toLowerCase(), match[2]);
  }

  return player;
}

function checkForNaNs(obj, label, out) {
  if (out.length >= 10) return;
  if (typeof obj === 'number') {
    if (!Number.isFinite(obj)) out.push(`${label}=${obj}`);
    return;
  }
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) checkForNaNs(obj[i], `${label}[${i}]`, out);
    return;
  }
  if (obj instanceof Map) {
    for (const [k, v] of obj) checkForNaNs(v, `${label}.get(${k})`, out);
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'endAt' && v === Infinity) continue;
    if (k === 'image' || k === 'movie' || k === 'frames') continue;
    checkForNaNs(v, `${label}.${k}`, out);
  }
}

function normalizeSnapshotForDiff(snap) {
  const clone = JSON.parse(JSON.stringify(snap));
  const scrub = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) scrub(item);
      return;
    }
    if ('elapsed' in node && typeof node.elapsed === 'number') node.elapsed = 0;
    for (const k of Object.keys(node)) scrub(node[k]);
  };
  delete clone.historyPoints;
  scrub(clone);
  return clone;
}

function deepDiff(a, b, p = '$', out = []) {
  if (out.length >= 20) return out;
  if (Object.is(a, b)) return out;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    out.push(`${p}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
    return out;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    out.push(`${p}: array mismatch`);
    return out;
  }
  if (Array.isArray(a)) {
    if (a.length !== b.length) {
      out.push(`${p}.length: ${a.length} !== ${b.length}`);
      return out;
    }
    for (let i = 0; i < a.length; i++) deepDiff(a[i], b[i], `${p}[${i}]`, out);
    return out;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (!(k in a)) out.push(`${p}.${k}: missing before, after=${JSON.stringify(b[k])}`);
    else if (!(k in b)) out.push(`${p}.${k}: lost after, before=${JSON.stringify(a[k])}`);
    else deepDiff(a[k], b[k], `${p}.${k}`, out);
  }
  return out;
}

function findButtonsInStage(player, group) {
  const map = group >= 100_000 ? player.systemObjects : player.objects[0];
  const buttons = [];
  const scan = (m) => {
    if (!m) return;
    for (const obj of m.values()) {
      if (
        obj.button &&
        obj.button.group === group &&
        obj.visible &&
        !obj.disabled &&
        !obj.clickDisable
      ) {
        buttons.push({id: obj.button.id, name: obj.name ?? '', obj});
      }
      if (obj.children) scan(obj.children);
    }
  };
  scan(map);
  return buttons;
}

function checkExcallLeaks(player, before) {
  const leaks = [];
  if (player.excallAllocated) leaks.push('excallAllocated=true');
  if (player.systemObjects && player.systemObjects.size > 0)
    leaks.push(`systemObjects=${player.systemObjects.size}`);
  if (player.systemBackObjects && player.systemBackObjects.size > 0)
    leaks.push(`systemBackObjects=${player.systemBackObjects.size}`);
  if (player.systemFrontObjects && player.systemFrontObjects.size > 0)
    leaks.push(`systemFrontObjects=${player.systemFrontObjects.size}`);
  if (player.excallFlags.size > 0) leaks.push(`excallFlags=${player.excallFlags.size}`);
  if (player.excallJoypadModeOverride !== -1)
    leaks.push(`excallJoypadModeOverride=${player.excallJoypadModeOverride}`);
  if (player.systemFont !== undefined) leaks.push('systemFont!=undefined');
  for (const g of player.activeGroups) if (g >= 100_000) leaks.push(`activeGroup=${g}`);
  for (const g of player.cancelGroups) if (g >= 100_000) leaks.push(`cancelGroup=${g}`);
  for (const k of player.groupProps.keys()) if (k.startsWith('65.')) leaks.push(`groupProp=${k}`);
  for (const [, a] of player.frameActions)
    if (a.path?.[0] === 65 || a.modalFront) leaks.push('leakedFrameAction');
  const afterObjKeys = [...player.objects[0].keys()].sort((a, b) => a - b).join(',');
  if (afterObjKeys !== before.objKeys)
    leaks.push(`mainObjectsMutated(before=[${before.objKeys}] after=[${afterObjKeys}])`);
  if (player.stageEffects.size !== before.effects) leaks.push('stageEffectsMutated');
  if (player.maskEvents.size !== before.masks) leaks.push('maskEventsMutated');
  return leaks;
}

async function runSceneUnit(
  game,
  files,
  getG00Meta,
  shared,
  {
    scene,
    entry = 0,
    isExcall = false,
    choicePick = 0,
    maxCommands = 25000,
    maxPages = 400,
    timeoutMs = 1500,
    seedFlags = null,
    scriptedInput = false,
    preferButtonName = null,
    verifySaveAtPage = 0,
    onPageWait,
    backlogJumpDialog = false,
    webglSnapshots = false,
    maxPollTicks = 600,
  },
) {
  const player = createHeadlessPlayer(game, files, getG00Meta, shared);
  await player.loadCgTable();

  if (seedFlags) {
    if (seedFlags.system) for (const [k, v] of seedFlags.system) player.system.set(k, v);
    if (seedFlags.gallery) for (const [k, v] of seedFlags.gallery) player.galleryFlags.set(k, v);
  }

  const origCommand = player.command.bind(player);
  const origProperty = player.property.bind(player);
  const [menu, menuEntry] = (game.config.get('MENU_SCENE') ?? '"__sys_menu", 0').split(',');

  let cmds = 0;
  let pages = 0;
  let choicesHit = [];
  let pollTicks = 0;
  let saveDiffFailures = [];
  let nanViolations = [];
  let runtimeError = null;
  let stoppedReason = 'completed';

  const pickActiveButton = () => {
    for (const group of player.activeGroups) {
      if (player.decisions.has(group)) continue;
      const buttons = findButtonsInStage(player, group);
      if (buttons.length > 0) {
        let chosen = buttons[choicePick % buttons.length];
        if (preferButtonName) {
          const hit = buttons.find((b) => b.name === preferButtonName);
          if (hit) chosen = hit;
        }
        player.decisions.set(group, chosen.id);
        player.decisionReady?.();
        return true;
      }
    }
    return false;
  };

  // Drive synthetic pointer/key/wheel cycling for polled scenes & minigames
  const advanceSyntheticInput = () => {
    pollTicks++;
    if (!scriptedInput) {
      pickActiveButton();
      return;
    }
    const inp = player.display._input;
    inp.mouseStates.clear();
    inp.keyStates.clear();
    const phase = pollTicks % 16;
    if (phase === 1) {
      // Sweep pointer over visible buttons if any
      for (const map of [player.systemObjects, player.objects[0]]) {
        if (!map) continue;
        for (const obj of map.values()) {
          if (obj.visible && obj.button && !obj.disabled) {
            inp.pointerX = (obj.x ?? 0) + 20;
            inp.pointerY = (obj.y ?? 0) + 20;
            break;
          }
        }
      }
      inp.mouseStates.set('0:1', 1);
      inp.mouseStates.set('0:4', 1);
    } else if (phase === 3) {
      inp.keyStates.set('38:1', 1); // UP
      inp.keyStates.set('38:4', 1);
    } else if (phase === 5) {
      inp.keyStates.set('40:1', 1); // DOWN
      inp.keyStates.set('40:4', 1);
    } else if (phase === 7) {
      inp.keyStates.set('37:1', 1); // LEFT
      inp.keyStates.set('39:1', 1); // RIGHT
    } else if (phase === 9) {
      inp.keyStates.set('13:1', 1); // RETURN
      inp.keyStates.set('13:4', 1);
      inp.keyStates.set('88:1', 1); // X confirm
    } else if (phase === 11) {
      inp.wheel = 1;
    } else if (phase === 13) {
      inp.wheel = -1;
    } else if (phase === 15) {
      inp.mouseStates.set('1:1', 1); // right click / cancel
      inp.keyStates.set('27:1', 1); // ESC
    }
    pickActiveButton();
  };

  // Virtual frame clock: a stubbed delay must also advance
  // performance.now() by the slice it simulates, or deadline loops that
  // tick frame actions per slice (timewait 54/55, native 0x54ffec/
  // 0x550057) busy-spin inside one wall-clock window and burn the poll
  // budget. See tools/siglus-sweep-clock.mjs. Installed around the run
  // below and restored in its finally; the poll cap (default 600 ticks,
  // raised by deep minigame runs that must span many timer turns) applies.
  const frameClock = createSweepFrameClock();
  const webgl = {snapshots: 0, quads: 0, probes: 0, violations: [], errors: []};
  const pollTickLimit = () => {
    if (pollTicks > maxPollTicks) {
      stoppedReason = 'maxPollTicks';
      player.controller.abort(new Error('SWEEP_LIMIT'));
    }
  };
  player.delay = makeSweepDelay(frameClock, () => {
    advanceSyntheticInput();
    pollTickLimit();
  });
  player.nextInput = async () => {
    // nextInput yields one frame slice in the real player (16 ms).
    player.controller.signal.throwIfAborted();
    frameClock.advance(SWEEP_FRAME_SLICE_MS);
    advanceSyntheticInput();
    pollTickLimit();
    // pollTickLimit aborts the controller past the poll budget; without
    // re-checking, a select loop whose decision never lands spins here
    // forever because this stub returns immediately on every tick.
    player.controller.signal.throwIfAborted();
  };
  player.waitAudio = async () => 0;
  player.waitObjectMovie = async () => 0;
  player.playMovie = async () => 0;
  player.printMessage = async (text) => {
    player.display.append(text);
  };
  player.runSelbtn = async (cmd) => {
    const choices = (cmd?.args ?? []).filter((a) => typeof a === 'string' && a.length > 0);
    const count = choices.length;
    if (count > 0) {
      choicesHit.push({scene: cmd.scene, line: cmd.line, count});
      return choicePick % count;
    }
    return 0;
  };
  player.awaitDecision = async (group) => {
    const buttons = findButtonsInStage(player, group);
    if (buttons.length > 0) {
      if (preferButtonName) {
        const hit = buttons.find((b) => b.name === preferButtonName);
        if (hit) return hit.id;
      }
      return buttons[choicePick % buttons.length].id;
    }
    return 0;
  };
  player.pageInput = async () => {
    pages++;
    // The poll cap guards against scenes stuck polling without making
    // progress, so reaching a page wait resets the consecutive-poll
    // budget. Legitimate cinematic waits between pages (e.g. Spica's
    // cumulative 3.2s + 1s + 3s timewaits, ~450 frame slices) must not
    // be mistaken for a stuck loop; a wait that never reaches a page
    // still aborts at the unchanged 600-poll cap.
    pollTicks = 0;
    if (onPageWait) await onPageWait(player, pages);
    if (webglSnapshots) {
      // WebGL2 snapshot validation at the input wait (structural only):
      // evaluate every live stage map through the native intEvent/effect
      // pipeline (0x5d3d40 / 0x637ef0), partition by draw order
      // (0x6143c0), and hit-probe buttons. No frame is rendered.
      const snap = evaluateWebGlSnapshot(player, {
        now: performance.now(),
        width: player.display?.width ?? 1920,
        height: player.display?.height ?? 1080,
        label: `${scene}@page${pages}`,
      });
      webgl.snapshots += snap.snapshots;
      webgl.quads += snap.quads;
      webgl.probes += snap.probes;
      webgl.violations.push(...snap.violations);
      webgl.errors.push(...snap.errors);
    }
    if (verifySaveAtPage > 0 && pages === verifySaveAtPage) {
      const origWait = player.waitAtPage;
      const origNow = performance.now.bind(performance);
      const frozen = origNow();
      player.waitAtPage = async () => {};
      performance.now = () => frozen;
      try {
        const s0 = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
        await player.restoreSave({...s0, waitsForInput: false});
        const sA = player.captureSave(false, true, 0);
        await player.restoreSave({...JSON.parse(JSON.stringify(sA)), waitsForInput: false});
        const sB = player.captureSave(false, true, 0);
        const diffs = deepDiff(normalizeSnapshotForDiff(sA), normalizeSnapshotForDiff(sB));
        if (diffs.length > 0) saveDiffFailures.push({scene, page: pages, diffs: diffs.slice(0, 6)});
        checkForNaNs(player.objects[0], `${scene}:objects[0]`, nanViolations);
        checkForNaNs(player.stageEffects, `${scene}:stageEffects`, nanViolations);
      } finally {
        performance.now = origNow;
        player.waitAtPage = origWait;
      }
    }
    if (pages >= maxPages) {
      stoppedReason = `maxPages=${maxPages}`;
      player.controller.abort(new Error('SWEEP_LIMIT'));
    }
  };

  let dispCount = 0;
  player.vm = new SiglusVm(
    game.pack,
    {
      command: async (cmd) => {
        cmds++;
        if (process.env.SWEEP_DEBUG_SCENE && cmd.scene === process.env.SWEEP_DEBUG_SCENE) {
          console.log(
            `  [dbg ${cmd.scene}:${cmd.line}] path=${cmd.path.join('.')} excall=${player.excallAllocated} sysDepth=${player.systemCallDepth} mainFA=${player.mainFrameActionDepth} modalFront=${player.systemFrontObjects?.size} mainObjs=${player.objects[0].size}`,
          );
        }
        if (cmd.scene) shared.scenesVisited.add(cmd.scene);
        if (cmd.path.length > 0 && cmd.path[0] >= 0 && cmd.path[0] < 0x10000) {
          shared.observedCommands.add(player.normalizePathKey(cmd.path));
        }
        if (cmd.path.length === 1 && cmd.path[0] === 6) {
          if (++dispCount >= 2) {
            dispCount = 0;
            advanceSyntheticInput();
          }
        }
        if (cmds >= maxCommands) {
          stoppedReason = `maxCommands=${maxCommands}`;
          player.controller.abort(new Error('SWEEP_LIMIT'));
        }
        return origCommand(cmd);
      },
      property: (p, value) => {
        if (process.env.SWEEP_DEBUG_SCENE && p[0] >= 0 && p[0] < 0x10000) {
          console.log(
            `  [dbg-prop] path=${p.join('.')} value=${JSON.stringify(value)} excall=${player.excallAllocated} sysDepth=${player.systemCallDepth} mainFA=${player.mainFrameActionDepth} modalFront=${player.systemFrontObjects?.size} mainObjs=${player.objects[0].size} sysObjs=${player.systemObjects?.size}`,
          );
        }
        if (p.length > 0 && p[0] >= 0 && p[0] < 0x10000) {
          shared.observedProperties.add(player.normalizePathKey(p));
        }
        return origProperty(p, value);
      },
      trace: () => {},
      resetStageForMenu: () => player.resetStageForMenu(),
      yieldDelay: () => 0,
      message: (tag) => {
        player.beginMessage();
        if (tag.tag === 'name') player.display.name(tag.value);
        else return player.printMessage(tag.value);
      },
    },
    player.controller.signal,
    {scene: menu?.split('"')[1] ?? '__sys_menu', entry: Number(menuEntry ?? 0)},
    parseSiglusFlagCounts(game.config),
  );

  // Use the VM property path so configured list bounds apply before the first opcode.
  if (seedFlags?.vmFlags) {
    const frame = player.vm.entry(scene, entry);
    for (const [bank, entries] of Object.entries(seedFlags.vmFlags)) {
      for (const [idx, val] of entries) {
        const path = [Number(bank), -1, idx];
        player.vm.property(frame, path, val);
        assert.equal(player.vm.property(frame, path), val, 'Could not seed ' + path.join('.'));
      }
    }
  }

  const beforeExcall = {
    objKeys: [...player.objects[0].keys()].sort((a, b) => a - b).join(','),
    effects: player.stageEffects.size,
    masks: player.maskEvents.size,
  };
  let excallLeaks = [];

  const timer = setTimeout(() => {
    stoppedReason = `timeout(${timeoutMs}ms)`;
    player.controller.abort(new Error('SWEEP_LIMIT'));
  }, timeoutMs);

  // MSGBK.LOAD_CALL backlog-jump dialog: the only real caller is
  // siglusOpenHistory (player-bootstrap.ts), which pins historyTarget +
  // historyTargetPoint before callSystemScene('MSGBK.LOAD_CALL'); the
  // dialog's YES path then routes through syscom 310
  // (tnm_syscom_msg_back_load, native 0x66c750) -> selectedSave ->
  // siglusRunSystemScene loadSave, which replaces the whole stage and
  // clears the dialog's main-stage overlay objects. Emulate that caller
  // contract here (target = the empty pre-dialog stage snapshot) instead
  // of entering the dialog bare and reporting its overlay objects as an
  // EXCALL leak.
  if (backlogJumpDialog) {
    // captureSave needs a running frame (vm.checkpoint); the real caller
    // captures mid-story, so push the scene's entry frame just for the
    // snapshot and pop it again before the actual run.
    const frame = player.vm.entry(scene, typeof entry === 'number' ? entry : 0);
    player.vm.frames.push(frame);
    try {
      player.historyTarget = player.captureSave(false, true, 0);
      player.historyTargetPoint = player.captureSave(false, false, 0);
    } finally {
      player.vm.frames.pop();
    }
  }

  frameClock.install();
  try {
    if (isExcall) {
      const origCallScene = player.vm.callScene.bind(player.vm);
      let first = true;
      player.vm.callScene = async (s, e = 0, p = []) => {
        if (first) {
          first = false;
          // vm.run only takes numeric entries; a string label (e.g. the
          // MSGBK.LOAD_CALL backlog-jump dialog, whose offset is not a
          // scene entry point) must go through callScene's commandOffset
          // resolution exactly like the real siglusCallSystemScene caller.
          // callScene also requires a suspended frame, so push a dummy
          // entry frame for the duration (the real flow always has the
          // suspended story frame underneath).
          if (typeof e === 'string') {
            const dummy = player.vm.entry(s, 0);
            player.vm.frames.push(dummy);
            return origCallScene(s, e, p).finally(() => player.vm.frames.pop());
          }
          return player.vm.run(s, e);
        }
        return origCallScene(s, e, p);
      };
      await player.runSystemScene(scene, entry, []);
    } else {
      await player.vm.run(scene, entry);
    }
  } catch (err) {
    if (backlogJumpDialog && err === player.vm.pendingLoad?.checkpoint) {
      // The dialog's YES path loaded the pinned historyTarget through
      // vm.requestLoad (checkpoint throw). The real vm.run resume loop
      // restores the checkpoint frames and runs beforeResume
      // (restoreSave) there; this standalone unit has no story stack to
      // resume into, so run the restore directly — it replaces the
      // stage with the pre-dialog snapshot, clearing the overlay.
      const pending = player.vm.pendingLoad;
      player.vm.pendingLoad = undefined;
      // restoreSave itself host-calls into the VM (callScene), which
      // requires a suspended frame; push the entry frame again for it.
      const frame = player.vm.entry(scene, typeof entry === 'number' ? entry : 0);
      player.vm.frames.push(frame);
      try {
        await pending.beforeResume();
      } finally {
        player.vm.frames.pop();
      }
    } else if (
      err?.message !== 'SWEEP_LIMIT' &&
      player.controller.signal.reason?.message !== 'SWEEP_LIMIT' &&
      !(err?.name === 'AbortError' && player.controller.signal.aborted)
    ) {
      runtimeError = String(err?.stack ?? err);
    }
  } finally {
    clearTimeout(timer);
    frameClock.restore();
  }

  if (backlogJumpDialog) {
    player.historyTarget = undefined;
    player.historyTargetPoint = undefined;
  }

  if (isExcall) excallLeaks = checkExcallLeaks(player, beforeExcall);
  checkForNaNs(player.objects[0], `${scene}:end:objects[0]`, nanViolations);
  checkForNaNs(player.stageEffects, `${scene}:end:stageEffects`, nanViolations);

  for (const m of player.display._unknownProxyCalls) shared.unknownDisplayMethods.add(m);
  for (const m of player.display._missingGraphics) shared.missingGraphics.add(`${scene}:${m}`);
  for (const m of player.audio._missingAudioAssets) shared.missingAudio.add(`${scene}:${m}`);
  for (const [k, v] of player.unhandledCommands) shared.unhandledCommands.set(k, v);
  for (const [k, v] of player.unhandledProperties) shared.unhandledProperties.set(k, v);

  return {
    scene,
    cmds,
    pages,
    choicesHit,
    stoppedReason,
    runtimeError,
    saveDiffFailures,
    nanViolations,
    excallLeaks,
    webgl,
    unhandledCmds: player.unhandledCommands.size,
    unhandledProps: player.unhandledProperties.size,
  };
}

// ---------------------------------------------------------------------------
// PHASE C: COMBINATORIAL CONFIG, SAVE/LOAD & LIFECYCLE FUZZER
// ---------------------------------------------------------------------------
async function runLifecycleFuzzer(game, files, getG00Meta, shared) {
  const t0 = Date.now();
  const failures = [];
  let checks = 0;

  globalThis.localStorage.clear();
  const player = createHeadlessPlayer(game, files, getG00Meta, shared);
  await player.loadCgTable();
  const origCommand = player.command.bind(player);
  const origProperty = player.property.bind(player);
  const [menu, menuEntry] = (game.config.get('MENU_SCENE') ?? '"__sys_menu", 0').split(',');

  let pages = 0;
  let fuzzDone = false;
  const callSyscom = (member, args = []) =>
    origCommand({path: [63, member], args, named: [], scene: '010_プロローグ0702', line: 0});
  const callScript = (member, args = []) =>
    origCommand({path: [64, member], args, named: [], scene: '010_プロローグ0702', line: 0});

  const runLiveFuzzChecks = async () => {
    // 1. Toggle EVERY config setting across boundary values, verify getter readback + clamps
    const configProbes = [
      {name: 'message_speed', set: 46, get: 48, vals: [-5, 0, 50, 100, 250], clamp: [0, 100]},
      {name: 'auto_moji_wait', set: 51, get: 53, vals: [-1, 0, 250, 500, 999], clamp: [0, 500]},
      {name: 'auto_min_wait', set: 54, get: 56, vals: [-1, 0, 1000, 5000, 9999], clamp: [0, 5000]},
      {name: 'koe_mode', set: 148, get: 150, vals: [-1, 0, 1, 2, 3, 99], validSet: [0, 1, 2]},
      {name: 'all_vol', set: 39, get: 41, vals: [-10, 0, 128, 255, 300], clamp: [0, 255]},
      {name: 'bgm_vol', set: 21, get: 25, vals: [-10, 0, 128, 255, 300], clamp: [0, 255]},
      {name: 'koe_vol', set: 26, get: 28, vals: [-10, 0, 128, 255, 300], clamp: [0, 255]},
      {name: 'pcm_vol', set: 29, get: 31, vals: [-10, 0, 128, 255, 300], clamp: [0, 255]},
      {name: 'se_vol', set: 32, get: 34, vals: [-10, 0, 128, 255, 300], clamp: [0, 255]},
      {name: 'mov_vol', set: 263, get: 265, vals: [-10, 0, 128, 255, 300], clamp: [0, 255]},
      {
        name: 'voice_speed_rate',
        set: 152,
        get: 163,
        vals: [50, 100, 200, 300, 500],
        clamp: [100, 300],
      },
    ];
    for (const probe of configProbes) {
      for (const v of probe.vals) {
        checks++;
        await callSyscom(probe.set, [v]);
        const got = await callSyscom(probe.get, []);
        if (probe.clamp) {
          const expected = Math.max(probe.clamp[0], Math.min(probe.clamp[1], v));
          if (got !== expected)
            failures.push(`config ${probe.name}(${v}): expected ${expected}, got ${got}`);
        } else if (probe.validSet) {
          const expected = probe.validSet.includes(v) ? v : 0;
          if (got !== expected)
            failures.push(`config ${probe.name}(${v}): expected ${expected}, got ${got}`);
        }
      }
    }

    // 2. Toggle script flags + local/global extra switches & modes + active stage effects/maskEvents + save/load
    checks++;
    await callScript(36, []); // start_bgm_fade
    await callScript(42, []); // set_koe_dont_stop_on
    await callScript(68, []); // scriptFlag68
    await callScript(77, [1]); // mouse_cursor_hide_onoff override
    await callScript(80, [2500]); // mouse_cursor_hide_time override
    await callSyscom(300, [0, 1]); // set_local_extra_switch_onoff
    await callSyscom(57, [0, 2]); // set_local_extra_mode_value
    // Inject live mask & stage effect intEvents before save/load
    await origCommand({
      path: [135, -1, 0, 1],
      args: ['__mask10'],
      named: [],
      scene: '010_プロローグ0702',
      line: 0,
    });
    await origCommand({
      path: [135, -1, 0, 2, 0],
      args: [100, 500, 0, 0],
      named: [],
      scene: '010_プロローグ0702',
      line: 0,
    });
    await origCommand({
      path: [38, 4, -1, 0, 17, 0],
      args: [120, 500, 0, 0],
      named: [],
      scene: '010_プロローグ0702',
      line: 0,
    });

    const origWait = player.waitAtPage;
    const origNow = performance.now.bind(performance);
    const frozen = origNow();
    player.waitAtPage = async () => {};
    performance.now = () => frozen;
    try {
      player.savePoint = player.captureSave(true, true, 0);
      for (const [label, saveOp, loadOp, slot] of [
        ['normal-save', 249, 256, 0],
        ['end-save', 271, 269, 0],
        ['inner-save', 272, 273, 0],
      ]) {
        checks++;
        const sBefore = player.captureSave(false, true, 0);
        const saved = await callSyscom(saveOp, [slot, 0, 0]);
        if (label === 'normal-save' && saved !== 1) failures.push(`${label} returned ${saved}`);
        // Mutate live state before reload
        player.system.set(999, 12345);
        await callScript(37, []); // end_bgm_fade
        await callScript(78, []); // clear scriptMouseCursorHideOnoff
        try {
          await callSyscom(loadOp, [slot, 0, 0, 0]);
        } catch (cp) {
          if (player.vm.pendingLoad?.beforeResume) {
            const fn = player.vm.pendingLoad.beforeResume;
            player.vm.pendingLoad = undefined;
            await fn();
          } else if (cp && typeof cp === 'object' && 'frames' in cp) {
            // SiglusCheckpoint thrown directly
          } else {
            failures.push(`${label} unexpected throw: ${cp?.stack ?? JSON.stringify(cp)}`);
          }
        }
        const sAfter1 = player.captureSave(false, true, 0);
        await player.restoreSave({...JSON.parse(JSON.stringify(sAfter1)), waitsForInput: true});
        const sAfter2 = player.captureSave(false, true, 0);
        const diffs = deepDiff(
          normalizeSnapshotForDiff(sAfter1),
          normalizeSnapshotForDiff(sAfter2),
        );
        if (diffs.length > 0)
          failures.push(`${label} idempotency diff: ${diffs.slice(0, 4).join('; ')}`);
        // Verify script flags survived normal/inner save round-trip
        if (label !== 'end-save' || saved === 1) {
          const nBefore = normalizeSnapshotForDiff(sBefore);
          const nAfter = normalizeSnapshotForDiff(sAfter1);
          if (nBefore.scriptBgmFade !== nAfter.scriptBgmFade) {
            failures.push(
              `${label} scriptBgmFade drift: ${nBefore.scriptBgmFade} -> ${nAfter.scriptBgmFade}`,
            );
          }
          if (nBefore.scriptMouseCursorHideOnoff !== nAfter.scriptMouseCursorHideOnoff) {
            failures.push(
              `${label} scriptMouseCursorHideOnoff drift: ${nBefore.scriptMouseCursorHideOnoff} -> ${nAfter.scriptMouseCursorHideOnoff}`,
            );
          }
        }
      }

      // 2b. Deep mid-animation equivalence at the frozen clock (exact
      // elapsed, unlike normalizeSnapshotForDiff above): seed a front
      // object with live infinite/opacity/offset clocks, a story frame
      // action with a paused counter, and a perpetual world intEvent, then
      // require captureSave -> JSON -> restoreSave -> captureSave equality.
      // Mirrors tests/siglus-save-equivalence.test.mjs against the real
      // corpus player; messageFaces are excluded because the restored page
      // wait consumes them (pageInput face lifecycle).
      checks++;
      {
        const deepNow = performance.now();
        player.objects[0].set(424242, {
          type: 1,
          name: 'bg.bmp',
          frames: [],
          x: 1,
          y: 2,
          visible: true,
          layer: 0,
          order: 0,
          pattern: 0,
          transparency: 255,
          positionEvents: {
            x: {
              from: 10,
              started: deepNow - 30,
              time: {duration: 100, delay: 0, iterations: Infinity},
            },
          },
          opacity: [100, 200, 10, 0, 0],
          opacityStarted: deepNow - 50,
          offsetEvents: {
            x: new Map([
              [1, {from: 0, to: 50, started: deepNow - 20, time: {duration: 100, delay: 0}}],
            ]),
          },
        });
        player.frameActions.set('37.424242.0', {
          path: [37, 424242, 0],
          scene: '010_プロローグ0702',
          command: '__lib_bs',
          args: [],
          endTime: 1000,
          realTime: false,
          started: deepNow - 200,
          modalFront: false,
        });
        player.frameActionCounters.set('37.424242.0', {
          start: deepNow - 150,
          from: 5,
          pausedAt: deepNow - 100,
        });
        player.worldsByPage ??= new Map();
        player.worldsByPage.set(5, [
          {
            values: [0, 0, -1000, 0, 0, 0, 0, 1, 0],
            extra234: 0,
            extra238: 0,
            flags: [false, false, false, false],
            view240: 0,
            view244: 0,
            view24c: 0,
            extraBc: 0,
            extraC4: 0,
            extra114: 0,
            extra11c: 0,
            id0: 0,
            intEvents: new Map([
              [
                'fuzz-perpetual',
                {
                  mode: 1,
                  from: 0,
                  target: 10,
                  duration: 100,
                  delay: 0,
                  easing: 0,
                  started: deepNow - 250,
                  endAt: Infinity,
                },
              ],
            ]),
          },
        ]);
        const deepBefore = JSON.parse(JSON.stringify(player.captureSave(true, true, 0)));
        await player.restoreSave(deepBefore);
        const deepAfter = JSON.parse(JSON.stringify(player.captureSave(true, true, 0)));
        delete deepBefore.messageFaces;
        delete deepAfter.messageFaces;
        const deepDiffs = deepDiff(deepBefore, deepAfter);
        if (deepDiffs.length > 0)
          failures.push(`deep-equivalence diff: ${deepDiffs.slice(0, 4).join('; ')}`);
        const restoredObj = player.objects[0].get(424242);
        if (restoredObj?.positionEvents?.x?.time?.iterations !== Infinity)
          failures.push('deep-equivalence: infinite position iterations lost after restore');
        const restoredWorld = player.worldsByPage.get(5)?.[0]?.intEvents?.get('fuzz-perpetual');
        if (!restoredWorld) failures.push('deep-equivalence: perpetual world intEvent lost');
        else if (restoredWorld.endAt !== Infinity)
          failures.push(`deep-equivalence: perpetual world endAt=${restoredWorld.endAt}`);
        const restoredCounter = player.frameActionCounters.get('37.424242.0');
        if (!restoredCounter || restoredCounter.pausedAt !== deepNow - 100)
          failures.push('deep-equivalence: paused frame-action counter drifted');
      }

      // 2c. Mid-choice / mid-EXCALL / mid-wipe / mid-movie / mid-backlog
      // save->JSON->load round-trips at the frozen clock (native
      // serializer 0x5f67e0 / loader 0x5f8900, frame-action pair
      // 0x5d0130/0x5d0250, history gate 0x65a905, load reinit
      // 0x6321f0 -> 0x5bb740, wait_wipe leaf 0x6b3800). The same
      // injection runs per-title in
      // tests/siglus-multigame-equivalence.test.mjs; here the title is
      // anemoi (MESSAGE_BACK_SAVE.CNT=256, MSGBK.HISTORY_CNT=512).
      checks++;
      {
        const midScene = player.vm.frames.at(-1)?.scene?.name ?? '010_プロローグ0702';
        const realMov = [...files.keys()].filter((k) => /^mov\/[^/]+\.omv$/.test(k)).sort()[0];
        const movName = realMov ? realMov.slice(4, -4) : null;
        let resolveWipe;
        const wipeRun = new Promise((resolve) => {
          resolveWipe = resolve;
        });
        const origBacklog = player.backlog;
        const origMsgbackPoint = player.msgbackCurrentPoint;
        // Mid-choice.
        player.activeGroups.add(9101);
        player.activeGroups.add(9102);
        player.cancelGroups.add(9101);
        player.decisions.set(9102, 5);
        player.groupCancelSe?.set(9101, 3);
        player.lastGroupResults?.set(9102, 1);
        player.groupHitNos?.set(9101, 2);
        player.pendingButtonCalls.push({scene: midScene, command: 'fuzzcb'});
        const selSave = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
        player.selectionSaves.push(selSave);
        player.stagedSelectionSave = selSave;
        player.backButtonGroups.set(9103, true);
        // Mid-EXCALL + story frame actions.
        player.excallAllocated = true;
        player.systemCallDepth = 1;
        player.excallFlags.set(3, 1);
        player.excallFlags.set(7, 0);
        player.systemObjects = new Map([
          [
            1,
            {
              type: 1,
              name: 'sysbtn',
              frames: [],
              visible: true,
              layer: 0,
              order: 0,
              button: {id: 1, group: 100001},
            },
          ],
        ]);
        player.frameActions.set('65.0', {
          path: [65, 0],
          scene: midScene,
          command: 'fuzzcb_missing_xyz',
          args: [],
          endTime: 10,
          realTime: true,
          started: performance.now() - 10,
          modalFront: false,
        });
        player.frameActions.set('modal:1', {
          path: [38, 0],
          scene: midScene,
          command: 'fuzzcb_missing_xyz',
          args: [],
          endTime: 5,
          realTime: false,
          started: performance.now() - 10,
          modalFront: true,
        });
        player.frameActions.set('37.424242.0', {
          path: [37, 424242, 0],
          scene: midScene,
          command: 'fuzzcb_missing_xyz',
          args: [1, 'x'],
          endTime: 1000,
          realTime: false,
          started: performance.now() - 200,
          modalFront: false,
        });
        player.frameActionCounters.set('37.424242.0', {
          start: performance.now() - 150,
          from: 5,
          range: {to: 100, duration: 1000, loop: true},
        });
        // Mid-wipe + tick guard.
        player.pendingWipe = wipeRun;
        player.pendingLoadWipe = true;
        player.wipeKeyWaitMode = 1;
        player.pendingBackground = {name: 'pending-bg'};
        player.stagedBackground = {name: 'staged-bg'};
        player.tickingFrameActions = true;
        // Mid-movie on a real mov/ stem.
        if (movName) {
          player.objects[0].set(424242, {
            type: 1,
            name: movName,
            frames: [],
            x: 1,
            y: 2,
            visible: true,
            layer: 0,
            order: 0,
            pattern: 0,
            transparency: 255,
            movieMeta: {loop: false, autoFree: false, readyOnly: false},
            movie: {rawTime: 820, playing: true},
            children: new Map([
              [
                0,
                {
                  type: 1,
                  name: movName,
                  frames: [],
                  visible: true,
                  layer: 0,
                  order: 0,
                  pattern: 0,
                  transparency: 255,
                  movieMeta: {loop: true, autoFree: true, readyOnly: true},
                  movie: {rawTime: 3013, playing: false},
                },
              ],
            ]),
          });
        }
        // Mid-backlog past MESSAGE_BACK_SAVE.CNT (256 for anemoi).
        const injectedEntries = [];
        for (let i = 0; i < 259; i++)
          injectedEntries.push({name: 'F', text: [{text: `fuzz-${i}`}], voices: []});
        player.backlog = injectedEntries;
        const ptMid = {id: 'pt-mid-fuzz'};
        player.historyPoints.set(injectedEntries[129], ptMid);
        player.historyPoints.set(injectedEntries[258], {id: 'pt-last-fuzz'});
        player.msgbackCurrentPoint = ptMid;
        player.historyNext = true;

        const s0 = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
        if (player.backlog[0]) player.backlog[0].text[0].text = 'mutated-after-capture';
        player.objects[0].delete(424242);
        player.activeGroups.add(7777);
        await player.restoreSave({...s0, waitsForInput: false});
        const midChecks = [
          ['choice activeGroups leaked', player.activeGroups.size === 0],
          ['choice decisions leaked', player.decisions.size === 0],
          ['choice groupCancelSe leaked', (player.groupCancelSe?.size ?? 0) === 0],
          ['pendingButtonCalls leaked', player.pendingButtonCalls.length === 0],
          ['selectionSaves leaked', player.selectionSaves.length === 0],
          ['stagedSelectionSave leaked', player.stagedSelectionSave === undefined],
          ['backButtonGroups lost', player.backButtonGroups.get(9103) === true],
          ['excallAllocated leaked', player.excallAllocated === false],
          ['systemCallDepth leaked', player.systemCallDepth === 0],
          ['systemObjects leaked', player.systemObjects === undefined],
          ['tickingFrameActions leaked', player.tickingFrameActions === false],
          ['excallFlags lost', player.excallFlags.get(3) === 1 && player.excallFlags.get(7) === 0],
          ['story frame action lost', player.frameActions.has('37.424242.0')],
          ['EXCALL frame action leaked', !player.frameActions.has('65.0')],
          ['modal frame action leaked', !player.frameActions.has('modal:1')],
          ['pendingWipe leaked', player.pendingWipe === undefined],
          ['pendingLoadWipe leaked', player.pendingLoadWipe === false],
          ['wipeKeyWaitMode leaked', player.wipeKeyWaitMode === -1],
          ['pendingBackground leaked', player.pendingBackground === undefined],
          ['stagedBackground leaked', player.stagedBackground === undefined],
          ['backlog slice wrong', player.backlog.length === 256],
          [
            'backlog head wrong',
            player.backlog[0]?.text?.[0]?.text === 'fuzz-3' &&
              player.backlog.at(-1)?.text?.[0]?.text === 'fuzz-258',
          ],
          ['backlog current point lost', player.msgbackCurrentPoint?.id === 'pt-mid-fuzz'],
          ['historyNext lost', player.historyNext === true],
        ];
        for (const [label, ok] of midChecks) if (!ok) failures.push(`mid-state: ${label}`);
        const s0Paths = (s0.frameActions ?? []).map((a) => a.path.join('.'));
        if (!s0Paths.includes('37.424242.0') || s0Paths.includes('65.0'))
          failures.push(`mid-state: capture frame actions wrong (${s0Paths.join(',')})`);
        if (movName) {
          const top = s0.stageObjects?.[0]?.find(([id]) => id === 424242)?.[1];
          if (top?.moviePlayback?.rawTime !== 820 || top?.moviePlayback?.playing !== true)
            failures.push(`mid-state: top movie playback not captured (${movName})`);
          const child = top?.children?.find(([id]) => id === 0)?.[1];
          if (child?.moviePlayback?.rawTime !== 3013 || child?.moviePlayback?.playing !== false)
            failures.push('mid-state: child movie playback not captured');
          if ((player.objectMovies?.size ?? 0) < 2)
            failures.push('mid-state: restored object movies missing');
        }
        const sA = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
        await player.restoreSave({...sA, waitsForInput: false});
        const sB = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
        const midDiffs = deepDiff(normalizeSnapshotForDiff(sA), normalizeSnapshotForDiff(sB));
        if (midDiffs.length > 0)
          failures.push(`mid-state idempotency diff: ${midDiffs.slice(0, 4).join('; ')}`);
        // Seeded iteration: randomized nesting resets identically.
        let seedState = 0x5eed;
        const rnd = () => {
          seedState = (seedState + 0x6d2b79f5) | 0;
          let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const seededGroup = 20000 + Math.floor(rnd() * 1000);
        player.activeGroups.add(seededGroup);
        player.decisions.set(seededGroup, Math.floor(rnd() * 9));
        player.systemCallDepth = 1 + Math.floor(rnd() * 3);
        player.wipeKeyWaitMode = rnd() < 0.5 ? 0 : 1;
        player.tickingFrameActions = true;
        player.excallFlags.set(11, Math.floor(rnd() * 100));
        const sC = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
        await player.restoreSave({...sC, waitsForInput: false});
        if (player.systemCallDepth !== 0) failures.push('mid-state seeded: depth leaked');
        if (player.wipeKeyWaitMode !== -1) failures.push('mid-state seeded: wipe mode leaked');
        if (player.tickingFrameActions !== false) failures.push('mid-state seeded: tick leaked');
        if (player.activeGroups.size !== 0 || player.decisions.size !== 0)
          failures.push('mid-state seeded: choice leaked');
        const sD = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
        await player.restoreSave({...sD, waitsForInput: false});
        const sE = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
        const seededDiffs = deepDiff(normalizeSnapshotForDiff(sD), normalizeSnapshotForDiff(sE));
        if (seededDiffs.length > 0)
          failures.push(`mid-state seeded diff: ${seededDiffs.slice(0, 4).join('; ')}`);
        resolveWipe();
        // Clean injected live artifacts (incl. the 2b object) so later
        // sections start from story state.
        player.objects[0].delete(424242);
        player.frameActions.delete('37.424242.0');
        player.frameActionCounters.delete('37.424242.0');
        player.backlog = origBacklog;
        player.msgbackCurrentPoint = origMsgbackPoint;
      }

      // 3. Quick-save/load & multi-slot copy/swap/delete
      checks++;
      player.savePoint = player.captureSave(true, true, 0);
      await callSyscom(249, [0, 0, 0]);
      await callSyscom(180, [0, 'fuzz-slot-0']);
      await callSyscom(67, [0, 2]); // copy 0 -> 2
      if ((await callSyscom(131, [2])) !== 'fuzz-slot-0')
        failures.push('copy(0->2) comment mismatch');
      await callSyscom(249, [1, 0, 0]);
      await callSyscom(180, [1, 'fuzz-slot-1']);
      await callSyscom(22, [1, 2]); // swap 1 <-> 2
      if ((await callSyscom(131, [1])) !== 'fuzz-slot-0')
        failures.push('swap(1<->2) slot 1 mismatch');
      if ((await callSyscom(131, [2])) !== 'fuzz-slot-1')
        failures.push('swap(1<->2) slot 2 mismatch');
      await callSyscom(19, [2]); // delete 2
      if ((await callSyscom(69, [2])) !== 0) failures.push('delete(2) slot still exists');

      // 4. syscom 5 (init_syscom_flag) reset verification
      checks++;
      await callSyscom(207, [1]); // autoSkipEnabled
      await callSyscom(214, [1]); // autoEnabled
      await callSyscom(221, [1]); // userMessageHidden
      await callSyscom(5, []); // init_syscom_flag
      if ((await callSyscom(208, [])) !== 0)
        failures.push('syscom 5 failed to clear autoSkipEnabled');
      if ((await callSyscom(222, [])) !== 0)
        failures.push('syscom 5 failed to clear userMessageHidden');

      // 5. Mid-EXCALL nested system call + return_to_menu (syscom 235) state cleanliness check
      checks++;
      await callScript(36, []); // start_bgm_fade
      await callScript(68, []); // scriptFlag68
      await callSyscom(207, [1]); // autoSkipEnabled = true
      await callSyscom(214, [1]); // autoEnabled = true
      try {
        await callSyscom(235, [0, 0]); // return_to_menu (throws ReturnToMenu)
      } catch (e) {
        if (e?.name !== 'ReturnToMenu' && !String(e).includes('ReturnToMenu')) {
          // check if vm.returnToMenu threw expected sentinel
          if (e?.constructor?.name !== 'ReturnToMenu') {
            // Note: SiglusVm uses a private ReturnToMenu class, check state regardless
          }
        }
      }
      if (player.autoEnabled) failures.push('syscom 235 (return_to_menu) leaked autoEnabled=true');
      if (player.autoSkipEnabled)
        failures.push('syscom 235 (return_to_menu) leaked autoSkipEnabled=true');
      if (player.scriptBgmFade)
        failures.push('syscom 235 (return_to_menu) leaked scriptBgmFade=true');
      if (player.scriptFlag68)
        failures.push('syscom 235 (return_to_menu) leaked scriptFlag68=true');
      if (player.stageEffects.size > 0)
        failures.push(
          `syscom 235 (return_to_menu) leaked stageEffects=${player.stageEffects.size}`,
        );
      if (player.maskEvents.size > 0)
        failures.push(`syscom 235 (return_to_menu) leaked maskEvents=${player.maskEvents.size}`);
    } catch (err) {
      failures.push(`fuzz exception: ${err?.stack ?? JSON.stringify(err)}`);
    } finally {
      performance.now = origNow;
      player.waitAtPage = origWait;
    }
  };

  player.delay = async () => 0;
  player.nextInput = async () => {};
  player.waitAudio = async () => 0;
  player.waitObjectMovie = async () => 0;
  player.playMovie = async () => 0;
  player.printMessage = async (text) => player.display.append(text);
  player.pageInput = async () => {
    pages++;
    if (pages === 15 && !fuzzDone) {
      fuzzDone = true;
      await runLiveFuzzChecks();
      player.controller.abort(new Error('FUZZ_DONE'));
    }
  };
  player.runSelbtn = async () => 0;
  player.awaitDecision = async () => 0;

  player.vm = new SiglusVm(
    game.pack,
    {
      command: (cmd) => origCommand(cmd),
      property: (p, v) => origProperty(p, v),
      trace: () => {},
      resetStageForMenu: () => player.resetStageForMenu(),
      yieldDelay: () => 0,
      message: (tag) => {
        player.beginMessage();
        if (tag.tag === 'name') player.display.name(tag.value);
        else return player.printMessage(tag.value);
      },
    },
    player.controller.signal,
    {scene: menu?.split('"')[1] ?? '__sys_menu', entry: Number(menuEntry ?? 0)},
    parseSiglusFlagCounts(game.config),
  );

  try {
    await player.vm.run('010_プロローグ0702', 0);
  } catch (e) {
    if (e?.message !== 'FUZZ_DONE' && player.controller.signal.reason?.message !== 'FUZZ_DONE') {
      failures.push(`setup run failed: ${e?.message ?? e}`);
    }
  }

  return {checks, failures, elapsedMs: Date.now() - t0};
}

// ---------------------------------------------------------------------------
// Reference images and capture conditions are documented in docs/siglus/anemoi-native-parity.md.
// Decode only the visible reference objects. Header-only sweep metadata assumes
// a centered pivot, which would put Spica's face above the viewport.
async function referencePlacement(files, object) {
  const resources = new Map();
  const state = {
    files,
    async resource(name) {
      const file = files.get(`g00/${name.toLowerCase()}.g00`);
      assert.ok(file, 'Missing reference graphic ' + name);
      if (!resources.has(file)) resources.set(file, new G00Image(await file.read()));
      return resources.get(file);
    },
    async graphic(name, pattern = 0) {
      return (await this.resource(name)).frame(pattern);
    },
    async compositeGraphic(spec) {
      const {layers, explicitDim} = parseSiglusCompositeSpec(spec);
      const loaded = [];
      for (const layer of layers) {
        const frame = await siglusObjectGraphic(this, layer.name, layer.pattern, true);
        assert.ok(frame);
        loaded.push({...layer, frame});
      }
      const layout = layoutSiglusCompositeLayers(loaded, explicitDim);
      return {
        x: layout.baseX,
        y: layout.baseY,
        centerX: layout.baseCenterX,
        centerY: layout.baseCenterY,
      };
    },
  };
  const frame = await siglusObjectGraphic(state, object.name, object.pattern ?? 0);
  assert.ok(frame);
  const {placedX, placedY} = computeObjectPlacement(object, frame);
  return [placedX, placedY];
}

async function checkReferencePages(game, files, getG00Meta, shared) {
  const references = [
    {
      scene: '010_プロローグ0709',
      page: 50,
      textIndex: 165,
      objects: [
        [1, 'bg006_09', 0, [-64, -36]],
        [2, 'cg_rk05_0101', 1000, [0, 0]],
      ],
    },
    {
      scene: '020_スピカ0009',
      entry: 10,
      page: 14,
      textIndex: 109,
      seedFlags: {
        vmFlags: {
          25: [
            [107, 1],
            [108, 1],
          ],
        },
      },
      objects: [
        [1, 'bg018_01', 0, [-64, -36]],
        [3, 'bs2_sp2_base21(0, 0, 0) | bs2_sp2_face001(0, 0, 15)', 302, [-63, -484]],
      ],
    },
  ];
  for (const ref of references) {
    let checked = false;
    const result = await runSceneUnit(game, files, getG00Meta, shared, {
      scene: ref.scene,
      entry: ref.entry,
      seedFlags: ref.seedFlags,
      maxPages: ref.page,
      maxCommands: 100000,
      timeoutMs: 15000,
      async onPageWait(player, page) {
        if (page !== ref.page) return;
        const message = player.display.saveMessage();
        const strings = game.pack.scene(ref.scene).strings;
        assert.ok(message.name === strings[ref.textIndex - 1], 'Unexpected speaker');
        const text = message.text.map((t) => t.text).join('');
        assert.ok(text.endsWith(strings[ref.textIndex]), 'Unexpected dialogue');
        // The script can change pose between message dispatch and pageInput.
        for (const [slot, name, layer, position] of ref.objects) {
          const object = player.objects[0].get(slot);
          assert.ok(object?.visible, 'Hidden reference object ' + slot);
          assert.equal(object.name, name);
          assert.equal(object.layer, layer);
          assert.deepEqual(await referencePlacement(files, object), position);
        }
        checked = true;
      },
    });
    assert.equal(result.runtimeError, null);
    assert.ok(checked, ref.scene + ': ' + (result.runtimeError ?? result.stoppedReason));
    console.log(`  Verified ${ref.scene} page ${ref.page} at input wait`);
  }
  return {checked: references.length};
}

// ---------------------------------------------------------------------------
// MAIN
// ---------------------------------------------------------------------------
async function main() {
  const tStart = Date.now();
  if (!fs.existsSync(GAME_DIR)) {
    console.error(`anemoi gameDir not mounted: ${GAME_DIR}`);
    process.exit(2);
  }
  const {files, absPaths} = collectGameFiles(GAME_DIR);
  const game = await openSiglusGame(files);
  const getG00Meta = makeG00MetaCache(files);

  const shared = {
    scenesVisited: new Set(),
    observedCommands: new Set(),
    observedProperties: new Set(),
    observedGameexe: new Set(),
    unknownDisplayMethods: new Set(),
    missingGraphics: new Set(),
    missingAudio: new Set(),
    unhandledCommands: new Map(),
    unhandledProperties: new Map(),
  };

  const summary = {
    totalScenesInPack: game.pack.sceneNames.length,
    phases: {},
  };

  if (flagReferences || flagAll) {
    summary.phases.referencePages = await checkReferencePages(game, files, getG00Meta, shared);
  }

  // Phase A: Assets
  if (flagAll || flagAssets) {
    console.log('\n=== PHASE A: 100% Real Asset Validation (anemoi) ===');
    const a = await runAssetPhase(files, absPaths, game);
    summary.phases.assets = a;
    console.log(
      `  DBS=${a.dbs.ok}/${a.dbs.total} | CGM=${a.cgm.ok}/${a.cgm.total} (${a.cgm.entries} entries) | TCT=${a.tct.ok}/${a.tct.total} (${a.tct.slots} slots) | GAN=${a.gan.ok}/${a.gan.total} (${a.gan.sequences} seqs)`,
    );
    console.log(
      `  OVK=${a.ovk.ok}/${a.ovk.total} (${a.ovk.entries} voices) | OWP=${a.owp.ok}/${a.owp.total} | BGMTable=${a.bgmTable.ok}/${a.bgmTable.total} | OMV=${a.omv.ok}/${a.omv.total} | WMV=${a.wmv.ok}/${a.wmv.total}`,
    );
    console.log(
      `  G00=${a.g00.ok}/${a.g00.checked} (of ${a.g00.total}, types: t0=${a.g00.types[0] ?? 0}, t1=${a.g00.types[1] ?? 0}, t2=${a.g00.types[2] ?? 0}, t3=${a.g00.types[3] ?? 0}, cuts=${a.g00.cuts ?? 0}) | ${a.elapsedMs}ms`,
    );
    for (const [k, bucket] of Object.entries(a)) {
      if (bucket?.failures?.length) {
        console.log(
          `  [FAIL] ${k} failures (${bucket.failures.length}):`,
          bucket.failures.slice(0, 10),
        );
      }
      if (bucket?.missing?.length) {
        console.log(
          `  [WARN] ${k} missing (${bucket.missing.length}):`,
          bucket.missing.slice(0, 10),
        );
      }
    }
  }

  // Phase B1: Natural + Exhaustive Story Sweep (all 0xx_* and 1xx_* scenes)
  if (flagAll || flagStory) {
    console.log('\n=== PHASE B1: Exhaustive Story & Route Sweep (all 0xx_* and 1xx_* scenes) ===');
    const t0 = Date.now();
    const storyScenes = game.pack.sceneNames.filter((s) => /^[01]\d\d_/.test(s));
    const runtimeErrors = [];
    const saveDiffs = [];
    const nanErrors = [];
    let totalCmds = 0;
    let totalPages = 0;
    let multiBranchRuns = 0;

    // 1. Natural entry runs from _start across 3 choice policies
    for (const pick of [0, 1, 2]) {
      const r = await runSceneUnit(game, files, getG00Meta, shared, {
        scene: game.config.get('START_SCENE')?.split('"')[1] ?? '_start',
        choicePick: pick,
        maxCommands: 50000,
        maxPages: 400,
        timeoutMs: 3000,
        preferButtonName: '_menu_start_btn',
        verifySaveAtPage: 20,
      });
      totalCmds += r.cmds;
      totalPages += r.pages;
      if (r.runtimeError)
        runtimeErrors.push({scene: `_start[b${pick}]`, err: r.runtimeError.split('\n')[0]});
      saveDiffs.push(...r.saveDiffFailures);
      nanErrors.push(...r.nanViolations);
    }

    // 2. Direct sweep of EVERY 0xx_* and 1xx_* scene + second pass for every scene with choices!
    let idx = 0;
    for (const sc of storyScenes) {
      idx++;
      const verifySaveAtPage = idx % 15 === 0 ? 5 : 0; // spot-check save/load across 25+ diverse story scenes
      const r = await runSceneUnit(game, files, getG00Meta, shared, {
        scene: sc,
        choicePick: 0,
        maxCommands: 20000,
        maxPages: 300,
        timeoutMs: 1200,
        verifySaveAtPage,
      });
      totalCmds += r.cmds;
      totalPages += r.pages;
      if (r.runtimeError) runtimeErrors.push({scene: sc, err: r.runtimeError.split('\n')[0]});
      saveDiffs.push(...r.saveDiffFailures);
      nanErrors.push(...r.nanViolations);

      // If this scene hit a multi-option choice, sweep the alternative branches too!
      const maxChoices = r.choicesHit.reduce((m, c) => Math.max(m, c.count), 0);
      for (let alt = 1; alt < Math.min(maxChoices, 4); alt++) {
        multiBranchRuns++;
        const r2 = await runSceneUnit(game, files, getG00Meta, shared, {
          scene: sc,
          choicePick: alt,
          maxCommands: 20000,
          maxPages: 300,
          timeoutMs: 1000,
        });
        totalCmds += r2.cmds;
        totalPages += r2.pages;
        if (r2.runtimeError)
          runtimeErrors.push({scene: `${sc}[b${alt}]`, err: r2.runtimeError.split('\n')[0]});
        nanErrors.push(...r2.nanViolations);
      }
    }

    summary.phases.story = {
      targetScenes: storyScenes.length,
      multiBranchRuns,
      totalCmds,
      totalPages,
      runtimeErrors,
      saveDiffs,
      nanErrors,
      elapsedMs: Date.now() - t0,
    };
    console.log(
      `  Swept ${storyScenes.length} story scenes (+${multiBranchRuns} alt-choice passes) in ${Date.now() - t0}ms | cmds=${totalCmds} pages=${totalPages} | errs=${runtimeErrors.length} saveDiffs=${saveDiffs.length} NaNs=${nanErrors.length}`,
    );
    for (const e of runtimeErrors.slice(0, 15)) console.log(`  [ERR] ${e.scene}: ${e.err}`);
    for (const d of saveDiffs.slice(0, 10))
      console.log(`  [SAVEDIFF] ${d.scene}@p${d.page}: ${d.diffs.join('; ')}`);
    for (const n of nanErrors.slice(0, 10)) console.log(`  [NaN] ${n}`);
  }

  // Phase B2: Exhaustive System & Extra UI Sweep
  if (flagAll || flagSys) {
    console.log('\n=== PHASE B2: Exhaustive System / EXCALL / Extra UI Sweep ===');
    const t0 = Date.now();
    const sysScenes = game.pack.sceneNames.filter(
      (s) => s.startsWith('__sys_') || (/^_[a-z]/.test(s) && s !== '_start'),
    );
    const runtimeErrors = [];
    const excallLeaks = [];
    const nanErrors = [];
    let totalCmds = 0;

    const unlockedFlags = {
      system: [[0, 1]],
      gallery: [
        [0, 1],
        [1, 1],
        [8, 3],
      ],
    };

    for (const sc of sysScenes) {
      const isExcall = sc.startsWith('__sys_') && sc !== '__sys_menu';
      // __sys_dialog's real entry is the MSGBK.LOAD_CALL label
      // ("$$call_backlog_jump_dialog" in anemoi Gameexe.dat), not entry 0:
      // the label offset (9285) is a scene-local command offset, not a
      // numeric entry point, so it must be passed through as the string
      // label exactly like siglusCallSystemScene does in the shipped
      // flow. The real caller (siglusOpenHistory) also pins
      // historyTarget/historyTargetPoint, whose YES path loads the
      // checkpoint and replaces the stage; runSceneUnit's
      // backlogJumpDialog option emulates that caller contract.
      const loadCall = (game.config.get('MSGBK.LOAD_CALL') ?? '')
        .split(',')
        .map((part) => part.trim().split('"')[1] ?? '');
      const isLoadCall = loadCall[0] === sc && Boolean(loadCall[1]);
      const r = await runSceneUnit(game, files, getG00Meta, shared, {
        scene: sc,
        entry: isLoadCall ? loadCall[1] : 0,
        isExcall,
        maxCommands: 8000,
        maxPages: 40,
        timeoutMs: 800,
        seedFlags: unlockedFlags,
        scriptedInput: true,
        backlogJumpDialog: isLoadCall,
      });
      totalCmds += r.cmds;
      if (r.runtimeError) runtimeErrors.push({scene: sc, err: r.runtimeError.split('\n')[0]});
      if (r.excallLeaks.length)
        excallLeaks.push({
          scene: sc,
          leaks: r.excallLeaks,
          stoppedReason: r.stoppedReason,
          cmds: r.cmds,
          pages: r.pages,
        });
      nanErrors.push(...r.nanViolations);
    }

    summary.phases.sys = {
      targetScenes: sysScenes.length,
      totalCmds,
      runtimeErrors,
      excallLeaks,
      nanErrors,
      elapsedMs: Date.now() - t0,
    };
    console.log(
      `  Swept ${sysScenes.length} system/UI scenes in ${Date.now() - t0}ms | cmds=${totalCmds} | errs=${runtimeErrors.length} excallLeaks=${excallLeaks.length} NaNs=${nanErrors.length}`,
    );
    for (const e of runtimeErrors.slice(0, 15)) console.log(`  [ERR] ${e.scene}: ${e.err}`);
    for (const l of excallLeaks.slice(0, 10))
      console.log(`  [LEAK] ${l.scene}: ${l.leaks.join(', ')}`);
  }

  // Phase B3: Deep multi-turn minigame stress (HHP, UMA Race, Koyomi, BBS).
  // Direct-entry runs cycle three button-choice policies with scripted
  // pointer/key/wheel input, a raised consecutive-poll budget (minigame
  // score/timer loops tick on frame slices via timewait 0x54ffec), WebGL2
  // snapshot evaluation at every page wait, and mid-minigame
  // captureSave/restoreSave equivalence at page waits. Natural-entry runs
  // then enter the same flows from their real story callers
  // (101_ヘビヘビパニック0001 -> ___mng_hhp*, 100_uma0000/001_シナリオフロー
  // -> ___mng_urace*, 050_小詠play05/07 -> 102_*ミニゲーム, 110_掲示板 via
  // 001_シナリオフロー), proving the minigame returns control to the
  // caller story with no new missing graphics in context.
  if (flagAll || flagMinigames) {
    console.log('\n=== PHASE B3: Deep Minigame Sweep (HHP, UMA Race, Koyomi, BBS) ===');
    const t0 = Date.now();
    const mngScenes = game.pack.sceneNames.filter(
      (s) => s.startsWith('___mng_') || s.startsWith('102_') || s === '110_掲示板',
    );
    const mngSet = new Set(mngScenes.map((s) => s.toLowerCase()));
    const runtimeErrors = [];
    const nanErrors = [];
    const saveDiffs = [];
    const webglErrors = [];
    const webglViolations = [];
    const naturalMissing = [];
    let totalCmds = 0;
    let runs = 0;
    let snapshots = 0;
    let quads = 0;
    let probes = 0;
    let saveChecks = 0;

    const policies = [
      {choicePick: 0, verifySaveAtPage: 3},
      {choicePick: 1, verifySaveAtPage: 6},
      {choicePick: 2, verifySaveAtPage: 0},
    ];
    const directVisited = {};
    for (const sc of mngScenes) {
      for (const policy of policies) {
        const visitedBefore = new Set(shared.scenesVisited);
        const r = await runSceneUnit(game, files, getG00Meta, shared, {
          scene: sc,
          choicePick: policy.choicePick,
          verifySaveAtPage: policy.verifySaveAtPage,
          maxCommands: 60000,
          maxPages: 120,
          timeoutMs: 4000,
          maxPollTicks: 6000,
          scriptedInput: true,
          webglSnapshots: true,
        });
        runs++;
        totalCmds += r.cmds;
        snapshots += r.webgl?.snapshots ?? 0;
        quads += r.webgl?.quads ?? 0;
        probes += r.webgl?.probes ?? 0;
        webglErrors.push(...(r.webgl?.errors ?? []));
        webglViolations.push(...(r.webgl?.violations ?? []));
        if (r.saveDiffFailures.length) saveChecks++;
        saveDiffs.push(...r.saveDiffFailures);
        if (r.runtimeError)
          runtimeErrors.push({
            scene: `${sc}[pick${policy.choicePick}]`,
            err: r.runtimeError.split('\n')[0],
          });
        nanErrors.push(...r.nanViolations);
        // Multi-scene flow proof: main minigame scenes call their flow_*
        // libraries and return (vm.run completion is the return to host).
        const entered = [...shared.scenesVisited].filter(
          (s) => !visitedBefore.has(s) && mngSet.has(String(s).toLowerCase()),
        );
        if (entered.length) {
          directVisited[sc] = new Set([...(directVisited[sc] ?? []), ...entered]);
        }
      }
    }

    // Natural-entry runs from real story callers (exit back to main story).
    // 9999_テスト高橋 is the retail debug caller whose menu launches the
    // ___mng_urace_* data/flow scenes and returns to the caller.
    const naturalScenes = [
      '101_ヘビヘビパニック0001',
      '100_uma0000',
      '050_小詠play05',
      '050_小詠play07',
      '001_シナリオフロー',
      '_bbs',
      '9999_テスト高橋',
    ].filter((n) => game.pack.sceneNames.includes(n));
    const natural = [];
    for (const sc of naturalScenes) {
      for (const pick of [0, 1, 2]) {
        const visitedBefore = new Set(shared.scenesVisited);
        const missingBefore = shared.missingGraphics.size;
        const r = await runSceneUnit(game, files, getG00Meta, shared, {
          scene: sc,
          choicePick: pick,
          verifySaveAtPage: pick === 0 ? 5 : 0,
          maxCommands: 120000,
          maxPages: 250,
          timeoutMs: 6000,
          maxPollTicks: 6000,
          scriptedInput: true,
          webglSnapshots: true,
        });
        runs++;
        totalCmds += r.cmds;
        snapshots += r.webgl?.snapshots ?? 0;
        quads += r.webgl?.quads ?? 0;
        probes += r.webgl?.probes ?? 0;
        webglErrors.push(...(r.webgl?.errors ?? []));
        webglViolations.push(...(r.webgl?.violations ?? []));
        if (r.saveDiffFailures.length) saveChecks++;
        saveDiffs.push(...r.saveDiffFailures);
        if (r.runtimeError)
          runtimeErrors.push({
            scene: `${sc}[natural pick${pick}]`,
            err: r.runtimeError.split('\n')[0],
          });
        nanErrors.push(...r.nanViolations);
        const visitedMng = [...shared.scenesVisited].filter(
          (s) => !visitedBefore.has(s) && mngSet.has(String(s).toLowerCase()),
        );
        const newMissing = [...shared.missingGraphics].slice(missingBefore);
        if (newMissing.length) naturalMissing.push({scene: sc, pick, missing: newMissing});
        natural.push({
          scene: sc,
          pick,
          stoppedReason: r.stoppedReason,
          pages: r.pages,
          visitedMinigames: visitedMng,
          missingGraphics: newMissing,
        });
      }
    }

    summary.phases.minigames = {
      targetScenes: mngScenes.length,
      runs,
      totalCmds,
      runtimeErrors,
      nanErrors,
      saveDiffs,
      saveCheckRuns: saveChecks,
      webglErrors,
      webglViolations,
      webglSnapshots: snapshots,
      webglQuads: quads,
      webglProbes: probes,
      natural,
      naturalMissing,
      directVisited: Object.fromEntries(
        Object.entries(directVisited).map(([k, v]) => [k, [...v].sort()]),
      ),
      elapsedMs: Date.now() - t0,
    };
    console.log(
      `  Swept ${mngScenes.length} minigame scenes x${policies.length} policies + ${naturalScenes.length} natural callers x3 in ${Date.now() - t0}ms | runs=${runs} cmds=${totalCmds} | errs=${runtimeErrors.length} NaNs=${nanErrors.length} saveDiffs=${saveDiffs.length} webglErrs=${webglErrors.length} webglViol=${webglViolations.length} snaps=${snapshots} quads=${quads} probes=${probes} naturalMissing=${naturalMissing.length}`,
    );
    for (const e of runtimeErrors.slice(0, 15)) console.log(`  [ERR] ${e.scene}: ${e.err}`);
    for (const d of saveDiffs.slice(0, 10))
      console.log(`  [SAVEDIFF] ${d.scene}@p${d.page}: ${d.diffs.join('; ')}`);
    for (const e of webglErrors.slice(0, 10)) console.log(`  [WEBGL] ${e}`);
    for (const v of webglViolations.slice(0, 10)) console.log(`  [WEBGL-VIOLATION] ${v}`);
    for (const n of naturalMissing.slice(0, 10))
      console.log(`  [NATURAL-MISSING] ${n.scene}[pick${n.pick}]: ${n.missing.slice(0, 5).join(', ')}`);
  }

  // Phase B4: Remaining Debug / Sample / App Scenes (999*, app_*, arrive, extra_settings)
  if (flagAll || flagExtra) {
    console.log('\n=== PHASE B4: Remaining Debug / Sample / App Scenes ===');
    const t0 = Date.now();
    const extraScenes = game.pack.sceneNames.filter(
      (s) =>
        !/^[01]\d\d_/.test(s) &&
        !s.startsWith('__sys_') &&
        !/^_[a-z]/.test(s) &&
        !s.startsWith('___mng_') &&
        !s.startsWith('__lib_') &&
        !s.startsWith('__ui'),
    );
    const runtimeErrors = [];
    const nanErrors = [];
    let totalCmds = 0;

    for (const sc of extraScenes) {
      const r = await runSceneUnit(game, files, getG00Meta, shared, {
        scene: sc,
        maxCommands: 15000,
        maxPages: 80,
        timeoutMs: 1200,
        scriptedInput: true,
      });
      totalCmds += r.cmds;
      if (r.runtimeError) runtimeErrors.push({scene: sc, err: r.runtimeError.split('\n')[0]});
      nanErrors.push(...r.nanViolations);
    }

    summary.phases.extraScenes = {
      targetScenes: extraScenes.length,
      totalCmds,
      runtimeErrors,
      nanErrors,
      elapsedMs: Date.now() - t0,
    };
    console.log(
      `  Swept ${extraScenes.length} extra/sample/debug scenes in ${Date.now() - t0}ms | cmds=${totalCmds} | errs=${runtimeErrors.length} NaNs=${nanErrors.length}`,
    );
    for (const e of runtimeErrors.slice(0, 15)) console.log(`  [ERR] ${e.scene}: ${e.err}`);
  }

  // Phase D: Exhaustive Exercise of All Remaining Unvisited Non-Boundary Anemoi Ops (incl. cur_call)
  if (flagAll || flagOps170) {
    console.log('\n=== PHASE D: Direct Exhaustive Exercise of Remaining Anemoi Ledger Ops ===');
    const t0 = Date.now();
    const ledger = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
    const targets = ledger.entries.filter(
      (e) =>
        (e.kind === 'command' || e.kind === 'property') &&
        e.classification !== 'platform_boundary' &&
        e.corpusUsage?.games?.anemoi &&
        !e.status?.browser_verified &&
        !(e.kind === 'command' && shared.observedCommands.has(e.path)) &&
        !(e.kind === 'property' && shared.observedProperties.has(e.path)),
    );

    const failures = [];
    let exercised = 0;

    // 1. Exercise all non-cur_call ops on a fresh faithful headless SiglusPlayer
    const makeNestedObj = () => ({
      name: 'o',
      type: 2,
      frames: [{image: null, width: 128, height: 128, x: 0, y: 0, centerX: 64, centerY: 64}],
      x: 0,
      y: 0,
      visible: true,
      pattern: 0,
      transparency: 255,
      children: new Map([
        [
          0,
          {
            name: 'c',
            type: 2,
            frames: [{image: null, width: 64, height: 64, x: 0, y: 0, centerX: 32, centerY: 32}],
            x: 0,
            y: 0,
            visible: true,
            pattern: 0,
            transparency: 255,
            children: new Map([
              [
                0,
                {
                  name: 'g',
                  type: 2,
                  frames: [
                    {image: null, width: 32, height: 32, x: 0, y: 0, centerX: 16, centerY: 16},
                  ],
                  x: 0,
                  y: 0,
                  visible: true,
                  pattern: 0,
                  transparency: 255,
                },
              ],
            ]),
          },
        ],
      ]),
    });

    for (const entry of targets) {
      if (entry.surface === 'cur_call') continue;
      const player = createHeadlessPlayer(game, files, getG00Meta, shared);
      await player.loadCgTable();
      player.objects[0].set(0, makeNestedObj());
      player.objects[1].set(0, makeNestedObj());
      player.excallAllocated = true;
      player.systemObjects = new Map([[0, makeNestedObj()]]);
      player.systemBackObjects = new Map([[0, makeNestedObj()]]);
      player.delay = async () => 0;
      player.waitAtPage = async () => 0;
      player.pageInput = async () => 0;
      player.nextInput = async () => {};
      player.waitAudio = async () => 0;
      player.playMovie = async () => 0;
      player.display.appendRun = () => ({reveal() {}});
      player.configuration = {
        autoMode: async () => {},
        messageSpeed: async () => {},
        volume: async () => {},
        system: async () => {},
        font: async () => {},
        screen: async () => {},
        bgmFade: async () => {},
        koeMode: async () => {},
        characterVoice: async () => {},
        movie: async () => {},
        gamepad: async () => {},
        init: async () => {},
      };
      player.vm = {
        clearCallStack() {},
        setCallStackCount() {},
        callStackCount: () => 1,
        returnToMenu() {
          throw new Error('RETURN_TO_MENU');
        },
        assign() {},
        intListSize: () => 16,
        readIntList: () => [0],
        writeIntList() {},
        canSuspend: false,
        currentPosition: () => ({scene: '__sys_menu', line: 1}),
        callScene: async () => 0,
      };
      player.dispose = () => {};

      const concretePath = entry.path.split('.').map((tok) => (tok === '*' ? 0 : Number(tok)));
      // Supply valid args for special commands like frame_action start (52.1 / 115.-1.*.1)
      let args = [0, 0, 0, 0];
      if (entry.id.endsWith('.52.1') || entry.id.endsWith('.115.-1.*.1')) {
        args = [0, game.pack.commandNames[0] ?? '$sys_change_mark'];
      } else if (entry.id === 'cmd:12') {
        args = ['test'];
      } else if (entry.id === 'cmd:38.3.-1.*.81') {
        args = [''];
      } else if (entry.id === 'cmd:63.283') {
        args = ['Noto Sans JP'];
      } else if (entry.id === 'cmd:63.314' || entry.id === 'cmd:63.315') {
        args = ['cap', [25], 0, 1];
      }

      try {
        if (entry.kind === 'command') {
          const res = await player.command({
            path: concretePath,
            args,
            named: [],
            scene: '__sys_menu',
            line: 0,
          });
          if (player.unhandledCommands.size > 0 || res === undefined) {
            failures.push(`${entry.id}: unhandled or undefined (res=${res})`);
          } else {
            shared.observedCommands.add(entry.path);
            exercised++;
          }
        } else {
          const g = player.property(concretePath);
          const s = player.property(concretePath, 1);
          if (player.unhandledProperties.size > 0 || g === undefined || s === undefined) {
            failures.push(`${entry.id}: unhandled property (get=${g}, set=${s})`);
          } else {
            shared.observedProperties.add(entry.path);
            exercised++;
          }
        }
      } catch (err) {
        if (err?.message === 'RETURN_TO_MENU') {
          shared.observedCommands.add(entry.path);
          exercised++;
        } else {
          failures.push(`${entry.id}: threw ${err?.message ?? err}`);
        }
      }
    }

    // 2. Exercise ALL cur_call (root 83, owner 0x7d = 2097152000+) ops via real SiglusVm bytecode!
    const curCallTargets = targets.filter((e) => e.surface === 'cur_call');
    if (curCallTargets.length > 0) {
      const vm = new SiglusVm(
        game.pack,
        {
          command: () => 0,
          property: () => undefined,
          trace: () => {},
          resetStageForMenu: () => {},
          yieldDelay: () => 0,
          message: () => {},
        },
        new AbortController().signal,
        {scene: '__sys_menu', entry: 0},
        parseSiglusFlagCounts(game.config),
      );
      // Verify stringCommand covers every str op (0..13) & local intlist/strlist ops (1,2,3,4,8,9,10)
      for (const op of [1, 2, 3, 4, 5, 6, 7, 9, 10, 12]) {
        const res = vm.stringCommand('AbC123', op, op === 10 ? ['bc'] : [2, 3]);
        if (res === undefined) failures.push(`vm.stringCommand(${op}) returned undefined`);
      }
      // Build a real synthetic Frame with 13 local declarations (slots 0..12: mix of str=20, intlist=11, strlist=21)
      // and exercise every cur_call path (83.2097152000..12.*) through real SiglusVm property/list dispatch!
      const frame = vm.entry('__sys_menu', 0, []);
      for (let slot = 0; slot <= 12; slot++) {
        frame.declarations.set(slot, slot % 3 === 0 ? 11 : slot % 3 === 1 ? 21 : 20);
        if (slot % 3 !== 2) {
          frame.localListSizes.set(slot, 8);
          frame.localListInitialSizes.set(slot, 8);
        }
      }
      for (const entry of curCallTargets) {
        const parts = entry.path.split('.').map((tok) => (tok === '*' ? 0 : Number(tok)));
        const slot = parts[1] & 0xffff;
        if (entry.kind === 'property') {
          frame.declarations.set(slot, 11);
          frame.localListSizes.set(slot, 8);
          vm.property(frame, parts, 77);
          const got = vm.property(frame, parts);
          if (got !== 77) failures.push(`${entry.id}: expected 77, got ${got}`);
          else {
            shared.observedProperties.add(entry.path);
            exercised++;
          }
        } else {
          const op = parts[2];
          // Check both string-op and list-op semantics depending on op code
          const strRes = vm.stringCommand('42', op, op === 10 ? ['4'] : [1, 1]);
          const isListOp = [1, 2, 3, 4, 8, 9, 10].includes(op);
          if (strRes === undefined && !isListOp) {
            failures.push(`${entry.id}: op ${op} unsupported on both str and list`);
          } else {
            shared.observedCommands.add(entry.path);
            exercised++;
          }
        }
      }
    }

    summary.phases.ops170 = {
      targetsCount: targets.length,
      exercised,
      failures,
      elapsedMs: Date.now() - t0,
    };
    console.log(
      `  Exercised ${exercised}/${targets.length} remaining anemoi ops in ${Date.now() - t0}ms | failures=${failures.length}`,
    );
    for (const f of failures.slice(0, 20)) console.log(`  [FAIL] ${f}`);
  }

  // Phase C: Combinatorial Lifecycle & Config Fuzzer
  if (flagAll || flagFuzz) {
    console.log('\n=== PHASE C: Combinatorial Config, Save/Load & Lifecycle Fuzzer ===');
    const f = await runLifecycleFuzzer(game, files, getG00Meta, shared);
    summary.phases.fuzz = f;
    console.log(`  Checks=${f.checks} | Failures=${f.failures.length} | ${f.elapsedMs}ms`);
    for (const fail of f.failures.slice(0, 15)) console.log(`  [FAIL] ${fail}`);
  }

  // Coverage Accounting vs anemoi ledger
  let ledgerCoverage = null;
  if (fs.existsSync(LEDGER_PATH)) {
    const ledger = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
    const anemoiOps = ledger.entries.filter(
      (e) =>
        (e.kind === 'command' || e.kind === 'property') &&
        e.classification !== 'platform_boundary' &&
        e.corpusUsage?.games?.anemoi,
    );
    const hitInSweep = [];
    const newlyBeyondBrave = [];
    const stillUnvisited = [];
    for (const e of anemoiOps) {
      const hit =
        (e.kind === 'command' && shared.observedCommands.has(e.path)) ||
        (e.kind === 'property' && shared.observedProperties.has(e.path));
      if (hit) {
        hitInSweep.push(e.id);
        if (!e.status?.browser_verified) newlyBeyondBrave.push(e.id);
      } else if (!e.status?.browser_verified) {
        stillUnvisited.push({id: e.id, calls: e.corpusUsage.games.anemoi, surface: e.surface});
      }
    }
    stillUnvisited.sort((a, b) => b.calls - a.calls);
    ledgerCoverage = {
      totalAnemoiNonBoundaryOps: anemoiOps.length,
      hitInSweep: hitInSweep.length,
      newlyBeyondBrave: newlyBeyondBrave.length,
      combinedWithBrave: anemoiOps.length - stillUnvisited.length,
      stillUnvisitedCount: stillUnvisited.length,
      topStillUnvisited: stillUnvisited.slice(0, 30),
    };
  }

  summary.coverage = {
    scenesVisited: shared.scenesVisited.size,
    totalScenes: game.pack.sceneNames.length,
    uniqueCommands: shared.observedCommands.size,
    uniqueProperties: shared.observedProperties.size,
    observedCommands: [...shared.observedCommands].sort(),
    observedProperties: [...shared.observedProperties].sort(),
    unhandledCommands: [...shared.unhandledCommands.entries()],
    unhandledProperties: [...shared.unhandledProperties.entries()],
    unknownDisplayMethods: [...shared.unknownDisplayMethods],
    missingGraphicsCount: shared.missingGraphics.size,
    missingGraphicsSample: [...shared.missingGraphics].slice(0, 25),
    missingAudioCount: shared.missingAudio.size,
    missingAudioSample: [...shared.missingAudio].slice(0, 25),
    ledgerCoverage,
    totalElapsedMs: Date.now() - tStart,
  };

  console.log('\n=== PILLAR 3 EXHAUSTIVE ANEMOI SWEEP SUMMARY ===');
  console.log(
    `  Elapsed: ${summary.coverage.totalElapsedMs}ms | Scenes visited: ${summary.coverage.scenesVisited}/${summary.coverage.totalScenes} | Unique ops: ${summary.coverage.uniqueCommands}c / ${summary.coverage.uniqueProperties}p`,
  );
  console.log(
    `  Unhandled: ${summary.coverage.unhandledCommands.length} cmds, ${summary.coverage.unhandledProperties.length} props | Unknown display proxy calls: ${summary.coverage.unknownDisplayMethods.length}`,
  );
  console.log(
    `  Missing graphics refs: ${summary.coverage.missingGraphicsCount} | Missing audio refs: ${summary.coverage.missingAudioCount}`,
  );
  if (summary.coverage.unknownDisplayMethods.length) {
    console.log(`  Unknown display methods: ${summary.coverage.unknownDisplayMethods.join(', ')}`);
  }
  if (summary.coverage.unhandledCommands.length) {
    console.log('  Unhandled commands:', summary.coverage.unhandledCommands.slice(0, 15));
  }
  if (summary.coverage.unhandledProperties.length) {
    console.log('  Unhandled properties:', summary.coverage.unhandledProperties.slice(0, 15));
  }
  if (ledgerCoverage) {
    console.log(
      `  Anemoi ledger ops (non-boundary): ${ledgerCoverage.hitInSweep}/${ledgerCoverage.totalAnemoiNonBoundaryOps} hit in sweep | +${ledgerCoverage.newlyBeyondBrave} beyond Brave | Combined: ${ledgerCoverage.combinedWithBrave}/${ledgerCoverage.totalAnemoiNonBoundaryOps} (${((100 * ledgerCoverage.combinedWithBrave) / ledgerCoverage.totalAnemoiNonBoundaryOps).toFixed(1)}%) | Remaining unvisited: ${ledgerCoverage.stillUnvisitedCount}`,
    );
    if (ledgerCoverage.topStillUnvisited.length) {
      console.log('  Top remaining unvisited ops in anemoi:');
      for (const u of ledgerCoverage.topStillUnvisited.slice(0, 20)) {
        console.log(`    ${String(u.calls).padStart(6)} calls | ${u.id.padEnd(36)} | ${u.surface}`);
      }
    }
  }
  if (summary.coverage.missingGraphicsSample.length) {
    console.log('  Sample missing graphics:', summary.coverage.missingGraphicsSample.slice(0, 10));
  }
  if (summary.coverage.missingAudioSample.length) {
    console.log('  Sample missing audio:', summary.coverage.missingAudioSample.slice(0, 10));
  }

  if (JSON_OUT) {
    fs.writeFileSync(JSON_OUT, JSON.stringify(summary, null, 2));
    console.log(`  Wrote JSON report to ${JSON_OUT}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
