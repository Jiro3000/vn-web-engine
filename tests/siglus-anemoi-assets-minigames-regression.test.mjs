/**
 * Phase 9 slice "03-anemoi-100pct-shipped-assets-and-minigame-deep-sweep":
 * locks the deep-sweep findings for anemoi (SiglusEngine.exe 1.1.141.3,
 * sha256 pinned in corpus.json; read statically, never executed):
 *
 * - 100% shipped-asset validation is structural only: every G00 cut of
 *   every atlas (native file-set leaf 0x6f1150 / atlas leaf 0x6f1420,
 *   Type 2 C_g00::set_data 0x6f11f6..0x6f1230), every DBS row/column
 *   lookup (0x5b9e00/0x5b9eb0 scans, check_column 0x55fd89), every OVK
 *   entry OggS header (voice-bank load 0x611370 -> 0x6c73b0), every OMV
 *   page/frame index (loader 0x6f67f0), GAN field streams (0x6924ec
 *   family), and the tone-curve file shipped as dat/tcdata.tcr
 *   (Gameexe TONECURVE_FILE; native loader 0x6b30f0). The corpus sweep
 *   validator previously accepted only '.tct' and rejected G00 type>=4,
 *   both contradicting the native equality-chain semantics.
 * - Deep minigame runs (HHP ___mng_hhp*, UMA Race ___mng_urace*, Koyomi
 *   102_*ミニゲーム, BBS 110_掲示板/_bbs) exposed two headless-harness
 *   contract bugs: the fake SiglusConfiguration used stale
 *   openScreen/openFont/openMovie names while syscom 138/140/142 call
 *   screen/autoMode/font (syscom-commands.ts; native system dispatcher
 *   cases share the success tail at 0x56db0f, e.g. the case block at
 *   0x56c067 calling leaf 0x66cb90), and the fake stage canvas lacked
 *   focus()/setPointerCapture() used after modal dialogs
 *   (syscom-commands.ts, display-input.ts). Both threw
 *   "is not a function" on the 9999_テスト高橋 -> _bbs -> config path.
 * - Retail-absent __mng_* graphics on direct minigame entry are native
 *   empty results (album loader 0x636220), already locked by
 *   tests/siglus-minigame-graphics.test.mjs; not re-asserted here.
 *
 * Synthetic tests always run; corpus-backed tests skip cleanly when the
 * anemoi volume is unmounted. No screenshots, no browser, no wall-clock
 * assertions.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusConfiguration} from '../dist/engines/siglus/configuration.js';
import {G00Image, decodeG00} from '../dist/formats/siglus/g00.js';
import {readGan} from '../dist/formats/siglus/gan.js';
import {SiglusDbs} from '../dist/formats/siglus/dbs.js';
import {readSiglusToneCurves} from '../dist/formats/siglus/tonecurve.js';
import {readOmvHeader} from '../dist/formats/siglus/omv-index.js';
import {decodeOwp, ovkIndex, readOvk} from '../dist/formats/siglus/sound.js';
import {imageXor, dbsMask} from '../dist/formats/siglus/tables.js';
import {xorCycle} from '../dist/formats/siglus/compression.js';
import {validateAssetSource, evaluateWebGlSnapshot} from '../tools/siglus-corpus-sweep.mjs';

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const gameDir = process.env.SIGLUS_ANEMOI_DIR ?? binary.gameDir;
const optionalExe = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);
const optionalGame = !process.env.SIGLUS_ANEMOI_DIR && !fs.existsSync(path.join(gameDir, 'dat'));

function fakeSource(bytes) {
  return {
    size: bytes.length,
    read: async (offset = 0, length = bytes.length - offset) =>
      bytes.subarray(offset, offset + Math.max(0, length)),
  };
}

function packLiteralOnly(data, orgSize = data.length) {
  const payload = [];
  for (let offset = 0; offset < data.length; offset += 8) {
    const group = data.subarray(offset, offset + 8);
    const flags = (1 << group.length) - 1;
    payload.push(flags, ...group);
  }
  const bytes = new Uint8Array(8 + payload.length);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, bytes.length, true);
  header.setUint32(4, orgSize, true);
  bytes.set(payload, 8);
  return bytes;
}

// ---------------------------------------------------------------------------
// G00 synthetic deep cuts
// ---------------------------------------------------------------------------

function type2Cut({w, h, chips, content = [0, 0, w, h], center = [0, 0]}) {
  // Serialized exactly as expandFrame consumes: header fields, then for
  // each chip a 92-byte header immediately followed by its pixel rows.
  const pixelBytes = chips.reduce((n, c) => n + c.pixels.length, 0);
  const cut = new Uint8Array(116 + chips.length * 92 + pixelBytes);
  const dv = new DataView(cut.buffer);
  dv.setUint16(2, chips.length, true);
  dv.setInt32(4, content[0], true);
  dv.setInt32(8, content[1], true);
  dv.setInt32(12, content[2], true);
  dv.setInt32(16, content[3], true);
  dv.setInt32(20, center[0], true);
  dv.setInt32(24, center[1], true);
  dv.setInt32(28, w, true);
  dv.setInt32(32, h, true);
  let p = 116;
  for (const chip of chips) {
    dv.setUint16(p, chip.left, true);
    dv.setUint16(p + 2, chip.top, true);
    dv.setUint16(p + 6, chip.cw, true);
    dv.setUint16(p + 8, chip.ch, true);
    p += 92;
    cut.set(chip.pixels, p);
    p += chip.pixels.length;
  }
  return cut;
}

function type2Image(cuts, {width = 4, height = 4} = {}) {
  const offset = 4 + cuts.length * 8;
  const total = offset + cuts.reduce((n, c) => n + (c?.length ?? 0), 0);
  const data = new Uint8Array(total);
  const dv = new DataView(data.buffer);
  dv.setUint32(0, cuts.length, true);
  let at = offset;
  cuts.forEach((cut, i) => {
    if (!cut) return;
    dv.setUint32(4 + i * 8, at, true);
    dv.setInt32(8 + i * 8, -cut.length, true); // deduplicated cuts store -N
    data.set(cut, at);
    at += cut.length;
  });
  return new G00Image({type: 2, width, height, count: cuts.length, data});
}

test('G00 Type 2: two chips decode at exact stride/count with content bounds (0x6f11f6)', () => {
  const cut = type2Cut({
    w: 4,
    h: 3,
    content: [1, 2, 10, 3],
    center: [-7, 5],
    chips: [
      {
        left: 0,
        top: 0,
        cw: 4,
        ch: 1,
        pixels: Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16),
      },
      {
        left: 1,
        top: 1,
        cw: 2,
        ch: 2,
        pixels: Uint8Array.of(21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36),
      },
    ],
  });
  const img = type2Image([cut]);
  const frame = img.frame(0);
  assert.deepEqual([frame.width, frame.height, frame.centerX, frame.centerY], [4, 3, -7, 5]);
  assert.deepEqual(frame.contentBounds, [1, 2, 11, 5], 'left/top + content w/h');
  const expected = new Uint8Array(48);
  expected.set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], 0);
  // chip2 rows land at (1,1) and (1,2) with dst stride w*4.
  expected.set([21, 22, 23, 24, 25, 26, 27, 28], 20);
  expected.set([29, 30, 31, 32, 33, 34, 35, 36], 36);
  assert.deepEqual(frame.bgra, expected);
  const rgba = img.rgbaFrame(0).rgba;
  assert.equal(rgba.length, 48);
  assert.deepEqual([...rgba.subarray(0, 4)], [3, 2, 1, 4], 'red/blue swap on first pixel');
});

test('G00 Type 2: chip outside cut, empty cut, and inner-table overrun edges (0x6f11fa)', () => {
  const bad = type2Cut({
    w: 2,
    h: 2,
    chips: [{left: 1, top: 0, cw: 2, ch: 1, pixels: new Uint8Array(8)}],
  });
  assert.throws(() => type2Image([bad]).frame(0), /G00 chip outside cut/);
  // Empty entries (offset 0) return the native 1x1 empty cut.
  const img = type2Image([bad, null]);
  assert.deepEqual([img.frame(1).width, img.frame(1).height, img.frame(1).bgra.length], [1, 1, 4]);
  // Index >= inner table count (dword [data+0]=1) but < outer count also
  // returns the 1x1 empty cut (0x6f11fa), never reading the garbage entry.
  const innerData = new Uint8Array(20);
  const idv = new DataView(innerData.buffer);
  idv.setInt32(0, 1, true);
  idv.setUint32(12, 999999, true);
  idv.setInt32(16, 999999, true);
  const inner = new G00Image({type: 2, width: 4, height: 4, count: 2, data: innerData});
  assert.deepEqual([inner.frame(1).width, inner.frame(1).bgra.length], [1, 4]);
  assert.throws(() => inner.frame(2), /Invalid G00 frame 2/, 'index >= outer count rejects');
  // Truncated cut block surfaces through checkRange.
  const cut = type2Cut({
    w: 2,
    h: 2,
    chips: [{left: 0, top: 0, cw: 2, ch: 2, pixels: new Uint8Array(16)}],
  });
  const short = new G00Image({
    type: 2,
    width: 2,
    height: 2,
    count: 1,
    data: (() => {
      const d = new Uint8Array(12 + 40);
      const dv = new DataView(d.buffer);
      dv.setUint32(0, 1, true);
      dv.setUint32(4, 12, true);
      dv.setInt32(8, 40, true);
      d.set(cut.subarray(0, 40), 12);
      return d;
    })(),
  });
  assert.throws(() => short.frame(0));
});

test('G00 Type 1: palette index stream position and out-of-palette read (0x6f15a0)', () => {
  // paletteSize=2 entries, then 4 index bytes [0,1,1,0]. Native loads
  // palette[color] with no bound against paletteSize (g00.ts comment):
  // index 3 reads the dword at 2+3*4=14, i.e. index-stream bytes.
  const data = new Uint8Array(2 + 8 + 4);
  const dv = new DataView(data.buffer);
  dv.setUint16(0, 2, true);
  dv.setUint32(2, 0x11223344, true);
  dv.setUint32(6, 0x55667788, true);
  data.set([0, 1, 1, 0], 10);
  const img = new G00Image({type: 1, width: 2, height: 2, count: 1, data});
  const frame = img.frame(0);
  const px = (i) => [...frame.bgra.subarray(i * 4, i * 4 + 4)];
  assert.deepEqual(px(0), [0x44, 0x33, 0x22, 0x11]);
  assert.deepEqual(px(1), [0x88, 0x77, 0x66, 0x55]);
  assert.deepEqual(px(2), [0x88, 0x77, 0x66, 0x55]);
  assert.deepEqual(px(3), [0x44, 0x33, 0x22, 0x11]);
  assert.deepEqual(
    [...img.rgbaFrame(0).rgba.subarray(0, 4)],
    [0x22, 0x33, 0x44, 0x11],
    'Type 1 RGBA swaps red/blue',
  );
  // Out-of-palette index 9: paletteOffset 2+36=38 > data.length -> throw.
  const badData = new Uint8Array(data);
  badData[10] = 9;
  assert.throws(
    () => new G00Image({type: 1, width: 2, height: 2, count: 1, data: badData}).frame(0),
    /Invalid G00 palette index/,
  );
});

test('G00 Type 3 JPEG payload and Type 0 short-data rejection', () => {
  const plain = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46);
  const encoded = plain.slice();
  xorCycle(encoded, imageXor);
  const file = new Uint8Array(5 + encoded.length);
  file[0] = 3;
  new DataView(file.buffer).setUint16(1, 8, true);
  new DataView(file.buffer).setUint16(3, 8, true);
  file.set(encoded, 5);
  const img = new G00Image(file);
  assert.deepEqual(img.jpeg(), plain);
  assert.throws(() => img.frame(0), /Invalid G00 frame 0/);
  assert.throws(
    () => new G00Image({type: 0, width: 1, height: 1, count: 1, data: new Uint8Array(4)}).jpeg(),
    /does not contain JPEG/,
  );
  // Type 0 decompressed buffer shorter than width*height*4 must reject
  // (native copy loop 0x6f1476..0x6f1507 tolerates trailing padding only).
  const short0 = new G00Image({type: 0, width: 2, height: 2, count: 1, data: new Uint8Array(8)});
  assert.throws(() => short0.frame(0), /Invalid G00 pixel data length/);
  // Oversized dimensions reject before any allocation (pixelBytes cap).
  assert.throws(
    () => decodeG00(Uint8Array.of(0, 0x00, 0x20, 0x01, 0x20, 1, 2, 3, 4)),
    /Invalid G00 dimensions/,
  );
});

// ---------------------------------------------------------------------------
// GAN synthetic field streams
// ---------------------------------------------------------------------------

function ganBytes({skipBlock = false, sequences}) {
  const words = [10000, 10000];
  if (skipBlock) words.push(10100, 8, 0x11111111, 0x22222222);
  words.push(20000, sequences.length);
  for (const frames of sequences) {
    words.push(30000, frames.length);
    for (const fields of frames) {
      for (const [tag, value] of fields) words.push(tag, value);
      words.push(999999);
    }
  }
  const bytes = new Uint8Array(words.length * 4);
  const dv = new DataView(bytes.buffer);
  words.forEach((w, i) => dv.setInt32(i * 4, w, true));
  return bytes;
}

test('GAN: field tags, defaults, skip blocks, and signed-count edges (0x6926a1)', () => {
  const seqs = readGan(
    ganBytes({
      skipBlock: true,
      sequences: [
        [
          [
            [30100, 7],
            [30101, -12],
            [30102, 34],
            [30103, 250],
            [30104, 300],
            [30105, 999],
          ],
          [], // bare frame terminator: all defaults
        ],
        [[[30100, 1]]],
      ],
    }),
  );
  assert.equal(seqs.length, 2);
  assert.deepEqual(seqs[0][0], {pattern: 7, x: -12, y: 34, alpha: 44, duration: 250});
  assert.deepEqual(seqs[0][1], {pattern: 0, x: 0, y: 0, alpha: 255, duration: 0});
  assert.deepEqual(seqs[1][0], {pattern: 1, x: 0, y: 0, alpha: 255, duration: 0});
  // Signed sequence count <= 0 skips the loop cleanly (disc-127).
  const neg = new Uint8Array(16);
  const ndv = new DataView(neg.buffer);
  [10000, 10000, 20000, -3].forEach((w, i) => ndv.setInt32(i * 4, w, true));
  assert.deepEqual(readGan(neg), []);
  // Unknown field tag and bad magic reject.
  assert.throws(() => readGan(ganBytes({sequences: [[[[30999, 1]]]]})), /Invalid Siglus GAN/);
  const badMagic = ganBytes({sequences: [[[[30100, 1]]]]});
  new DataView(badMagic.buffer).setInt32(4, 10001, true);
  assert.throws(() => readGan(badMagic), /Invalid Siglus GAN/);
});

// ---------------------------------------------------------------------------
// DBS synthetic builder (literal-only LZ; mask/outer XOR mirror dbs.ts)
// ---------------------------------------------------------------------------

function buildDbs({encoding = 0, strings = ['Zeta', 'Beta'], nums = [11, 22]} = {}) {
  const rowIdsOff = 28;
  const colHdrOff = rowIdsOff + 8;
  const dataOff = colHdrOff + 16;
  const strOff = dataOff + 16;
  const strBytes = Buffer.concat(strings.map((s) => Buffer.from(`${s}\0`, 'latin1')));
  const paddedLen = Math.ceil((strOff + strBytes.length) / 4) * 4;
  const plain = new Uint8Array(paddedLen);
  const pdv = new DataView(plain.buffer);
  pdv.setUint32(4, 2, true); // rowCount
  pdv.setUint32(8, 2, true); // columnCount
  pdv.setUint32(12, rowIdsOff, true);
  pdv.setUint32(16, colHdrOff, true);
  pdv.setUint32(20, dataOff, true);
  pdv.setUint32(24, strOff, true);
  pdv.setInt32(rowIdsOff, 100, true);
  pdv.setInt32(rowIdsOff + 4, 200, true);
  pdv.setInt32(colHdrOff, 10, true);
  pdv.setUint32(colHdrOff + 4, 0x53, true); // 'S'
  pdv.setInt32(colHdrOff + 8, 20, true);
  pdv.setUint32(colHdrOff + 12, 0x56, true); // 'V'
  // string offsets accumulate by CP932 byte length incl. NUL.
  let rel = 0;
  strings.forEach((s, i) => {
    pdv.setUint32(dataOff + i * 8, rel, true);
    pdv.setInt32(dataOff + i * 8 + 4, nums[i], true);
    rel += Buffer.byteLength(`${s}\0`, 'latin1');
  });
  plain.set(strBytes, strOff);
  for (let i = 0; i < paddedLen / 4; i++) {
    const key =
      dbsMask[(Math.floor(i / 16) % 5) * 5 + ((i % 16) % 5)] >= 0x80 ? 0x7190c70e : 0x499bf135;
    pdv.setUint32(i * 4, (pdv.getUint32(i * 4, true) ^ key) >>> 0, true);
  }
  const lzBody = [];
  for (let i = 0; i < plain.length; i += 8) {
    lzBody.push(0xff);
    for (let j = 0; j < 8 && i + j < plain.length; j++) lzBody.push(plain[i + j]);
  }
  const raw = new Uint8Array(12 + lzBody.length);
  const rdv = new DataView(raw.buffer);
  rdv.setUint32(0, encoding, true);
  rdv.setUint32(4, 8 + lzBody.length, true);
  rdv.setUint32(8, plain.length, true);
  raw.set(lzBody, 12);
  for (let i = 4; i + 4 <= raw.length; i += 4)
    rdv.setUint32(i, (rdv.getUint32(i, true) ^ 0x89f4622d) >>> 0, true);
  return new SiglusDbs(raw);
}

test('DBS: first-match lookups, ASCII fold boundary Z, and full-dword types (0x5ca130)', () => {
  const dbs = buildDbs();
  assert.equal(dbs.getStr(100, 10), 'Zeta');
  assert.equal(dbs.getStr(200, 10), 'Beta');
  assert.equal(dbs.getNum(100, 20), 11);
  assert.equal(dbs.getNum(200, 20), 22);
  assert.equal(dbs.findNum(20, 22), 200);
  assert.equal(dbs.findNum(20, 99), -1);
  assert.equal(dbs.findStr(10, 'Beta', true), 200);
  assert.equal(dbs.findStr(10, 'beta', true), -1, 'find_str_real is case-sensitive (0x5ca2d0)');
  // Native fold leaf 0x6bbaf0 maps U+0041..U+005A inclusive: 'Z' folds.
  assert.equal(dbs.findStr(10, 'zeta', false), 100);
  assert.equal(dbs.findStr(10, 'ZETA', false), 100);
  assert.equal(dbs.checkColumn(10), 2);
  assert.equal(dbs.checkColumn(20), 1);
  assert.equal(dbs.hasRow(100 | 0x100000000), true, 'int32 coercion of row ids');
});

// ---------------------------------------------------------------------------
// OVK / OWP synthetic
// ---------------------------------------------------------------------------

test('OVK: partial trailing entry zero-fills id (ceil table walk, 0x611370)', async () => {
  // count=2, file holds entry0 (16B) + only the size dword of entry1.
  const bytes = new Uint8Array(24);
  const dv = new DataView(bytes.buffer);
  dv.setInt32(0, 2, true);
  dv.setUint32(4, 4, true); // entry0 size
  dv.setUint32(8, 20, true); // entry0 offset
  dv.setUint32(12, 7, true); // entry0 id
  dv.setUint32(16, 0, true);
  dv.setUint32(20, 777, true); // entry1 partial: size dword only
  const idx = await ovkIndex(fakeSource(bytes));
  assert.deepEqual(idx.get(7), {offset: 20, size: 4});
  assert.deepEqual(idx.get(0), {offset: 0, size: 777}, 'partial entry id zero-filled');
  // Negative count is an empty table (signed jle at 0x6119e3).
  const neg = new Uint8Array(4);
  new DataView(neg.buffer).setInt32(0, -1, true);
  assert.equal((await ovkIndex(fakeSource(neg))).size, 0);
});

test('OWP: XOR key derivation, plain passthrough, and magic rejection', async () => {
  const plain = Uint8Array.of(0x4f, 0x67, 0x67, 0x53, 1, 2, 3, 4);
  const encoded = plain.map((b) => b ^ 0x5a);
  assert.deepEqual(decodeOwp(encoded.slice()), plain);
  const passthrough = plain.slice();
  assert.equal(decodeOwp(passthrough), passthrough, 'key 0 returns the input buffer');
  assert.throws(() => decodeOwp(Uint8Array.of(1, 2, 3, 4)), /Invalid Siglus OWP/);
  // readOvk header validation on a synthetic bank entry.
  const bank = new Uint8Array(4 + 16 + 8);
  const dv = new DataView(bank.buffer);
  dv.setInt32(0, 1, true);
  dv.setUint32(4, 8, true);
  dv.setUint32(8, 20, true);
  dv.setUint32(12, 59, true);
  bank.set(
    plain.map((b) => b ^ 0xaa),
    20,
  );
  const idx = await ovkIndex(fakeSource(bank));
  assert.deepEqual(
    await readOvk(fakeSource(bank), idx.get(59)),
    plain.map((b) => b),
  );
});

// ---------------------------------------------------------------------------
// OMV header synthetic
// ---------------------------------------------------------------------------

function omvHeaderBytes({
  mode = 1,
  width = 640,
  height = 360,
  pages = 2,
  frames = 3,
  word = 257,
} = {}) {
  const bytes = new Uint8Array(512);
  const dv = new DataView(bytes.buffer);
  dv.setUint16(4, word, true);
  dv.setUint32(40, mode, true);
  dv.setUint32(44, width, true);
  dv.setUint32(48, height, true);
  dv.setUint32(60, 33, true);
  dv.setUint32(76, pages, true);
  dv.setUint32(80, frames, true);
  return bytes;
}

test('OMV header: table offset arithmetic and convertible-mode dims (0x6f67f0)', () => {
  const hdr = readOmvHeader(omvHeaderBytes({}));
  assert.equal(hdr.offset, 168 + 2 * 28 + 3 * 32, 'page/frame entry table stride');
  assert.equal(hdr.frameTime, 0.033);
  assert.throws(() => readOmvHeader(omvHeaderBytes({word: 256})), /Unsupported Siglus OMV/);
  assert.throws(() => readOmvHeader(omvHeaderBytes({width: 0})), /Invalid Siglus OMV/);
  // Non-convertible modes store zero dims unchecked (equality-only dispatch).
  const odd = readOmvHeader(omvHeaderBytes({mode: 9, width: 0, height: 0, pages: 0, frames: 0}));
  assert.equal(odd.mode, 9);
  assert.equal(odd.offset, 168);
});

// ---------------------------------------------------------------------------
// Tone curve synthetic (.tcr shipped form)
// ---------------------------------------------------------------------------

test('tonecurve: count 256 boundary parses, adjustment clamps to [-100,0] (0x6b30f0)', () => {
  const plainSize = 0x40 + 3 * 256;
  const slot = 8 + 256 * 4;
  const bytes = new Uint8Array(slot + plainSize + 4);
  const dv = new DataView(bytes.buffer);
  dv.setInt32(4, 256, true);
  dv.setUint32(8, slot, true); // slot 0 offset; remaining slots zero-skip
  dv.setUint32(slot, 1, true); // mode 1 (adjustment present)
  for (let i = 0; i < 256; i++) {
    bytes[slot + 0x40 + i] = i;
    bytes[slot + 0x40 + 256 + i] = 255 - i;
    bytes[slot + 0x40 + 512 + i] = (i * 7) & 0xff;
  }
  dv.setInt32(slot + plainSize, -200, true);
  const curves = readSiglusToneCurves(bytes);
  assert.equal(curves.size, 1, 'count == 256 must still parse (guard is > 256)');
  assert.equal(curves.get(0).channels[0][10], 10);
  assert.equal(curves.get(0).channels[1][10], 245);
  assert.equal(curves.get(0).monochrome, 1, 'adjustment -200 clamps to -100 -> percent 0');
  // Count 257 logs and returns no curves (0x6b319e).
  dv.setInt32(4, 257, true);
  assert.equal(readSiglusToneCurves(bytes).size, 0);
});

// ---------------------------------------------------------------------------
// Corpus sweep validator synthetic contracts (tools/siglus-corpus-sweep.mjs)
// ---------------------------------------------------------------------------

test('corpus validator: .tcr bucket, OVK entry magic, G00 type>=4/type3/all-cuts', async () => {
  // .tcr (anemoi tcdata.tcr) lands in the tct bucket, not skipped.
  const tone = new Uint8Array(8 + 256 * 4 + 0x40 + 3 * 256);
  const tdv = new DataView(tone.buffer);
  tdv.setInt32(4, 256, true);
  tdv.setUint32(8, 8 + 256 * 4, true);
  const tcr = await validateAssetSource('dat/tcdata.tcr', fakeSource(tone));
  assert.equal(tcr.bucket, 'tct');
  assert.equal(tcr.ok, true, tcr.error);

  // OVK: good entry header validates; one flipped payload byte fails.
  const bank = new Uint8Array(28);
  const bdv = new DataView(bank.buffer);
  bdv.setInt32(0, 1, true);
  bdv.setUint32(4, 8, true);
  bdv.setUint32(8, 20, true);
  bdv.setUint32(12, 59, true);
  const ogg = Uint8Array.of(0x4f, 0x67, 0x67, 0x53, 9, 9, 9, 9).map((b) => b ^ 0xaa);
  bank.set(ogg, 20);
  const good = await validateAssetSource('koe/z0001.ovk', fakeSource(bank));
  assert.equal(good.ok, true, good.error);
  const corrupt = bank.slice();
  corrupt[21] ^= 0x01;
  const bad = await validateAssetSource('koe/z0001.ovk', fakeSource(corrupt));
  assert.equal(bad.ok, false);
  assert.match(bad.error, /bad OggS magic/);

  // G00 type >= 4: native empty success (0x6f1150), not an error.
  const head4 = new Uint8Array(64);
  head4[0] = 4;
  new DataView(head4.buffer).setUint16(1, 1, true);
  new DataView(head4.buffer).setUint16(3, 1, true);
  const t4 = await validateAssetSource('g00/x.g00', fakeSource(head4), {decodeG00Full: true});
  assert.equal(t4.ok, true, t4.error);
  assert.equal(t4.detail.count, 0);

  // G00 Type 3 full file validates through the JPEG branch.
  const jpg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3);
  const encJpg = jpg.slice();
  xorCycle(encJpg, imageXor);
  const file3 = new Uint8Array(5 + encJpg.length);
  file3[0] = 3;
  new DataView(file3.buffer).setUint16(1, 4, true);
  new DataView(file3.buffer).setUint16(3, 4, true);
  file3.set(encJpg, 5);
  const t3 = await validateAssetSource('g00/y.g00', fakeSource(file3), {decodeG00Full: true});
  assert.equal(t3.ok, true, t3.error);

  // G00 Type 2: a bad SECOND cut fails validation (all cuts, not cut 0).
  const goodCut = type2Cut({
    w: 2,
    h: 2,
    chips: [{left: 0, top: 0, cw: 2, ch: 2, pixels: new Uint8Array(16)}],
  });
  const badCut = type2Cut({
    w: 2,
    h: 2,
    chips: [{left: 1, top: 0, cw: 2, ch: 2, pixels: new Uint8Array(16)}],
  });
  const rawTable = (cuts) => {
    const offset = 4 + cuts.length * 8;
    const total = offset + cuts.reduce((n, c) => n + c.length, 0);
    const data = new Uint8Array(total);
    const dv2 = new DataView(data.buffer);
    dv2.setUint32(0, cuts.length, true);
    let at = offset;
    cuts.forEach((cut, i) => {
      dv2.setUint32(4 + i * 8, at, true);
      dv2.setInt32(8 + i * 8, cut.length, true);
      data.set(cut, at);
      at += cut.length;
    });
    return data;
  };
  const file2 = (cuts) => {
    const packed = packLiteralOnly(rawTable(cuts));
    const file = new Uint8Array(9 + cuts.length * 24 + packed.length);
    const dv2 = new DataView(file.buffer);
    file[0] = 2;
    dv2.setUint16(1, 2, true);
    dv2.setUint16(3, 2, true);
    dv2.setInt32(5, cuts.length, true);
    file.set(packed, 9 + cuts.length * 24);
    return file;
  };
  const ok2 = await validateAssetSource('g00/z.g00', fakeSource(file2([goodCut, goodCut])), {
    decodeG00Full: true,
  });
  assert.equal(ok2.ok, true, ok2.error);
  assert.equal(ok2.detail.count, 2);
  const bad2 = await validateAssetSource('g00/z.g00', fakeSource(file2([goodCut, badCut])), {
    decodeG00Full: true,
  });
  assert.equal(bad2.ok, false, 'invalid second cut must fail the whole file');
});

// ---------------------------------------------------------------------------
// Minigame multi-turn runtime (objbtngroup select/cancel/free cycle)
// ---------------------------------------------------------------------------

test('minigame turns: alloc, select, cancel-select, free, guarded reuse stay finite', async () => {
  const {SiglusPlayer} = await import('../dist/engines/siglus/player.js');
  const live = {hit: -1, pushed: -1};
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    game: {
      config: new Map([
        ['FLAG.CNT', '4'],
        ['COUNTER.CNT', '4'],
      ]),
    },
    display: {
      buttonState: (_group, pressed) => (pressed ? live.pushed : live.hit),
      syncObjectButtonGroups: () => {},
      clearSystemObjects: () => {},
    },
    excallAllocated: false,
    systemObjects: undefined,
    systemBackObjects: undefined,
    excallFlags: new Map(),
    excallFlagSize: undefined,
    excallJoypadModeOverride: -1,
    worldsByPage: new Map(),
    stageEffects: new Map(),
    systemCounters: new Map(),
    sceneCounters: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    groupProps: new Map(),
    unhandledCommands: new Map(),
    pendingButtonCalls: [],
    waitingForPage: false,
    decisionReady: undefined,
    renderObjects: async () => {},
    nextInput: async () => 0,
    releaseUnusedObjectMovies: () => {},
  });
  const call = (path, ...args) =>
    player.command({path, args, named: [], scene: '___mng_hhp', line: 1});
  const finite = (v, label) => assert.ok(Number.isFinite(v), `${label} must be finite, got ${v}`);

  // Turn 0: EXCALL alloc (member 4 -> leaf 0x5cb5f0 via dispatcher 0x54cf80).
  finite(await call([65, 4]), 'alloc');
  // Turn 1: plain select (op 0 -> JT[2] start 0x566a20) decides button 3.
  player.nextInput = async () => {
    assert.equal(
      player.activeGroups.has(100001),
      true,
      'EXCALL select polls the +100000 partition group',
    );
    player.choose({id: 3, group: 100001});
    return 0;
  };
  const turn1 = await call([65, 1, 6, -1, 1, 0]);
  finite(turn1, 'turn1 result');
  assert.equal(turn1, 3);
  assert.equal(player.activeGroups.has(100001), false, 'select ends its group');
  // Turn 2: cancel select (op 1 -> JT[10] start_cancel 0x566a4b) with SE 7.
  player.nextInput = async () => {
    assert.equal(player.cancelGroups.has(100002), true, 'cancel flag +0x143 while polling');
    assert.equal(player.groupCancelSe.get(100002), 7, 'cancel_se +0x130 while polling');
    player.choose({id: -1, group: 100002}, true);
    return 0;
  };
  const turn2 = await call([65, 1, 6, -1, 2, 1], 7);
  finite(turn2, 'turn2 result');
  assert.equal(turn2, -1);
  // Turn 3: EXCALL free (member 5 -> leaf 0x5cb710); guarded forms then
  // return handled zero (success tail 0x54d3ff), never poll or throw.
  finite(await call([65, 5]), 'free');
  player.nextInput = async () => {
    throw new Error('guarded select must not poll');
  };
  assert.equal(await call([65, 1, 6, -1, 1, 10], 3), 0, 'guarded start_cancel after free');
  assert.equal(await call([65, 1, 6, -1, 1, 0]), 0, 'guarded select after free');
  assert.equal(player.unhandledCommands.size, 0, 'every turn handled');
});

// ---------------------------------------------------------------------------
// WebGL2 snapshot repeated evaluation (minigame stage turns)
// ---------------------------------------------------------------------------

test('webgl snapshot: repeated turn evaluations stay clean with stable quads', () => {
  const graphic = () => ({image: null, width: 100, height: 50, x: 0, y: 0, centerX: 0, centerY: 0});
  const player = {
    objects: [
      new Map([
        [0, {name: 'bg', frames: [graphic()], x: 0, y: 0, visible: true, pattern: 0, order: 0}],
        [
          1,
          {
            name: 'btn',
            frames: [graphic()],
            x: 10,
            y: 10,
            visible: true,
            pattern: 0,
            order: 1,
            button: {id: 5, group: 0},
          },
        ],
      ]),
      new Map(),
    ],
    messageObjects: new Map(),
    messageFaces: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    excallAllocated: false,
    excallFlags: new Map(),
    excallJoypadModeOverride: -1,
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupProps: new Map(),
    frameActions: new Map(),
  };
  for (const now of [10000, 10016, 10500]) {
    const snap = evaluateWebGlSnapshot(player, {now, width: 800, height: 600});
    assert.deepEqual(snap.errors, [], `turn ${now} errors`);
    assert.deepEqual(snap.violations, [], `turn ${now} violations`);
    assert.equal(snap.quads, 2, `turn ${now} quad count`);
    assert.ok(snap.probes >= 4);
  }
});

// ---------------------------------------------------------------------------
// Headless configuration/stage contract (the deep-sweep harness bugs)
// ---------------------------------------------------------------------------

test('headless contract: real configuration surface and stage focus in all factories', () => {
  for (const method of [
    'screen',
    'autoMode',
    'font',
    'moviePlayer',
    'joypad',
    'shareCapture',
    'pickCaptureBmp',
  ]) {
    assert.equal(
      typeof SiglusConfiguration.prototype[method],
      'function',
      `SiglusConfiguration.prototype.${method}`,
    );
  }
  const factories = [
    '../tools/siglus-anemoi-sweep.mjs',
    '../tools/siglus-headless-oracle.mjs',
    '../tests/helpers/siglus-headless-boot.mjs',
  ];
  for (const rel of factories) {
    const text = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    for (const name of [
      'screen',
      'autoMode',
      'font',
      'moviePlayer',
      'joypad',
      'shareCapture',
      'pickCaptureBmp',
    ]) {
      assert.ok(text.includes(`${name}: async`), `${rel} configuration stub defines ${name}:`);
    }
    assert.ok(
      !text.includes('openScreen: async'),
      `${rel} must not keep the stale openScreen stub`,
    );
    assert.ok(text.includes('focus() {}'), `${rel} stage stub defines focus()`);
    assert.ok(
      text.includes('setPointerCapture() {}'),
      `${rel} stage stub defines setPointerCapture()`,
    );
  }
});

test(
  'PE pin: syscom dispatcher case blocks jump to the shared success tail 0x56db0f',
  {skip: optionalExe},
  () => {
    const bytes = fs.readFileSync(exe);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), binary.sha256);
    const image = PeImage.parse(bytes);
    const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
    const relTarget = (at, len) => at + len + bytes.readInt32LE(offset(at + len - 4, 4));
    // Case 3 block at 0x56c067 ends with jmp to the success tail.
    assert.equal(relTarget(0x56c06c, 5), 0x56db0f, 'case block jmp -> success tail');
  },
);

// ---------------------------------------------------------------------------
// Corpus-backed checks (skip cleanly when the anemoi volume is unmounted)
// ---------------------------------------------------------------------------

test(
  'corpus: helper headless player serves syscom 138/140/142 without throwing',
  {skip: optionalGame},
  async () => {
    const {createHeadlessPlayer, loadHeadlessGame} =
      await import('../tests/helpers/siglus-headless-boot.mjs');
    const {game, files, getG00Meta} = await loadHeadlessGame(gameDir);
    const player = createHeadlessPlayer(game, files, getG00Meta, {});
    assert.equal(typeof player.configuration.screen, 'function');
    assert.equal(typeof player.display.stage.focus, 'function');
    for (const member of [138, 140, 142]) {
      const result = await player.command({
        path: [63, member],
        args: [],
        named: [],
        scene: '__sys_config_system',
        line: 62,
      });
      assert.equal(result, 0, `syscom ${member} handled via cancelled dialog stub`);
    }
  },
);

test(
  'corpus: 9999 debug caller enters a minigame scene and returns to caller flow',
  {skip: optionalGame},
  async () => {
    const {bootHeadlessGame, loadHeadlessGame} =
      await import('../tests/helpers/siglus-headless-boot.mjs');
    const {game, files, getG00Meta} = await loadHeadlessGame(gameDir);
    let sawMinigame = false;
    let sawReturn = false;
    await bootHeadlessGame(game, files, getG00Meta, {
      entryScene: '9999_テスト高橋',
      entry: 0,
      maxPages: 40,
      maxCommands: 300000,
      timeoutMs: 20000,
      choicePick: 0,
      maxPollTicks: 20000,
      verifySaveAtPages: new Set(),
      onCommand: (player, cmd) => {
        const scene = cmd.scene ?? '';
        if (!scene) return;
        const isMinigame = scene.startsWith('___mng_');
        if (isMinigame) sawMinigame = true;
        else if (sawMinigame) sawReturn = true;
        if (sawMinigame && sawReturn) player.controller.abort(new Error('MINIGAME_RETURN_SEEN'));
      },
    });
    assert.ok(sawMinigame, 'debug caller entered a ___mng_* scene');
    assert.ok(sawReturn, 'control returned to a non-minigame scene after the minigame call');
  },
);

test(
  'corpus: shipped urace DBS first-match scans and tcdata.tcr curves parse',
  {skip: optionalGame},
  () => {
    const dbs = new SiglusDbs(fs.readFileSync(path.join(gameDir, 'dat/urace_uma.dbs')));
    assert.ok(dbs.rowCount > 0 && dbs.columnCount > 0);
    for (const col of dbs.columns) {
      const expect = col.typeCode === 0x56 ? 1 : col.typeCode === 0x53 ? 2 : 0;
      assert.equal(dbs.checkColumn(col.id), expect, `checkColumn(${col.id})`);
    }
    // First-match scan agreement on one numeric column (sentinel rows are
    // part of the native scan, so expected is computed by scanning cells).
    const numCol = dbs.columns.find((c) => c.typeCode === 0x56);
    assert.ok(numCol, 'urace_uma has a V column');
    const value = dbs.getNum(dbs.rowIds[0], numCol.id);
    let expected = -1;
    for (let r = 0; r < dbs.rowCount; r++) {
      if (dbs.getNum(dbs.rowIds[r], numCol.id) === value) {
        expected = dbs.rowIds[r];
        break;
      }
    }
    assert.equal(dbs.findNum(numCol.id, value), expected);
    const curves = readSiglusToneCurves(fs.readFileSync(path.join(gameDir, 'dat/tcdata.tcr')));
    assert.equal(curves.size, 3, 'anemoi tcdata.tcr ships 3 tone curves');
  },
);
