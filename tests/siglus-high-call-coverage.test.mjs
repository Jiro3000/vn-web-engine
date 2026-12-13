import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusAudio} from '../dist/engines/siglus/audio.js';
import {executeSiglusChrkoeCommand} from '../dist/engines/siglus/audio-dispatch.js';
import {siglusSetMessageButtonProperty} from '../dist/engines/siglus/display-mwnd.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {siglusProperty, siglusStagePath} from '../dist/engines/siglus/object-properties.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {weatherParticle} from '../dist/engines/siglus/weather.js';

// PE-pinned + runtime boundary contracts for the Top 10 Unexercised High-Call
// entries printed by `node tools/siglus-contract-audit.mjs --skip-corpus`
// (ledger entries with 0 tests / 0 browser at audit time), verified against
// raw x86 in anemoi SiglusEngine.exe 1.1.141.3
// (`/usr/bin/objdump -d --x86-asm-syntax=intel`, SHA-256 checked before any
// PE read; the binary is never executed):
//
//   cmd:63.187                       syscom chrkoe init level (dispatcher
//                                    0x569f60, JT[187]=0x56c97b)
//   cmd:63.242                       syscom end_game (JT[242]=0x56a882 ->
//                                    leaf 0x66caa0)
//   prop:37.2.-1.*.145               stage.object mask (JT[145]=0x55a0e2,
//                                    raw dword +0x9b8)
//   prop:37.2.-1.*.23                stage.object color_rate
//                                    (JT[23]=0x55a00e -> clamp leaf 0x558c50,
//                                    field +0x90c)
//   prop:65.-1.*.1.2.-1.*.55         excall.stage.object order
//                                    (JT[55]=0x5595ca, raw dword +0x39c)
//   cmd:37.2.-1.*.75.0               stage.object bright_eve.set
//                                    (JT[75]=0x55a712 -> intEvent leaf
//                                    0x55db90 on +0x82c)
//   cmd:38.2.-1.*.130                stage.object set_weather_param_type_a
//                                    (JT[130]=0x55bdc8, type gate +0x1ac==4,
//                                    named bound 0xe, restart leaf 0x6055c0)
//   cmd:65.-1.*.1.2.-1.*.93.-1.*.72.4
//                                    excall child tr_eve.wait
//                                    (JT[72]=0x55a67e -> 0x55db90 on +0x7a8)
//   cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.-1.*.38
//                                    excall grandchild create
//                                    (JT[38]=0x55abed -> init 0x5f5010,
//                                    load 0x5fa4b0, patno 0x5ff2c0)
//   prop:38.3.-1.*.32.-1.*.0         stage.mwnd button visible (mwnd
//                                    dispatcher 0x553e80, JT[37]=0x555122 ->
//                                    object receiver 0x559200 on +0x490,
//                                    object property 0)
//
// The `65.-1.*...` / `38.3...` ledger IDs preserve the corpus scanner's
// raw `-1.*` deref chains; runtime invocation paths below use the resolved
// forms produced by siglusStagePath (native excall routing at 0x54d0cc /
// 0x54d102), with the stagePath pins asserted alongside.
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

function openAnemoi() {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const byte = (va) => bytes[offset(va, 1)];
  const operand = (at, expected) => {
    const va = u32(at);
    assert.equal(va, expected, 'operand at 0x' + at.toString(16));
    return va;
  };
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  const callTarget = (at) => at + 5 + (u32(at + 1) | 0);
  return {u32, byte, operand, bodyHash, callTarget};
}

// --- PE pins ---------------------------------------------------------------

test(
  'PE: syscom/object/mwnd dispatcher bounds, tables and the 10 target slots (cmd:63.187 cmd:63.242 prop:*.145 prop:*.23 prop:*.55 cmd:*.75.0 cmd:*.130 cmd:*.72.4 cmd:*.38 prop:*.32.*.0)',
  {skip: optional},
  () => {
    const {byte, operand, u32} = openAnemoi();
    // Syscom dispatcher 0x569f60: `cmp eax,0x154` at 0x569f9c, unsigned
    // `ja` default at 0x569fa1, `jmp [4*eax+0x56db3c]` at 0x569fa7.
    assert.equal(u32(0x569f9d), 0x154, 'syscom bound imm at 0x569f9c');
    const syscomTable = operand(0x569faa, 0x56db3c);
    assert.equal(u32(syscomTable + 187 * 4), 0x56c97b, 'cmd:63.187 JT slot');
    assert.equal(u32(syscomTable + 242 * 4), 0x56a882, 'cmd:63.242 JT slot');
    // Object dispatcher 0x5593a0: `cmp [ecx],0xc1` at 0x559468, `ja` at
    // 0x55946e, `jmp [4*edx+0x55ca08]` at 0x559476.
    assert.equal(u32(0x55946a), 0xc1, 'object bound imm at 0x559468');
    const objectTable = operand(0x559479, 0x55ca08);
    const objectSlots = new Map([
      [23, 0x55a00e],
      [38, 0x55abed],
      [55, 0x5595ca],
      [72, 0x55a67e],
      [75, 0x55a712],
      [130, 0x55bdc8],
      [145, 0x55a0e2],
    ]);
    for (const [index, target] of objectSlots) {
      assert.equal(u32(objectTable + index * 4), target, 'object JT[' + index + ']');
    }
    // MWND element dispatcher 0x553e80: `add eax,5` at 0x553efc,
    // `cmp eax,0x5b / ja` error at 0x553eff, `jmp [4*eax+0x555520]` at
    // 0x553f08. Member 32 lands on index 37.
    assert.equal(byte(0x553f01), 0x5b, 'mwnd bound imm8 at 0x553eff');
    const mwndTable = operand(0x553f0b, 0x555520);
    assert.equal(u32(mwndTable + 37 * 4), 0x555122, 'mwnd member 32 JT slot');
  },
);

test(
  'PE: syscom 187/242 handler bodies and leaf pins (cmd:63.187 cmd:63.242)',
  {skip: optional},
  () => {
    const {bodyHash, byte, callTarget, u32} = openAnemoi();
    // 187 init-character-level (0x56c97b..0x56c9cc): signed index test
    // (`js` success at 0x56c983), vector count via `sar eax,3` at
    // 0x56c99c, cfg count bound `[edx+0x1405c]` at 0x56c9ad, default load
    // `[edx+8*eax+0xf894]` at 0x56c9bc (72-byte cfg records), store to the
    // mixer vector `[esi+8*ecx+4]` at 0x56c9c3.
    assert.equal(
      bodyHash(0x56c97b, 0x51),
      '9c0e01a21554a1a5957da2cb8b317770f6360e004ad4a8e908b261ecafb1d58f',
    );
    assert.equal(byte(0x56c99e), 3, '187 count sar imm at 0x56c99c');
    assert.equal(u32(0x56c9af), 0x1405c, '187 cfg-count disp at 0x56c9ad');
    assert.equal(u32(0x56c9bf), 0xf894, '187 default-level disp at 0x56c9bc');
    // 242 end_game case (0x56a882..0x56a8c2) and leaf 0x66caa0: the
    // dispatcher reads the arg0 slot ([ecx+8], setne -> cl) and the arg2
    // slot ([ecx+0x2d0], stride 0x164) as the SE flag pushed to the leaf;
    // the leaf prompts via 0x61ab30 when cl is set (IDNO cmp 7 at
    // 0x66cad7), plays SE.004 (ecx=4 at 0x66cb02 -> 0x6812b0) when the
    // stack byte is set, and writes the end slot via 0x66c230 (cl=1) only
    // when the snapshot stack is nonempty (cmp [ecx+0x98]/[ecx+0x9c] at
    // 0x66cb12).
    assert.equal(
      bodyHash(0x56a882, 0x40),
      '80f3857414c76602479806142f5e8c9de2edb5b2177d7436f83241dbc2689866',
    );
    assert.equal(
      bodyHash(0x66caa0, 0x96),
      '61c87821f9b60f6d3baeafb72992cacc29d7780d012804943fdc5e0a386fe618',
    );
    assert.equal(callTarget(0x66cad2), 0x61ab30, '242 prompt call at 0x66cad2');
    assert.equal(byte(0x66cad9), 7, '242 IDNO cmp imm at 0x66cad7');
    assert.equal(byte(0x66cb03), 4, '242 SE.004 ecx imm at 0x66cb02');
    assert.equal(callTarget(0x66cb07), 0x6812b0, '242 SE play call at 0x66cb07');
    assert.equal(u32(0x66cb14), 0x98, '242 snapshot begin disp at 0x66cb12');
    assert.equal(u32(0x66cb1a), 0x9c, '242 snapshot end disp at 0x66cb18');
    assert.equal(callTarget(0x66cb22), 0x66c230, '242 end-write call at 0x66cb22');
  },
);

test(
  'PE: object property/event handler bodies for 145/23/55/75/72 (prop:37.2.-1.*.145 prop:37.2.-1.*.23 prop:65.-1.*.1.2.-1.*.55 cmd:37.2.-1.*.75.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.72.4)',
  {skip: optional},
  () => {
    const {bodyHash, callTarget, u32} = openAnemoi();
    // 145 mask: getter `[esi+0x9b8]` at 0x55a0ec, raw setter store at
    // 0x55a10b (edi form 0 = get, 1 = set, other forms fall to success).
    assert.equal(
      bodyHash(0x55a0e2, 0x34),
      'a3d89dad589f51efd145c8723a65cc5d37902064b616700b2df3c53fbd0c0941',
    );
    assert.equal(u32(0x55a0ee), 0x9b8, '145 get disp at 0x55a0ec');
    assert.equal(u32(0x55a10d), 0x9b8, '145 set disp at 0x55a10b');
    // 23 color_rate: getter `[esi+0x90c]` at 0x55a018, setter call
    // 0x558c50 at 0x55a039; the leaf stores 0 for negative input (`jns`
    // at 0x558c58) and cmovg-clamps to 0xff (mov edx,0xff at 0x558c68,
    // `cmovg` at 0x558c6f, store `[ecx+0x90c]` at 0x558c72).
    assert.equal(
      bodyHash(0x55a00e, 0x35),
      '164cae8ce83799fd1886c64c2c65c8872e9aea683aa6eada6684371bed7b178b',
    );
    assert.equal(u32(0x55a01a), 0x90c, '23 get disp at 0x55a018');
    assert.equal(callTarget(0x55a039), 0x558c50, '23 setter call at 0x55a039');
    assert.equal(
      bodyHash(0x558c50, 0x2c),
      '5da4be939e1fe924f9e3b391b3a8b2a9372e65fc819313d66a0e0928f72e5289',
    );
    assert.equal(u32(0x558c69), 0xff, '23 clamp imm at 0x558c68');
    assert.equal(u32(0x558c74), 0x90c, '23 clamp store disp at 0x558c72');
    // 55 order: getter `[esi+0x39c]` at 0x5595d4, raw setter store at
    // 0x5595f3 — no clamp leaf.
    assert.equal(
      bodyHash(0x5595ca, 0x34),
      'c7ba4c8d4e978643088954e84168daa01c157f32c5f85fc9209c0e4868245509',
    );
    assert.equal(u32(0x5595d6), 0x39c, '55 get disp at 0x5595d4');
    assert.equal(u32(0x5595f5), 0x39c, '55 set disp at 0x5595f3');
    // 75 bright_eve / 72 tr_eve: `lea ecx,[esi+0x82c]` / `[esi+0x7a8]`
    // into the shared intEvent leaf 0x55db90.
    assert.equal(
      bodyHash(0x55a712, 0x25),
      '71a7d7cc1811de1fb2fbc7e29e3af9fe2e9bd014b5be685ff9f97a187c003cbf',
    );
    assert.equal(u32(0x55a726), 0x82c, '75 channel disp at 0x55a724');
    assert.equal(callTarget(0x55a72a), 0x55db90, '75 leaf call at 0x55a72a');
    assert.equal(
      bodyHash(0x55a67e, 0x25),
      'c535e0e99bea47477b3a5c4a9ea7019f46fe2189f095288d4bfcf8c82dc27c91',
    );
    assert.equal(u32(0x55a692), 0x7a8, '72 channel disp at 0x55a690');
    assert.equal(callTarget(0x55a696), 0x55db90, '72 leaf call at 0x55a696');
    // intEvent leaf op 0 (set) block 0x55dbe1: named-0 scan overrides the
    // base value, then target/duration/delay/easing dwords are stored
    // unclamped ([edi+0xc]=arg1 at 0x55dc1e, [edi+0x10]=arg2 at
    // 0x55dc2b, [edi+0x24]=arg3 at 0x55dc3e, [edi+0x28]=0 real flag).
    assert.equal(
      bodyHash(0x55dbe1, 0x6a),
      '47f3f180229ff29503f8c1132fa249b8f499d5d40ef17930c9aa679306754760',
    );
  },
);

test(
  'PE: weather 130, create 38 and mwnd button delegation bodies (cmd:38.2.-1.*.130 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.-1.*.38 prop:38.3.-1.*.32.-1.*.0)',
  {skip: optional},
  () => {
    const {bodyHash, byte, callTarget, u32} = openAnemoi();
    // 130 weather type_a (0x55bdc8..0x55bfda): zeroed locals with scale
    // defaults 1000 (0x55be14/0x55be1e) and hold-cycle 45000 (0x55be28);
    // named scan bound `cmp ecx,0xe / ja` at 0x55be42 over table
    // 0x55cd10; type gate `cmp [esi+0x1ac],4 / jne` at 0x55bf0b; mode
    // store `[esi+0x20c]=1` at 0x55bf9d; restart call 0x6055c0 at
    // 0x55bfd0.
    assert.equal(
      bodyHash(0x55bdc8, 0x212),
      '62e73c30d0bef3ee4cec448f8e3d2bb8610806c9afd0f59238a223260c2ea8ed',
    );
    assert.equal(u32(0x55be1a), 1000, '130 scale default imm at 0x55be14');
    assert.equal(u32(0x55be24), 1000, '130 scale default imm at 0x55be1e');
    assert.equal(u32(0x55be2e), 0xafc8, '130 hold-cycle 45000 imm at 0x55be28');
    assert.equal(byte(0x55be44), 0xe, '130 named bound imm8 at 0x55be42');
    assert.equal(byte(0x55bf11), 4, '130 type-gate imm8 at 0x55bf0b');
    assert.equal(callTarget(0x55bfd0), 0x6055c0, '130 restart call at 0x55bfd0');
    // 38 create (0x55abed..0x55acd6): init(1) call 0x5f5010 at 0x55ac0d,
    // empty-name check `cmp [ebp-0x30],0` at 0x55ac12 (sev10 log at
    // 0x55ac18), graphic load 0x5fa4b0 at 0x55ac5f, patno setter
    // 0x5ff2c0 at 0x55ac84 (arg4 slot [eax+0x598]).
    assert.equal(
      bodyHash(0x55abed, 0xe9),
      'e389851b2685d3d4ae53bbf18f7a3e4704b670401b89caf80fa86b60146fbe36',
    );
    assert.equal(callTarget(0x55ac0d), 0x5f5010, '38 init call at 0x55ac0d');
    assert.equal(callTarget(0x55ac5f), 0x5fa4b0, '38 load call at 0x55ac5f');
    assert.equal(callTarget(0x55ac84), 0x5ff2c0, '38 patno call at 0x55ac84');
    // MWND member 32 delegation (0x555122): `lea ecx,[esi+0x490]` (button
    // receiver) into the shared object receiver 0x559200, which then
    // dispatches object property 0 (visible, setne at 0x559553 in the
    // object dispatcher) for the terminal `.0` segment.
    assert.equal(
      bodyHash(0x555122, 0x24),
      'e35710a3e9ab00c4165484edaf4c2b9e5832ae013836237954554fac5f108c8f',
    );
    assert.equal(u32(0x555135), 0x490, '32 receiver disp at 0x555133');
    assert.equal(callTarget(0x555139), 0x559200, '32 receiver call at 0x555139');
  },
);

// --- Runtime harnesses -------------------------------------------------------

function makeObjectState(overrides = {}) {
  const graphicCalls = [];
  const delayCalls = [];
  let renders = 0;
  const state = {
    game: {config: new Map([['OBJECT.CNT', '64']]), saveKey: 'highcall-test'},
    display: {
      objectGraphic: async (name, pattern) => {
        graphicCalls.push([name, pattern]);
        return {width: 32, height: 16, x: 0, y: 0, centerX: 0, centerY: 0, name, pattern};
      },
      graphicCutCount: async () => 4,
      graphicPixelChannel: () => 7,
      rectangle: (width, height) => ({width, height, x: 0, y: 0, centerX: 0, centerY: 0}),
      numberGraphic: async () => ({width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0}),
      numberedLooseGraphic: async () => undefined,
      savedThumbnail: async () => ({width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0}),
      openMovie: async () => ({playing: false, play() {}, pause() {}, close() {}}),
      buttonState: () => -1,
      offsetMessageButton: () => {},
      setMessageButtonProperty: () => 0,
      setObjectMaskOffset: () => 0,
      getObjectMaskOffset: () => 0,
    },
    objects: [new Map(), new Map()],
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    excallAllocated: true,
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    excallFlags: new Map(),
    namaeValues: new Map(),
    cgFlags: new Map(),
    cgTable: new Map(),
    system: new Map(),
    galleryFlags: new Map(),
    groupProps: new Map(),
    castAnchors: new Map(),
    stageProperties: new Map(),
    unhandledProperties: new Map(),
    usesLegacyIncludes: false,
    frameActions: new Map(),
    frameActionCounters: new Map(),
    messageFont: {name: 'TestFont', bold: false, shadow: 0, showProportional: false},
    renderObjects: async () => {
      renders++;
    },
    delay: async (time, skippable) => {
      delayCalls.push([time, skippable]);
      return 0;
    },
    graphicCalls,
    delayCalls,
    renderCount: () => renders,
    ...overrides,
  };
  return state;
}

const BACK = 37;
const FRONT = 38;

function seed(state, root, id, extra = {}) {
  const object = {...emptyDrawObject(), ...extra};
  (root === BACK ? state.objects[1] : state.objects[0]).set(id, object);
  return object;
}

const objCmd = (state, path, args = [], named = []) =>
  siglusObjectCommand(state, {path, args, named, scene: 't'});

function resetDirty(state) {
  state.objectsDirty = false;
  state.objectMoves = undefined;
  state.systemObjectsDirty = false;
  state.systemObjectMoves = undefined;
}

// --- cmd:63.187 (syscom chrkoe init level) ---------------------------------

test('cmd:63.187 resets the character level to its config default and no-ops out of range', () => {
  // Delegation: member 187 forwards (idx, undefined) to the mixer and
  // returns the success value 0 (native success tail 0x56db0f).
  const calls = [];
  const dispatchState = {
    audio: {
      setCharacterLevel: (group, level) => calls.push(['setCharacterLevel', group, level]),
      setCharacterEnabled: () => {},
      characterLevel: () => 0,
      characterEnabled: () => true,
    },
  };
  assert.equal(executeSiglusChrkoeCommand(dispatchState, 187, [2]), 0);
  assert.equal(executeSiglusChrkoeCommand(dispatchState, 187, []), 0, 'missing arg reads group 0');
  assert.equal(executeSiglusChrkoeCommand(dispatchState, 186, [2, 120]), 0);
  assert.deepEqual(calls, [
    ['setCharacterLevel', 2, undefined],
    ['setCharacterLevel', 0, undefined],
    ['setCharacterLevel', 2, 120],
  ]);

  // Real mixer semantics on a plain receiver: init (187) drops the saved
  // override so characterLevel falls back to the config default loaded by
  // the native handler from `[cfg+0xf894+72*idx]` (0x56c9bc); a group
  // without a default entry falls back to 255.
  const gains = [];
  const audioState = Object.assign(Object.create(SiglusAudio.prototype), {
    characterGroupCount: 3,
    characterDefaults: new Map([[1, {enabled: true, level: 95}]]),
    characterLevels: new Map([
      [1, 120],
      [2, 44],
    ]),
    updateGains: (...args) => gains.push(['updateGains', ...args]),
    saveMix: () => gains.push(['saveMix']),
  });
  const level = (g) => SiglusAudio.prototype.characterLevel.call(audioState, g);
  const setLevel = (g, l) => SiglusAudio.prototype.setCharacterLevel.call(audioState, g, l);
  assert.equal(level(1), 120);
  setLevel(1, undefined);
  assert.equal(level(1), 95, '187 restores the config default (0x56c9bc load)');
  setLevel(2, undefined);
  assert.equal(level(2), 255, 'no default entry falls back to 255');
  const gainsBefore = gains.length;
  setLevel(-1, undefined);
  setLevel(3, undefined);
  setLevel(1.5, 10);
  assert.equal(
    gains.length,
    gainsBefore,
    'negative / >=count / non-integer groups no-op (js/jge at 0x56c983/0x56c9a1)',
  );
  assert.equal(level(1), 95, 'out-of-range resets leave state untouched');
  assert.equal(level(-1), 0);
  assert.equal(level(3), 0);
});

// --- cmd:63.242 (syscom end_game) ------------------------------------------

function makeEndGameState(configEntries = [], extra = {}) {
  const sounds = [];
  const state = {
    game: {
      config: new Map([['END_SAVE.CNT', '1'], ...configEntries]),
      saveKey: 'highcall-endgame',
    },
    audio: {effectStart: (...args) => sounds.push(['effectStart', ...args])},
    endSaves: new Map(),
    savePoint: {version: 1, title: 'SP', timestamp: 5},
    playSystemSound: async (id) => sounds.push(id),
    writeSlot: async (slots, slot, save) => slots.set(slot, save),
    dispose: async () => {
      state.disposed = (state.disposed ?? 0) + 1;
    },
    sounds,
    ...extra,
  };
  return state;
}

const endGame = (state, ...args) =>
  siglusSyscomCommand(state, 242, {path: [63, 242], args, named: [], scene: 't'});

test('cmd:63.242 end_game: confirm gate, SE.004 flag, end-slot write conditions, dispose', async () => {
  // arg0=0 skips the prompt entirely, arg2=1 still plays SE.004
  // (leaf test cl at 0x66cac2, SE call at 0x66cb02).
  const noPrompt = makeEndGameState([], {
    endGameConfirm: async () => {
      throw new Error('must not prompt for arg0=0');
    },
  });
  assert.equal(await endGame(noPrompt, 0, 0, 1), 0);
  assert.deepEqual(noPrompt.sounds, [4], 'arg2 plays SE.004 (0x66cb02)');
  assert.equal(noPrompt.endSaves.get(0).title, 'SP', 'snapshot written to the end slot (0x66c230)');
  assert.ok(noPrompt.endSaves.get(0).timestamp > 5, 'end-save timestamp refreshed');
  assert.equal(noPrompt.disposed, 1);

  // arg2=0: no SE, but the write and dispose still run.
  const silent = makeEndGameState([], {endGameConfirm: async () => true});
  assert.equal(await endGame(silent, 1, 0, 0), 0);
  assert.deepEqual(silent.sounds, [], 'arg2=0 skips SE.004 (stack byte cmp at 0x66cafc)');
  assert.equal(silent.endSaves.get(0).title, 'SP');
  assert.equal(silent.disposed, 1);

  // Headless/short forms: a missing confirm hook proceeds like IDYES and
  // a missing slot writer skips only the write (native write is gated on
  // the nonempty snapshot stack at 0x66cb12, never on the prompt result).
  const bare = makeEndGameState([], {writeSlot: undefined});
  assert.equal(await endGame(bare, 1), 0);
  assert.equal(bare.endSaves.size, 0);
  assert.equal(bare.disposed, 1, 'dispose still runs without a slot writer');
  assert.deepEqual(bare.sounds, [], 'short form has no arg2 SE flag');

  // Confirm cancel (IDNO=7 at 0x66cad7) precedes SE, write and dispose.
  const cancelled = makeEndGameState([], {endGameConfirm: async () => false});
  assert.equal(await endGame(cancelled, 1, 0, 1), 0);
  assert.deepEqual(cancelled.sounds, []);
  assert.equal(cancelled.endSaves.size, 0);
  assert.equal(cancelled.disposed, undefined, 'cancel never reaches the end sequence');
});

// --- prop:37.2.-1.*.145 / prop:37.2.-1.*.23 / prop:65...55 ------------------

test('prop:37.2.-1.*.145 mask stores the raw int32 slot index (default -1)', () => {
  const state = makeObjectState();
  const front = seed(state, FRONT, 5);
  const back = seed(state, BACK, 5, {mask: 3});
  const mask = (root, value) => siglusProperty(state, [root, 2, -1, 5, 145], value);
  assert.equal(mask(FRONT), -1, 'init_param mask default -1 (0x5f670d)');
  assert.equal(mask(BACK), 3);
  resetDirty(state);
  assert.equal(mask(FRONT, 7), 7, 'raw store to +0x9b8 (0x55a10b)');
  assert.equal(state.objectsDirty, true);
  resetDirty(state);
  assert.equal(mask(FRONT, 7), 7);
  assert.equal(state.objectsDirty, false, 'unchanged write stays clean');
  assert.equal(mask(FRONT, 0x1_0000_0007), 7, 'int32 wrap on store');
  assert.equal(mask(FRONT, 3.9), 3, 'float truncates to int32');
  assert.equal(mask(FRONT, -1), -1, 'negative slot index stored raw');
  assert.equal(front.mask, -1);
  assert.equal(back.mask, 3, 'back receiver untouched');
  assert.equal(siglusProperty(state, [FRONT, 2, -1, 99, 145]), 0, 'missing object get reads 0');
});

test('prop:37.2.-1.*.23 color_rate clamps to [0,255] via leaf 0x558c50', () => {
  const state = makeObjectState();
  const front = seed(state, FRONT, 5);
  const back = seed(state, BACK, 5, {colorProps: {colorRate: 77}});
  const rate = (root, value) => siglusProperty(state, [root, 2, -1, 5, 23], value);
  assert.equal(rate(FRONT), 0, 'color_rate default 0 ([esi+0x90c])');
  assert.equal(rate(BACK), 77);
  assert.equal(rate(FRONT, 300), 255, 'cmovg clamp at 0x558c6f');
  assert.equal(rate(FRONT, -5), 0, 'negative stores 0 (jns at 0x558c58)');
  assert.equal(rate(FRONT, 128), 128);
  resetDirty(state);
  assert.equal(rate(FRONT, 128), 128);
  assert.equal(state.objectsDirty, false, 'unchanged clamped write stays clean');
  assert.equal(rate(FRONT, 12.9), 12, 'float truncates before clamp');
  assert.equal(front.colorProps.colorRate, 12);
  assert.equal(back.colorProps.colorRate, 77, 'back receiver untouched');
});

test('prop:65.-1.*.1.2.-1.*.55 excall order stores raw with no clamp', () => {
  // Raw ledger chain [65,-1,idx,1,2,-1,id,55] with idx != 0 resolves to
  // the EXCALL front stage [65,1,2,-1,id,55] (siglusStagePath recursion);
  // idx == 0 would alias the main front stage [38,2,-1,id,55] instead.
  assert.deepEqual(siglusStagePath([65, -1, 9, 1, 2, -1, 7, 55]), [65, 1, 2, -1, 7, 55]);
  assert.deepEqual(siglusStagePath([65, -1, 0, 1, 2, -1, 7, 55]), [38, 2, -1, 7, 55]);
  const state = makeObjectState();
  const front = {...emptyDrawObject(), order: 4};
  const back = {...emptyDrawObject(), order: 9};
  state.systemObjects.set(7, front);
  state.systemBackObjects.set(7, back);
  const order = (member, value) => siglusProperty(state, [65, member, 2, -1, 7, 55], value);
  assert.equal(order(1), 4, 'excall front order default from the seeded object');
  assert.equal(order(2), 9, 'excall back order is independent');
  assert.equal(order(1, -3), -3, 'raw negative store to +0x39c (0x5595f3), no clamp');
  assert.equal(order(1, 0x1_0000_0005), 5, 'int32 wrap on store');
  assert.equal(front.order, 5);
  assert.equal(back.order, 9, 'excall back untouched by front write');
  assert.equal(
    siglusProperty(state, [65, 1, 2, -1, 99, 55]),
    0,
    'missing excall object get reads 0',
  );
});

// --- cmd:37.2.-1.*.75.0 (bright event set) ----------------------------------

test('cmd:37.2.-1.*.75.0 bright_eve.set stores unclamped values with signed delay', async () => {
  const state = makeObjectState();
  const front = seed(state, FRONT, 5, {colorProps: {bright: 40}});
  const back = seed(state, BACK, 5, {colorProps: {bright: 10}});
  const setBright = (root, ...args) =>
    objCmd(state, [root, 2, -1, 5, 75, 0], args, args.length === 5 ? [0] : []);
  assert.equal(await setBright(FRONT, 200, 300, -50, 2), 0);
  assert.equal(front.colorProps.bright, 200, 'event target stored raw (leaf 0x55db90 [edi+0x4])');
  const ev = front.intEvents.get('ch:75');
  assert.equal(ev.mode, 0, 'set form mode 0 ([edi+0x8]=0)');
  assert.equal(ev.from, 40, 'base defaults to the current bright value');
  assert.deepEqual([ev.target, ev.duration, ev.delay, ev.easing], [200, 300, -50, 2]);
  assert.ok(
    Math.abs(ev.endAt - ev.started - 250) < 1e-6,
    'signed delay folds into the end time',
  );
  assert.equal(ev.anchored, true, 'front stage events are anchored');
  // No [0,255] clamp on events (the clamp setters only apply to direct
  // property writes such as prop 23 above).
  assert.equal(await setBright(FRONT, 999, 100, 0, 0), 0);
  assert.equal(front.colorProps.bright, 999, 'event writes bypass the clamp leaf');
  assert.equal(
    front.intEvents.get('ch:75').from,
    200,
    'second set re-bases from the current value',
  );
  // Five-argument form: named 0 supplies the explicit start value.
  assert.equal(await setBright(FRONT, 10, 100, 0, 0, 77), 0);
  assert.equal(
    front.intEvents.get('ch:75').from,
    77,
    'named-0 start overrides the base (0x55dbf0 scan)',
  );
  // Back stage events carry no anchor.
  assert.equal(await setBright(BACK, 55, 100, 0, 0), 0);
  assert.equal(back.intEvents.get('ch:75').anchored, undefined, 'back stage events are unanchored');
  // Missing object: handled no-op, no slot materialized.
  assert.equal(await objCmd(state, [FRONT, 2, -1, 99, 75, 0], [1, 2, 3, 4]), 0);
  assert.equal(state.objects[0].has(99), false);
});

// --- cmd:38.2.-1.*.130 (weather params type A) ------------------------------

test('cmd:38.2.-1.*.130 set_weather_param_type_a gates on type 4 and bounds named ids to 0xe', async () => {
  const state = makeObjectState();
  const sprite = seed(state, FRONT, 5, {type: 2});
  const weatherObj = seed(state, FRONT, 6, {
    type: 4,
    weather: {mode: 0, params: {9: 9}, started: 1},
  });
  const named = (id, args, ids) => objCmd(state, [FRONT, 2, -1, id, 130], args, ids);
  // Type gate (`cmp [esi+0x1ac],4 / jne` at 0x55bf0b): the named scan runs
  // but nothing is stored and no weather block appears.
  assert.equal(await named(5, [40], [0]), 0);
  assert.equal(sprite.weather, undefined, 'type != 4 no-ops (0x55bf0b)');
  // Named bound `cmp ecx,0xe / ja` at 0x55be42: id 14 (0xe) is the last
  // accepted id, id 15 is dropped; the previous block is replaced whole
  // and the spawn clock restarts (leaf 0x6055c0 at 0x55bfd0).
  assert.equal(await named(6, [40, 7, 999, 123], [0, 1, 14, 15]), 0);
  assert.equal(weatherObj.weather.mode, 1, 'type A mode store [esi+0x20c]=1 (0x55bf9d)');
  assert.deepEqual(weatherObj.weather.params, {0: 40, 1: 7, 14: 999});
  assert.ok(weatherObj.weather.started > 1, 'restart leaf restarts the spawn clock');
  // Duplicate named ids: the later scan entry wins (sequential locals).
  assert.equal(await named(6, [40, 10, 20], [0, 5, 5]), 0);
  assert.equal(weatherObj.weather.params[5], 20, 'last duplicate wins');
  assert.equal(weatherObj.weather.params[14], undefined, 'block replaced, not merged');
  // Native scale/hold defaults (1000/1000/45000 at 0x55be14..) apply at
  // consumption when ids 12/13 are absent: unit scale from weather.ts.
  const sample = weatherParticle({mode: 1, params: {0: 1, 1: 0, 2: 0}, started: 0}, 800, 600, 7)(0);
  assert.deepEqual([sample.scaleX, sample.scaleY], [1, 1], 'p[12]/p[13] default 1000 (0x55be14)');
  const scaled = weatherParticle(
    {mode: 1, params: {0: 1, 1: 0, 2: 0, 12: 250, 13: 500}, started: 0},
    800,
    600,
    7,
  )(0);
  assert.deepEqual([scaled.scaleX, scaled.scaleY], [0.25, 0.5]);
  // Missing object: the slot materializes empty (type 0) and the type
  // gate then no-ops, matching the preallocated native slot.
  assert.equal(await named(99, [40], [0]), 0);
  assert.equal(
    state.objects[0].get(99)?.weather,
    undefined,
    'missing object gets no weather block',
  );
});

// --- cmd:65.-1.*.1.2.-1.*.93.-1.*.72.4 (child tr wait) ----------------------

test('cmd:65.-1.*.1.2.-1.*.93.-1.*.72.4 child tr_eve.wait resolves via excall and drains the opacity event', async () => {
  assert.deepEqual(
    siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 6, 72, 4]),
    [38, 2, -1, 5, 93, -1, 6, 72, 4],
  );
  const state = makeObjectState();
  const child = {...emptyDrawObject(), transparency: 255};
  const parent = {...emptyDrawObject(), children: new Map([[6, child]])};
  state.objects[0].set(5, parent);
  const childCmd = (tail, ...args) => objCmd(state, [FRONT, 2, -1, 5, 93, -1, 6, ...tail], args);
  // Arm a one-shot opacity event on the child (72.0 set, leaf 0x55db90).
  assert.equal(await childCmd([72, 0], 100, 5000, 0, 0), 0);
  assert.equal(child.transparency, 100);
  assert.deepEqual(child.opacity.slice(0, 4), [100, 5000, 0, 0]);
  // 72.4 wait: renders, delays the remainder once, clears the event.
  const rendersBefore = state.renderCount();
  assert.equal(await childCmd([72, 4]), 0);
  assert.equal(state.renderCount(), rendersBefore + 1);
  assert.equal(state.delayCalls.length, 1);
  assert.ok(
    state.delayCalls[0][0] > 0 && state.delayCalls[0][0] <= 5000,
    'wait delays the remaining time',
  );
  assert.equal(state.delayCalls[0][1], false, 'plain wait is not key-skippable');
  assert.equal(child.opacity, undefined, 'wait clears the finished opacity event');
  assert.equal(child.intEvents?.get('ch:72'), undefined, 'one-shot event consumed');
  // Wait with no running event returns immediately without delaying.
  assert.equal(await childCmd([72, 4]), 0);
  assert.equal(state.delayCalls.length, 1, 'no event, no delay');
  // EXCALL system-objects form of the same child wait.
  const sysChild = {...emptyDrawObject(), transparency: 255};
  const sysParent = {...emptyDrawObject(), children: new Map([[6, sysChild]])};
  state.systemObjects.set(5, sysParent);
  assert.equal(await objCmd(state, [65, 1, 2, -1, 5, 93, -1, 6, 72, 0], [80, 4000, 0, 0]), 0);
  assert.equal(sysChild.transparency, 80);
  assert.equal(await objCmd(state, [65, 1, 2, -1, 5, 93, -1, 6, 72, 4]), 0);
  assert.equal(sysChild.opacity, undefined, 'excall child wait clears its event too');
});

// --- cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.-1.*.38 (grandchild create) -------

test('cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.-1.*.38 grandchild create loads, positions and handles empty/missing parents', async () => {
  assert.deepEqual(
    siglusStagePath([65, -1, 0, 0, -1, 1, 2, -1, 5, 93, -1, 6, 93, -1, 7, 38]),
    [38, 2, -1, 5, 93, -1, 6, 93, -1, 7, 38],
  );
  const state = makeObjectState();
  const inner = {...emptyDrawObject(), children: new Map()};
  const parent = {...emptyDrawObject(), children: new Map([[6, inner]])};
  state.objects[0].set(5, parent);
  const create = (pathTail, ...args) =>
    objCmd(state, [FRONT, 2, -1, 5, 93, -1, 6, 93, -1, 7, ...pathTail], args);
  // Full form (name, visible, x, y, pattern): init(1) at 0x55ac0d, load
  // via 0x5fa4b0, patno via 0x5ff2c0 arg4, x/y/visible stores.
  assert.equal(await create([38], 'bg1', 1, 10, 20, 3), 0);
  const created = inner.children.get(7);
  assert.equal(created.type, 2);
  assert.deepEqual(
    [created.name, created.visible, created.x, created.y, created.pattern],
    ['bg1', true, 10, 20, 3],
  );
  assert.deepEqual(state.graphicCalls, [['bg1', 3]]);
  assert.equal(created.frames[3].pattern, 3);
  // Two-argument form (name, visible): x/y stay at the init defaults and
  // the pattern load is pattern 0.
  assert.equal(await create([38], 'bg2', 0), 0);
  const short = inner.children.get(7);
  assert.deepEqual(
    [short.name, short.visible, short.x, short.y, short.pattern],
    ['bg2', false, 0, 0, 0],
  );
  // Empty filename: init(1) runs, the sev10 log path (0x55ac12) leaves
  // the slot empty and no graphic is loaded.
  const callsBefore = state.graphicCalls.length;
  assert.equal(await create([38], ''), 0);
  assert.equal(inner.children.has(7), false, 'empty name drops the slot');
  assert.equal(state.graphicCalls.length, callsBefore, 'no load for the empty name');
  // Missing intermediate parent: handled no-op (receiver lookup null at
  // 0x5592c8 pushes 0), nothing created anywhere.
  assert.equal(
    await objCmd(state, [FRONT, 2, -1, 99, 93, -1, 6, 93, -1, 7, 38], ['bg3', 1, 1, 2, 0]),
    0,
  );
  assert.equal(state.objects[0].has(99), false);
  assert.equal(state.graphicCalls.length, callsBefore);
});

// --- prop:38.3.-1.*.32.-1.*.0 (mwnd button visible) -------------------------

test('prop:38.3.-1.*.32.-1.*.0 mwnd button visible routes to the button receiver and setne-normalizes', () => {
  // Routing: siglusProperty forwards (window, button, prop 0, value) to
  // the display button-property seam (native: mwnd op 32 at 0x555122 ->
  // receiver 0x559200 on +0x490 -> object property 0 at 0x559528).
  const calls = [];
  const state = makeObjectState({
    display: {
      setMessageButtonProperty: (win, id, prop, value) => {
        calls.push([win, id, prop, value]);
        return value === undefined ? 1 : Number(Boolean(value));
      },
      setObjectMaskOffset: () => 0,
      getObjectMaskOffset: () => 0,
      offsetMessageButton: () => {},
    },
  });
  const visible = (win, btn, value) =>
    siglusProperty(state, [38, 3, -1, win, 32, -1, btn, 0], value);
  assert.equal(visible(2, 3), 1, 'getter forwards prop 0 with no value');
  assert.equal(visible(2, 3, 0), 0);
  assert.equal(visible(2, 3, 5), 1, 'nonzero setter value reads back 1 (setne)');
  assert.deepEqual(calls, [
    [2, 3, 0, undefined],
    [2, 3, 0, 0],
    [2, 3, 0, 5],
  ]);
  // Real button-state leaf: fresh buttons default visible, writes are
  // int32-truncated then boolean-normalized, windows stay independent.
  const displayState = {windowIndex: 0, messageButtonStates: new Map(), activeFrameActions: []};
  const btnProp = (win, id, value) =>
    siglusSetMessageButtonProperty(displayState, win, id, 0, value);
  assert.equal(btnProp(1, 4, undefined), 1, 'fresh button defaults visible');
  assert.equal(btnProp(1, 4, 0), 0);
  assert.equal(btnProp(1, 4, -3), 1, 'negative nonzero is visible (setne)');
  assert.equal(btnProp(1, 4, 0.9), 0, 'int truncation happens before the boolean test');
  assert.equal(btnProp(2, 4, undefined), 1, 'other window button unaffected');
  assert.equal(btnProp(1, 4, undefined), 0, 'window 1 button kept its cleared state');
});
