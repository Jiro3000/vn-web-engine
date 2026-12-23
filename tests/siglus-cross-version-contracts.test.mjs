import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {playbackLimits, resolveSiglusKoeModeDefault} from '../dist/engines/siglus/syscom-state.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';

// Cross-version PE binary contracts for the 8 unpacked SiglusEngine
// revisions in tools/siglus-inventory/corpus.json
// (1.1.80.8..1.1.142.1; the packed 1.1.80.7 angel-beats binary is excluded
// because its native code is not statically exposed). Method mirrors
// tests/siglus-native-contracts.test.mjs: every PE is identified by the
// corpus SHA-256 before PeImage reads it, and the binary is never executed.
// Pins below were verified with
// `/usr/bin/objdump -d --x86-asm-syntax=intel`; for the 1.1.141.3 reference
// binary (anemoi) that is: dispatcher.syscom 0x569f60 (`cmp eax,0x154` at
// 0x569f9c, `ja` at 0x569fa1, `jmp [4*eax+0x56db3c]` at 0x569fa7), clamp
// leaf 0x54ef90, set_message_speed 0x56cb52 (`push 100` at 0x56cb57,
// operand byte at 0x56cb58), set_auto_char_wait 0x56cbf5 (`push 500` at
// 0x56cbfb, operand at 0x56cbfc), set_auto_min_wait 0x56cc3f (`push 5000`
// at 0x56cc45, operand at 0x56cc46), set_koe_mode 0x56c7fd (`cmp ecx,1` at
// 0x56c807, `cmp ecx,2` at 0x56c80c). The same handler shapes in the older
// revisions are inline (e.g. 1.1.80.8 set_message_speed 0x65030f:
// `mov eax,100` at 0x65032b, `cmovg ecx,eax` at 0x650332) instead of
// leaf calls; the clamp magnitudes and koe {0,1,2} gate are identical.
//
// Unmounted executables skip cleanly per binary; set SIGLUS_ANEMOI_EXE to
// require the anemoi PE checks on a machine without the corpus mount.
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);

const EXPECTED = [
  {id: 'hoshiori-rikka', fileVersion: '1.1.80.8', containerKind: 'direct-pe'},
  {id: 'ginharu', fileVersion: '1.1.102.1', containerKind: 'direct-pe'},
  {id: 'tsukikana', fileVersion: '1.1.134.0', containerKind: 'direct-pe'},
  {id: 'ssr', fileVersion: '1.1.134.0', containerKind: 'direct-pe'},
  {id: 'sprb', fileVersion: '1.1.134.0', containerKind: 'direct-pe'},
  {id: 'hoshiori-pe', fileVersion: '1.1.137.0', containerKind: 'direct-pe'},
  {id: 'fortune-world', fileVersion: '1.1.137.0', containerKind: 'sdwrap-embedded-pe'},
  {id: 'anemoi', fileVersion: '1.1.141.3', containerKind: 'direct-pe'},
  {id: 'sunnyside', fileVersion: '1.1.142.1', containerKind: 'sdwrap-embedded-pe'},
];

const DISPATCHERS = ['global', 'syscom', 'object', 'script', 'math', 'effect', 'screen', 'mwnd'];

// Main switch per dispatcher: cmp prefix bytes, bound immediate (maximum
// member; entries = bound + 1) and jump-table VA, all read back from the PE.
const SWITCHES = {
  'hoshiori-rikka': {
    global: {
      cmp: '0x63d5fa',
      prefix: '81f9',
      immAt: '0x63d5fc',
      immSize: 4,
      bound: 163,
      jmp: '0x63d606',
      tableAt: '0x63d609',
      table: '0x63ef44',
      unique: 149,
      valid: true,
      jmpBytes: 'ff248d44ef6300',
    },
    syscom: {
      cmp: '0x64d8e7',
      prefix: '3d',
      immAt: '0x64d8e8',
      immSize: 4,
      bound: 323,
      jmp: '0x64d8f2',
      tableAt: '0x64d8f5',
      table: '0x65106c',
      unique: 324,
      valid: true,
      jmpBytes: 'ff24856c106500',
    },
    object: {
      cmp: '0x64208a',
      prefix: '3d',
      immAt: '0x64208b',
      immSize: 4,
      bound: 176,
      jmp: '0x642095',
      tableAt: '0x642098',
      table: '0x6446d8',
      unique: 173,
      valid: true,
      jmpBytes: 'ff2485d8466400',
    },
    script: {
      cmp: '0x64904d',
      prefix: '83f9',
      immAt: '0x64904f',
      immSize: 1,
      bound: 82,
      jmp: '0x649056',
      tableAt: '0x649059',
      table: '0x649780',
      unique: 82,
      valid: true,
      jmpBytes: 'ff248d80976400',
    },
    math: {
      cmp: '0x6465f6',
      prefix: '83fa',
      immAt: '0x6465f8',
      immSize: 1,
      bound: 23,
      jmp: '0x6465ff',
      tableAt: '0x646602',
      table: '0x646e94',
      unique: 24,
      valid: true,
      jmpBytes: 'ff2495946e6400',
    },
    effect: {
      cmp: '0x63c5b4',
      prefix: '833e',
      immAt: '0x63c5b6',
      immSize: 1,
      bound: 34,
      jmp: '0x63c5bf',
      tableAt: '0x63c5c2',
      table: '0x63cb64',
      unique: 35,
      valid: true,
      jmpBytes: 'ff248564cb6300',
    },
    screen: {
      cmp: '0x63bd8a',
      prefix: '833e',
      immAt: '0x63bd8c',
      immSize: 1,
      bound: 31,
      jmp: '0x63bd95',
      tableAt: '0x63bd98',
      table: '0x63c3dc',
      unique: 32,
      valid: true,
      jmpBytes: 'ff248ddcc36300',
    },
    mwnd: {
      cmp: '0x64060f',
      prefix: '83fa',
      immAt: '0x640611',
      immSize: 1,
      bound: 85,
      jmp: '0x640618',
      tableAt: '0x64061b',
      table: '0x641268',
      unique: 79,
      valid: true,
      jmpBytes: 'ff249568126400',
    },
  },
  ginharu: {
    global: {
      cmp: '0x524d4a',
      prefix: '81f9',
      immAt: '0x524d4c',
      immSize: 4,
      bound: 165,
      jmp: '0x524d56',
      tableAt: '0x524d59',
      table: '0x5266c4',
      unique: 151,
      valid: true,
      jmpBytes: 'ff248dc4665200',
    },
    syscom: {
      cmp: '0x53ec67',
      prefix: '3d',
      immAt: '0x53ec68',
      immSize: 4,
      bound: 329,
      jmp: '0x53ec72',
      tableAt: '0x53ec75',
      table: '0x5425b0',
      unique: 330,
      valid: true,
      jmpBytes: 'ff2485b0255400',
    },
    object: {
      cmp: '0x52d89a',
      prefix: '3d',
      immAt: '0x52d89b',
      immSize: 4,
      bound: 176,
      jmp: '0x52d8a5',
      tableAt: '0x52d8a8',
      table: '0x52ff18',
      unique: 173,
      valid: true,
      jmpBytes: 'ff248518ff5200',
    },
    script: {
      cmp: '0x536ded',
      prefix: '83f9',
      immAt: '0x536def',
      immSize: 1,
      bound: 86,
      jmp: '0x536df6',
      tableAt: '0x536df9',
      table: '0x537588',
      unique: 86,
      valid: true,
      jmpBytes: 'ff248d88755300',
    },
    math: {
      cmp: '0x532976',
      prefix: '83fa',
      immAt: '0x532978',
      immSize: 1,
      bound: 23,
      jmp: '0x53297f',
      tableAt: '0x532982',
      table: '0x5331d8',
      unique: 24,
      valid: true,
      jmpBytes: 'ff2495d8315300',
    },
    effect: {
      cmp: '0x5233c4',
      prefix: '833e',
      immAt: '0x5233c6',
      immSize: 1,
      bound: 34,
      jmp: '0x5233cf',
      tableAt: '0x5233d2',
      table: '0x523974',
      unique: 35,
      valid: true,
      jmpBytes: 'ff248574395200',
    },
    screen: {
      cmp: '0x522b9a',
      prefix: '833e',
      immAt: '0x522b9c',
      immSize: 1,
      bound: 31,
      jmp: '0x522ba5',
      tableAt: '0x522ba8',
      table: '0x5231ec',
      unique: 32,
      valid: true,
      jmpBytes: 'ff248dec315200',
    },
    mwnd: {
      cmp: '0x528532',
      prefix: '83f8',
      immAt: '0x528534',
      immSize: 1,
      bound: 91,
      jmp: '0x52853b',
      tableAt: '0x52853e',
      table: '0x52922c',
      unique: 81,
      valid: true,
      jmpBytes: 'ff24852c925200',
    },
  },
  tsukikana: {
    global: {
      cmp: '0x54b3f3',
      prefix: '81f9',
      immAt: '0x54b3f5',
      immSize: 4,
      bound: 166,
      jmp: '0x54b3ff',
      tableAt: '0x54b402',
      table: '0x54cdd8',
      unique: 152,
      valid: true,
      jmpBytes: 'ff248dd8cd5400',
    },
    syscom: {
      cmp: '0x5656e7',
      prefix: '3d',
      immAt: '0x5656e8',
      immSize: 4,
      bound: 331,
      jmp: '0x5656f2',
      tableAt: '0x5656f5',
      table: '0x56943c',
      unique: 332,
      valid: true,
      jmpBytes: 'ff24853c945600',
    },
    object: {
      cmp: '0x554326',
      prefix: '3d',
      immAt: '0x554327',
      immSize: 4,
      bound: 186,
      jmp: '0x554331',
      tableAt: '0x554334',
      table: '0x556c14',
      unique: 181,
      valid: true,
      jmpBytes: 'ff2485146c5500',
    },
    script: {
      cmp: '0x55d69d',
      prefix: '83f9',
      immAt: '0x55d69f',
      immSize: 1,
      bound: 95,
      jmp: '0x55d6a6',
      tableAt: '0x55d6a9',
      table: '0x55df2c',
      unique: 95,
      valid: true,
      jmpBytes: 'ff248d2cdf5500',
    },
    math: {
      cmp: '0x5591a6',
      prefix: '83fa',
      immAt: '0x5591a8',
      immSize: 1,
      bound: 23,
      jmp: '0x5591af',
      tableAt: '0x5591b2',
      table: '0x559a20',
      unique: 24,
      valid: true,
      jmpBytes: 'ff2495209a5500',
    },
    effect: {
      cmp: '0x549994',
      prefix: '833e',
      immAt: '0x549996',
      immSize: 1,
      bound: 34,
      jmp: '0x54999f',
      tableAt: '0x5499a2',
      table: '0x549f60',
      unique: 35,
      valid: true,
      jmpBytes: 'ff2485609f5400',
    },
    screen: {
      cmp: '0x54912a',
      prefix: '833e',
      immAt: '0x54912c',
      immSize: 1,
      bound: 31,
      jmp: '0x549135',
      tableAt: '0x549138',
      table: '0x549794',
      unique: 32,
      valid: true,
      jmpBytes: 'ff248d94975400',
    },
    mwnd: {
      cmp: '0x54f1a2',
      prefix: '83f8',
      immAt: '0x54f1a4',
      immSize: 1,
      bound: 91,
      jmp: '0x54f1ab',
      tableAt: '0x54f1ae',
      table: '0x54fed0',
      unique: 81,
      valid: true,
      jmpBytes: 'ff2485d0fe5400',
    },
  },
  ssr: {
    global: {
      cmp: '0x54c553',
      prefix: '81f9',
      immAt: '0x54c555',
      immSize: 4,
      bound: 166,
      jmp: '0x54c55f',
      tableAt: '0x54c562',
      table: '0x54df38',
      unique: 152,
      valid: true,
      jmpBytes: 'ff248d38df5400',
    },
    syscom: {
      cmp: '0x5668d7',
      prefix: '3d',
      immAt: '0x5668d8',
      immSize: 4,
      bound: 331,
      jmp: '0x5668e2',
      tableAt: '0x5668e5',
      table: '0x56a62c',
      unique: 332,
      valid: true,
      jmpBytes: 'ff24852ca65600',
    },
    object: {
      cmp: '0x555496',
      prefix: '3d',
      immAt: '0x555497',
      immSize: 4,
      bound: 187,
      jmp: '0x5554a1',
      tableAt: '0x5554a4',
      table: '0x557db0',
      unique: 182,
      valid: true,
      jmpBytes: 'ff2485b07d5500',
    },
    script: {
      cmp: '0x55e83d',
      prefix: '83f9',
      immAt: '0x55e83f',
      immSize: 1,
      bound: 97,
      jmp: '0x55e846',
      tableAt: '0x55e849',
      table: '0x55f100',
      unique: 97,
      valid: true,
      jmpBytes: 'ff248d00f15500',
    },
    math: {
      cmp: '0x55a346',
      prefix: '83fa',
      immAt: '0x55a348',
      immSize: 1,
      bound: 23,
      jmp: '0x55a34f',
      tableAt: '0x55a352',
      table: '0x55abc0',
      unique: 24,
      valid: true,
      jmpBytes: 'ff2495c0ab5500',
    },
    effect: {
      cmp: '0x54aaf4',
      prefix: '833e',
      immAt: '0x54aaf6',
      immSize: 1,
      bound: 34,
      jmp: '0x54aaff',
      tableAt: '0x54ab02',
      table: '0x54b0c0',
      unique: 35,
      valid: true,
      jmpBytes: 'ff2485c0b05400',
    },
    screen: {
      cmp: '0x54a28a',
      prefix: '833e',
      immAt: '0x54a28c',
      immSize: 1,
      bound: 31,
      jmp: '0x54a295',
      tableAt: '0x54a298',
      table: '0x54a8f4',
      unique: 32,
      valid: true,
      jmpBytes: 'ff248df4a85400',
    },
    mwnd: {
      cmp: '0x550302',
      prefix: '83f8',
      immAt: '0x550304',
      immSize: 1,
      bound: 91,
      jmp: '0x55030b',
      tableAt: '0x55030e',
      table: '0x551030',
      unique: 81,
      valid: true,
      jmpBytes: 'ff248530105500',
    },
  },
  'hoshiori-pe': {
    global: {
      cmp: '0x54c523',
      prefix: '81f9',
      immAt: '0x54c525',
      immSize: 4,
      bound: 166,
      jmp: '0x54c52f',
      tableAt: '0x54c532',
      table: '0x54df08',
      unique: 152,
      valid: true,
      jmpBytes: 'ff248d08df5400',
    },
    syscom: {
      cmp: '0x5668a7',
      prefix: '3d',
      immAt: '0x5668a8',
      immSize: 4,
      bound: 331,
      jmp: '0x5668b2',
      tableAt: '0x5668b5',
      table: '0x56a5fc',
      unique: 332,
      valid: true,
      jmpBytes: 'ff2485fca55600',
    },
    object: {
      cmp: '0x555466',
      prefix: '3d',
      immAt: '0x555467',
      immSize: 4,
      bound: 187,
      jmp: '0x555471',
      tableAt: '0x555474',
      table: '0x557d88',
      unique: 182,
      valid: true,
      jmpBytes: 'ff2485887d5500',
    },
    script: {
      cmp: '0x55e81d',
      prefix: '83f9',
      immAt: '0x55e81f',
      immSize: 1,
      bound: 97,
      jmp: '0x55e826',
      tableAt: '0x55e829',
      table: '0x55f0e0',
      unique: 97,
      valid: true,
      jmpBytes: 'ff248de0f05500',
    },
    math: {
      cmp: '0x55a326',
      prefix: '83fa',
      immAt: '0x55a328',
      immSize: 1,
      bound: 23,
      jmp: '0x55a32f',
      tableAt: '0x55a332',
      table: '0x55aba0',
      unique: 24,
      valid: true,
      jmpBytes: 'ff2495a0ab5500',
    },
    effect: {
      cmp: '0x54aac4',
      prefix: '833e',
      immAt: '0x54aac6',
      immSize: 1,
      bound: 34,
      jmp: '0x54aacf',
      tableAt: '0x54aad2',
      table: '0x54b090',
      unique: 35,
      valid: true,
      jmpBytes: 'ff248590b05400',
    },
    screen: {
      cmp: '0x54a25a',
      prefix: '833e',
      immAt: '0x54a25c',
      immSize: 1,
      bound: 31,
      jmp: '0x54a265',
      tableAt: '0x54a268',
      table: '0x54a8c4',
      unique: 32,
      valid: true,
      jmpBytes: 'ff248dc4a85400',
    },
    mwnd: {
      cmp: '0x5502d2',
      prefix: '83f8',
      immAt: '0x5502d4',
      immSize: 1,
      bound: 91,
      jmp: '0x5502db',
      tableAt: '0x5502de',
      table: '0x551000',
      unique: 81,
      valid: true,
      jmpBytes: 'ff248500105500',
    },
  },
  'fortune-world': {
    global: {
      cmp: '0x54c523',
      prefix: '81f9',
      immAt: '0x54c525',
      immSize: 4,
      bound: 166,
      jmp: '0x54c52f',
      tableAt: '0x54c532',
      table: '0x54df08',
      unique: 152,
      valid: true,
      jmpBytes: 'ff248d08df5400',
    },
    syscom: {
      cmp: '0x5668a7',
      prefix: '3d',
      immAt: '0x5668a8',
      immSize: 4,
      bound: 331,
      jmp: '0x5668b2',
      tableAt: '0x5668b5',
      table: '0x56a5fc',
      unique: 332,
      valid: true,
      jmpBytes: 'ff2485fca55600',
    },
    object: {
      cmp: '0x555466',
      prefix: '3d',
      immAt: '0x555467',
      immSize: 4,
      bound: 187,
      jmp: '0x555471',
      tableAt: '0x555474',
      table: '0x557d88',
      unique: 182,
      valid: true,
      jmpBytes: 'ff2485887d5500',
    },
    script: {
      cmp: '0x55e81d',
      prefix: '83f9',
      immAt: '0x55e81f',
      immSize: 1,
      bound: 97,
      jmp: '0x55e826',
      tableAt: '0x55e829',
      table: '0x55f0e0',
      unique: 97,
      valid: true,
      jmpBytes: 'ff248de0f05500',
    },
    math: {
      cmp: '0x55a326',
      prefix: '83fa',
      immAt: '0x55a328',
      immSize: 1,
      bound: 23,
      jmp: '0x55a32f',
      tableAt: '0x55a332',
      table: '0x55aba0',
      unique: 24,
      valid: true,
      jmpBytes: 'ff2495a0ab5500',
    },
    effect: {
      cmp: '0x54aac4',
      prefix: '833e',
      immAt: '0x54aac6',
      immSize: 1,
      bound: 34,
      jmp: '0x54aacf',
      tableAt: '0x54aad2',
      table: '0x54b090',
      unique: 35,
      valid: true,
      jmpBytes: 'ff248590b05400',
    },
    screen: {
      cmp: '0x54a25a',
      prefix: '833e',
      immAt: '0x54a25c',
      immSize: 1,
      bound: 31,
      jmp: '0x54a265',
      tableAt: '0x54a268',
      table: '0x54a8c4',
      unique: 32,
      valid: true,
      jmpBytes: 'ff248dc4a85400',
    },
    mwnd: {
      cmp: '0x5502d2',
      prefix: '83f8',
      immAt: '0x5502d4',
      immSize: 1,
      bound: 91,
      jmp: '0x5502db',
      tableAt: '0x5502de',
      table: '0x551000',
      unique: 81,
      valid: true,
      jmpBytes: 'ff248500105500',
    },
  },
  anemoi: {
    global: {
      cmp: '0x54fceb',
      prefix: '3d',
      immAt: '0x54fcec',
      immSize: 4,
      bound: 189,
      jmp: '0x54fcf6',
      tableAt: '0x54fcf9',
      table: '0x551e5c',
      unique: 155,
      valid: true,
      jmpBytes: 'ff24855c1e5500',
    },
    syscom: {
      cmp: '0x569f9c',
      prefix: '3d',
      immAt: '0x569f9d',
      immSize: 4,
      bound: 340,
      jmp: '0x569fa7',
      tableAt: '0x569faa',
      table: '0x56db3c',
      unique: 341,
      valid: true,
      jmpBytes: 'ff24853cdb5600',
    },
    object: {
      cmp: '0x559468',
      prefix: '8139',
      immAt: '0x55946a',
      immSize: 4,
      bound: 193,
      jmp: '0x559476',
      tableAt: '0x559479',
      table: '0x55ca08',
      unique: 188,
      valid: true,
      jmpBytes: 'ff249508ca5500',
    },
    script: {
      cmp: '0x5631fd',
      prefix: '83f9',
      immAt: '0x5631ff',
      immSize: 1,
      bound: 100,
      jmp: '0x563206',
      tableAt: '0x563209',
      table: '0x563ad0',
      unique: 100,
      valid: true,
      jmpBytes: 'ff248dd03a5600',
    },
    math: {
      cmp: '0x55ef15',
      prefix: '83fa',
      immAt: '0x55ef17',
      immSize: 1,
      bound: 23,
      jmp: '0x55ef1e',
      tableAt: '0x55ef21',
      table: '0x55f714',
      unique: 24,
      valid: true,
      jmpBytes: 'ff249514f75500',
    },
    effect: {
      cmp: '0x54e284',
      prefix: '833e',
      immAt: '0x54e286',
      immSize: 1,
      bound: 34,
      jmp: '0x54e28f',
      tableAt: '0x54e292',
      table: '0x54e84c',
      unique: 35,
      valid: true,
      jmpBytes: 'ff24854ce85400',
    },
    screen: {
      cmp: '0x54d9c0',
      prefix: '833e',
      immAt: '0x54d9c2',
      immSize: 1,
      bound: 31,
      jmp: '0x54d9cb',
      tableAt: '0x54d9ce',
      table: '0x54e0c0',
      unique: 32,
      valid: true,
      jmpBytes: 'ff248dc0e05400',
    },
    mwnd: {
      cmp: '0x553eff',
      prefix: '83f8',
      immAt: '0x553f01',
      immSize: 1,
      bound: 91,
      jmp: '0x553f08',
      tableAt: '0x553f0b',
      table: '0x555520',
      unique: 81,
      valid: true,
      jmpBytes: 'ff248520555500',
    },
  },
  sunnyside: {
    global: {
      cmp: '0x550ceb',
      prefix: '3d',
      immAt: '0x550cec',
      immSize: 4,
      bound: 189,
      jmp: '0x550cf6',
      tableAt: '0x550cf9',
      table: '0x552e5c',
      unique: 155,
      valid: true,
      jmpBytes: 'ff24855c2e5500',
    },
    syscom: {
      cmp: '0x56affc',
      prefix: '3d',
      immAt: '0x56affd',
      immSize: 4,
      bound: 340,
      jmp: '0x56b007',
      tableAt: '0x56b00a',
      table: '0x56eb9c',
      unique: 341,
      valid: true,
      jmpBytes: 'ff24859ceb5600',
    },
    object: {
      cmp: '0x55a468',
      prefix: '8139',
      immAt: '0x55a46a',
      immSize: 4,
      bound: 193,
      jmp: '0x55a476',
      tableAt: '0x55a479',
      table: '0x55da08',
      unique: 188,
      valid: true,
      jmpBytes: 'ff249508da5500',
    },
    script: {
      cmp: '0x5641fd',
      prefix: '83f9',
      immAt: '0x5641ff',
      immSize: 1,
      bound: 100,
      jmp: '0x564206',
      tableAt: '0x564209',
      table: '0x564ad0',
      unique: 100,
      valid: true,
      jmpBytes: 'ff248dd04a5600',
    },
    math: {
      cmp: '0x55ff15',
      prefix: '83fa',
      immAt: '0x55ff17',
      immSize: 1,
      bound: 23,
      jmp: '0x55ff1e',
      tableAt: '0x55ff21',
      table: '0x560714',
      unique: 24,
      valid: true,
      jmpBytes: 'ff249514075600',
    },
    effect: {
      cmp: '0x54f284',
      prefix: '833e',
      immAt: '0x54f286',
      immSize: 1,
      bound: 34,
      jmp: '0x54f28f',
      tableAt: '0x54f292',
      table: '0x54f84c',
      unique: 35,
      valid: true,
      jmpBytes: 'ff24854cf85400',
    },
    screen: {
      cmp: '0x54e9c0',
      prefix: '833e',
      immAt: '0x54e9c2',
      immSize: 1,
      bound: 31,
      jmp: '0x54e9cb',
      tableAt: '0x54e9ce',
      table: '0x54f0c0',
      unique: 32,
      valid: true,
      jmpBytes: 'ff248dc0f05400',
    },
    mwnd: {
      cmp: '0x554eff',
      prefix: '83f8',
      immAt: '0x554f01',
      immSize: 1,
      bound: 91,
      jmp: '0x554f08',
      tableAt: '0x554f0b',
      table: '0x556520',
      unique: 81,
      valid: true,
      jmpBytes: 'ff248520655500',
    },
  },
};
// sprb (1.1.134.0) shares byte-identical .text and .rdata with ssr (1.1.134.0).
SWITCHES.sprb = SWITCHES.ssr;
// Syscom (root 63) handler VAs, clamp immediates, manager/cfg field
// displacements and reset redirects, read through the syscom jump table.
const SYSCOM = {
  'hoshiori-rikka': {
    46: '0x65030f',
    47: '0x650345',
    48: '0x650360',
    51: '0x6503c5',
    52: '0x6503fb',
    53: '0x65041c',
    54: '0x650432',
    55: '0x650468',
    56: '0x650489',
    148: '0x64ff7b',
    149: '0x64ffa1',
    150: '0x64ffbc',
    152: '0x6502a4',
    clamps: {
      46: {
        immAt: '0x65032c',
        size: 4,
        max: 100,
        storeDispAt: '0x650322',
        storeDisp: 304,
      },
      51: {
        immAt: '0x6503e2',
        size: 4,
        max: 500,
        storeDispAt: '0x6503d8',
        storeDisp: 312,
      },
      54: {
        immAt: '0x65044f',
        size: 4,
        max: 5000,
        storeDispAt: '0x650445',
        storeDisp: 316,
      },
    },
    koeStoreDispAt: '0x64ff98',
    koeStoreDisp: 336,
    initKoeCfgDispAt: '0x64ffa8',
    initKoeCfgDisp: 32712,
    initKoeStoreDisp: 336,
    initMsgCfgDispAt: '0x65034c',
    initMsgCfgDisp: 32680,
    initMsgStoreDisp: 304,
    get48DispAt: '0x650368',
    get48Disp: 304,
    get53DispAt: '0x650424',
    get53Disp: 312,
    get56DispAt: '0x650491',
    get56Disp: 316,
    get150DispAt: '0x64ffc4',
    get150Disp: 336,
    reset52: {
      kind: 'jns',
      target: '0x6503e1',
      setClampAt: '0x6503e1',
      rel: 28,
    },
    reset55: {
      kind: 'jns',
      target: '0x65044e',
      setClampAt: '0x65044e',
      rel: 28,
    },
    vs100At: '0x6502b5',
    vs300At: '0x6502c5',
    vsStoreDispAt: '0x6502bb',
    vsStoreDisp: 332,
    initKoeStoreDispAt: '0x64ffb3',
  },
  ginharu: {
    46: '0x54179f',
    47: '0x5417d5',
    48: '0x5417f0',
    51: '0x541855',
    52: '0x54188b',
    53: '0x5418ac',
    54: '0x5418c2',
    55: '0x5418f8',
    56: '0x541919',
    148: '0x54140b',
    149: '0x541431',
    150: '0x54144c',
    152: '0x541734',
    clamps: {
      46: {
        immAt: '0x5417bc',
        size: 4,
        max: 100,
        storeDispAt: '0x5417b2',
        storeDisp: 304,
      },
      51: {
        immAt: '0x541872',
        size: 4,
        max: 500,
        storeDispAt: '0x541868',
        storeDisp: 312,
      },
      54: {
        immAt: '0x5418df',
        size: 4,
        max: 5000,
        storeDispAt: '0x5418d5',
        storeDisp: 316,
      },
    },
    koeStoreDispAt: '0x541428',
    koeStoreDisp: 336,
    initKoeCfgDispAt: '0x541438',
    initKoeCfgDisp: 32712,
    initKoeStoreDisp: 336,
    initMsgCfgDispAt: '0x5417dc',
    initMsgCfgDisp: 32680,
    initMsgStoreDisp: 304,
    get48DispAt: '0x5417f8',
    get48Disp: 304,
    get53DispAt: '0x5418b4',
    get53Disp: 312,
    get56DispAt: '0x541921',
    get56Disp: 316,
    get150DispAt: '0x541454',
    get150Disp: 336,
    reset52: {
      kind: 'jns',
      target: '0x541871',
      setClampAt: '0x541871',
      rel: 28,
    },
    reset55: {
      kind: 'jns',
      target: '0x5418de',
      setClampAt: '0x5418de',
      rel: 28,
    },
    vs100At: '0x541745',
    vs300At: '0x541755',
    vsStoreDispAt: '0x54174b',
    vsStoreDisp: 332,
    initKoeStoreDispAt: '0x541443',
  },
  tsukikana: {
    46: '0x5684f3',
    47: '0x568529',
    48: '0x568544',
    51: '0x5685a9',
    52: '0x5685df',
    53: '0x568600',
    54: '0x568616',
    55: '0x56864c',
    56: '0x56866d',
    148: '0x56815f',
    149: '0x568185',
    150: '0x5681a0',
    152: '0x568488',
    clamps: {
      46: {
        immAt: '0x568510',
        size: 4,
        max: 100,
        storeDispAt: '0x568506',
        storeDisp: 316,
      },
      51: {
        immAt: '0x5685c6',
        size: 4,
        max: 500,
        storeDispAt: '0x5685bc',
        storeDisp: 324,
      },
      54: {
        immAt: '0x568633',
        size: 4,
        max: 5000,
        storeDispAt: '0x568629',
        storeDisp: 328,
      },
    },
    koeStoreDispAt: '0x56817c',
    koeStoreDisp: 348,
    initKoeCfgDispAt: '0x56818c',
    initKoeCfgDisp: 48108,
    initKoeStoreDisp: 348,
    initMsgCfgDispAt: '0x568530',
    initMsgCfgDisp: 48076,
    initMsgStoreDisp: 316,
    get48DispAt: '0x56854c',
    get48Disp: 316,
    get53DispAt: '0x568608',
    get53Disp: 324,
    get56DispAt: '0x568675',
    get56Disp: 328,
    get150DispAt: '0x5681a8',
    get150Disp: 348,
    reset52: {
      kind: 'jns',
      target: '0x5685c5',
      setClampAt: '0x5685c5',
      rel: 28,
    },
    reset55: {
      kind: 'jns',
      target: '0x568632',
      setClampAt: '0x568632',
      rel: 28,
    },
    vs100At: '0x568499',
    vs300At: '0x5684a9',
    vsStoreDispAt: '0x56849f',
    vsStoreDisp: 344,
    initKoeStoreDispAt: '0x568197',
    330: '0x569351',
    331: '0x569381',
  },
  ssr: {
    46: '0x5696e3',
    47: '0x569719',
    48: '0x569734',
    51: '0x569799',
    52: '0x5697cf',
    53: '0x5697f0',
    54: '0x569806',
    55: '0x56983c',
    56: '0x56985d',
    148: '0x56934f',
    149: '0x569375',
    150: '0x569390',
    152: '0x569678',
    clamps: {
      46: {
        immAt: '0x569700',
        size: 4,
        max: 100,
        storeDispAt: '0x5696f6',
        storeDisp: 316,
      },
      51: {
        immAt: '0x5697b6',
        size: 4,
        max: 500,
        storeDispAt: '0x5697ac',
        storeDisp: 324,
      },
      54: {
        immAt: '0x569823',
        size: 4,
        max: 5000,
        storeDispAt: '0x569819',
        storeDisp: 328,
      },
    },
    koeStoreDispAt: '0x56936c',
    koeStoreDisp: 348,
    initKoeCfgDispAt: '0x56937c',
    initKoeCfgDisp: 48156,
    initKoeStoreDisp: 348,
    initMsgCfgDispAt: '0x569720',
    initMsgCfgDisp: 48124,
    initMsgStoreDisp: 316,
    get48DispAt: '0x56973c',
    get48Disp: 316,
    get53DispAt: '0x5697f8',
    get53Disp: 324,
    get56DispAt: '0x569865',
    get56Disp: 328,
    get150DispAt: '0x569398',
    get150Disp: 348,
    reset52: {
      kind: 'jns',
      target: '0x5697b5',
      setClampAt: '0x5697b5',
      rel: 28,
    },
    reset55: {
      kind: 'jns',
      target: '0x569822',
      setClampAt: '0x569822',
      rel: 28,
    },
    vs100At: '0x569689',
    vs300At: '0x569699',
    vsStoreDispAt: '0x56968f',
    vsStoreDisp: 344,
    initKoeStoreDispAt: '0x569387',
    330: '0x56a541',
    331: '0x56a571',
  },
  'hoshiori-pe': {
    46: '0x5696b3',
    47: '0x5696e9',
    48: '0x569704',
    51: '0x569769',
    52: '0x56979f',
    53: '0x5697c0',
    54: '0x5697d6',
    55: '0x56980c',
    56: '0x56982d',
    148: '0x56931f',
    149: '0x569345',
    150: '0x569360',
    152: '0x569648',
    clamps: {
      46: {
        immAt: '0x5696d0',
        size: 4,
        max: 100,
        storeDispAt: '0x5696c6',
        storeDisp: 316,
      },
      51: {
        immAt: '0x569786',
        size: 4,
        max: 500,
        storeDispAt: '0x56977c',
        storeDisp: 324,
      },
      54: {
        immAt: '0x5697f3',
        size: 4,
        max: 5000,
        storeDispAt: '0x5697e9',
        storeDisp: 328,
      },
    },
    koeStoreDispAt: '0x56933c',
    koeStoreDisp: 348,
    initKoeCfgDispAt: '0x56934c',
    initKoeCfgDisp: 48156,
    initKoeStoreDisp: 348,
    initMsgCfgDispAt: '0x5696f0',
    initMsgCfgDisp: 48124,
    initMsgStoreDisp: 316,
    get48DispAt: '0x56970c',
    get48Disp: 316,
    get53DispAt: '0x5697c8',
    get53Disp: 324,
    get56DispAt: '0x569835',
    get56Disp: 328,
    get150DispAt: '0x569368',
    get150Disp: 348,
    reset52: {
      kind: 'jns',
      target: '0x569785',
      setClampAt: '0x569785',
      rel: 28,
    },
    reset55: {
      kind: 'jns',
      target: '0x5697f2',
      setClampAt: '0x5697f2',
      rel: 28,
    },
    vs100At: '0x569659',
    vs300At: '0x569669',
    vsStoreDispAt: '0x56965f',
    vsStoreDisp: 344,
    initKoeStoreDispAt: '0x569357',
    330: '0x56a511',
    331: '0x56a541',
  },
  'fortune-world': {
    46: '0x5696b3',
    47: '0x5696e9',
    48: '0x569704',
    51: '0x569769',
    52: '0x56979f',
    53: '0x5697c0',
    54: '0x5697d6',
    55: '0x56980c',
    56: '0x56982d',
    148: '0x56931f',
    149: '0x569345',
    150: '0x569360',
    152: '0x569648',
    clamps: {
      46: {
        immAt: '0x5696d0',
        size: 4,
        max: 100,
        storeDispAt: '0x5696c6',
        storeDisp: 316,
      },
      51: {
        immAt: '0x569786',
        size: 4,
        max: 500,
        storeDispAt: '0x56977c',
        storeDisp: 324,
      },
      54: {
        immAt: '0x5697f3',
        size: 4,
        max: 5000,
        storeDispAt: '0x5697e9',
        storeDisp: 328,
      },
    },
    koeStoreDispAt: '0x56933c',
    koeStoreDisp: 348,
    initKoeCfgDispAt: '0x56934c',
    initKoeCfgDisp: 48156,
    initKoeStoreDisp: 348,
    initMsgCfgDispAt: '0x5696f0',
    initMsgCfgDisp: 48124,
    initMsgStoreDisp: 316,
    get48DispAt: '0x56970c',
    get48Disp: 316,
    get53DispAt: '0x5697c8',
    get53Disp: 324,
    get56DispAt: '0x569835',
    get56Disp: 328,
    get150DispAt: '0x569368',
    get150Disp: 348,
    reset52: {
      kind: 'jns',
      target: '0x569785',
      setClampAt: '0x569785',
      rel: 28,
    },
    reset55: {
      kind: 'jns',
      target: '0x5697f2',
      setClampAt: '0x5697f2',
      rel: 28,
    },
    vs100At: '0x569659',
    vs300At: '0x569669',
    vsStoreDispAt: '0x56965f',
    vsStoreDisp: 344,
    initKoeStoreDispAt: '0x569357',
    330: '0x56a511',
    331: '0x56a541',
  },
  anemoi: {
    46: '0x56cb52',
    47: '0x56cb75',
    48: '0x56cb90',
    51: '0x56cbf5',
    52: '0x56cc1b',
    53: '0x56cc29',
    54: '0x56cc3f',
    55: '0x56cc65',
    56: '0x56cc73',
    148: '0x56c7fd',
    149: '0x56c823',
    150: '0x56c83e',
    152: '0x56caf8',
    clamps: {
      46: {
        immAt: '0x56cb58',
        size: 1,
        max: 100,
        storeDispAt: '0x56cb6c',
        storeDisp: 316,
        callTarget: '0x54ef90',
        callAt: '0x56cb5c',
      },
      51: {
        immAt: '0x56cbfc',
        size: 4,
        max: 500,
        storeDispAt: '0x56cc12',
        storeDisp: 324,
        callTarget: '0x54ef90',
        callAt: '0x56cc02',
      },
      54: {
        immAt: '0x56cc46',
        size: 4,
        max: 5000,
        storeDispAt: '0x56cc5c',
        storeDisp: 328,
        callTarget: '0x54ef90',
        callAt: '0x56cc4c',
      },
    },
    koeStoreDispAt: '0x56c81a',
    koeStoreDisp: 348,
    initKoeCfgDispAt: '0x56c82a',
    initKoeCfgDisp: 63576,
    initKoeStoreDisp: 348,
    initMsgCfgDispAt: '0x56cb7c',
    initMsgCfgDisp: 63544,
    initMsgStoreDisp: 316,
    get48DispAt: '0x56cb98',
    get48Disp: 316,
    get53DispAt: '0x56cc31',
    get53Disp: 324,
    get56DispAt: '0x56cc7b',
    get56Disp: 328,
    get150DispAt: '0x56c846',
    get150Disp: 348,
    reset52: {
      kind: 'jmp',
      target: '0x56cbfb',
      setClampAt: '0x56cbfb',
      rel: 6,
    },
    reset55: {
      kind: 'jmp',
      target: '0x56cc45',
      setClampAt: '0x56cc46',
      rel: 6,
    },
    vs100At: '0x56cafc',
    vs300At: '0x56cb01',
    vsStoreDispAt: '0x56cb18',
    vsStoreDisp: 344,
    initKoeStoreDispAt: '0x56c835',
    330: '0x56d9a5',
    331: '0x56d9d6',
  },
  sunnyside: {
    46: '0x56dbb2',
    47: '0x56dbd5',
    48: '0x56dbf0',
    51: '0x56dc55',
    52: '0x56dc7b',
    53: '0x56dc89',
    54: '0x56dc9f',
    55: '0x56dcc5',
    56: '0x56dcd3',
    148: '0x56d85d',
    149: '0x56d883',
    150: '0x56d89e',
    152: '0x56db58',
    clamps: {
      46: {
        immAt: '0x56dbb8',
        size: 1,
        max: 100,
        storeDispAt: '0x56dbcc',
        storeDisp: 316,
        callTarget: '0x54ff90',
        callAt: '0x56dbbc',
      },
      51: {
        immAt: '0x56dc5c',
        size: 4,
        max: 500,
        storeDispAt: '0x56dc72',
        storeDisp: 324,
        callTarget: '0x54ff90',
        callAt: '0x56dc62',
      },
      54: {
        immAt: '0x56dca6',
        size: 4,
        max: 5000,
        storeDispAt: '0x56dcbc',
        storeDisp: 328,
        callTarget: '0x54ff90',
        callAt: '0x56dcac',
      },
    },
    koeStoreDispAt: '0x56d87a',
    koeStoreDisp: 348,
    initKoeCfgDispAt: '0x56d88a',
    initKoeCfgDisp: 63576,
    initKoeStoreDisp: 348,
    initMsgCfgDispAt: '0x56dbdc',
    initMsgCfgDisp: 63544,
    initMsgStoreDisp: 316,
    get48DispAt: '0x56dbf8',
    get48Disp: 316,
    get53DispAt: '0x56dc91',
    get53Disp: 324,
    get56DispAt: '0x56dcdb',
    get56Disp: 328,
    get150DispAt: '0x56d8a6',
    get150Disp: 348,
    reset52: {
      kind: 'jmp',
      target: '0x56dc5b',
      setClampAt: '0x56dc5b',
      rel: 6,
    },
    reset55: {
      kind: 'jmp',
      target: '0x56dca5',
      setClampAt: '0x56dca6',
      rel: 6,
    },
    vs100At: '0x56db5c',
    vs300At: '0x56db61',
    vsStoreDispAt: '0x56db78',
    vsStoreDisp: 344,
    initKoeStoreDispAt: '0x56d895',
    330: '0x56ea05',
    331: '0x56ea36',
  },
};
SYSCOM.sprb = SYSCOM.ssr;

function binaryFor(id) {
  return corpus.binaries.find((b) => b.id === id);
}

function exePathFor(binary) {
  if (binary.id === 'anemoi' && process.env.SIGLUS_ANEMOI_EXE) {
    return {path: process.env.SIGLUS_ANEMOI_EXE, required: true};
  }
  return {path: binary.exePath, required: false};
}

function isMounted(id) {
  const {path, required} = exePathFor(binaryFor(id));
  return required || fs.existsSync(path);
}

const mountedIds = EXPECTED.map((e) => e.id).filter((id) => isMounted(id));

function openBinary(id) {
  const binary = binaryFor(id);
  const {path} = exePathFor(binary);
  const fileBytes = fs.readFileSync(path);
  const bytes =
    binary.containerKind === 'sdwrap-embedded-pe'
      ? fileBytes.subarray(Number(binary.embeddedPeOffset))
      : fileBytes;
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    binary.analyzedSha256,
    `${id} analyzed PE identity`,
  );
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n, `${id} image base`);
  const base = Number(image.imageBase);
  const offset = (va, n) => image.fileOffset(va - base, n);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const signed32 = (va) => bytes.readInt32LE(offset(va, 4));
  const byteAt = (va) => bytes[offset(va, 1)];
  const hexBytes = (va, n) => bytes.subarray(offset(va, n), offset(va, n) + n).toString('hex');
  const immAt = (va, size) => (size === 1 ? byteAt(va) : u32(va));
  const sectionIndexOf = (va) => {
    const rva = va - base;
    return image.sections.findIndex((s) => rva >= s.rva && rva - s.rva < s.size);
  };
  const sectionBytesHash = (va) => {
    const section = image.sections[sectionIndexOf(va)];
    return createHash('sha256')
      .update(bytes.subarray(section.offset, section.offset + section.size))
      .digest('hex');
  };
  return {
    binary,
    bytes,
    image,
    u32,
    signed32,
    byteAt,
    hexBytes,
    immAt,
    sectionIndexOf,
    sectionBytesHash,
  };
}

const hex = (value) => Number(value);

test('cross-version: corpus roster is the 9 unpacked revisions in version order', () => {
  for (const expected of EXPECTED) {
    const binary = binaryFor(expected.id);
    assert.ok(binary, `${expected.id} present in corpus`);
    assert.equal(binary.fileVersion, expected.fileVersion, `${expected.id} fileVersion`);
    assert.equal(binary.containerKind, expected.containerKind, `${expected.id} containerKind`);
    assert.match(binary.analyzedSha256, /^[0-9a-f]{64}$/, `${expected.id} analyzedSha256`);
  }
  const packed = corpus.binaries.filter((b) => b.containerKind === 'packed-pe');
  assert.deepEqual(
    packed.map((b) => b.id),
    ['angel-beats'],
    'only the packed binary is excluded from the unpacked suite',
  );
  const unpackedOrder = corpus.binaries
    .filter((b) => b.containerKind !== 'packed-pe')
    .map((b) => b.id);
  assert.deepEqual(
    unpackedOrder,
    EXPECTED.map((e) => e.id),
    'corpus lists the unpacked revisions in version order',
  );
});

for (const {id, fileVersion} of EXPECTED) {
  test(`cross-version: ${id} (${fileVersion}) PE identity parses`, {skip: !isMounted(id)}, () => {
    openBinary(id);
  });

  test(
    `cross-version: ${id} (${fileVersion}) main switch bounds and jump tables`,
    {skip: !isMounted(id)},
    () => {
      const pe = openBinary(id);
      for (const dispatcher of DISPATCHERS) {
        const pin = SWITCHES[id][dispatcher];
        const label = `${id} dispatcher.${dispatcher}`;
        assert.equal(
          pe.hexBytes(hex(pin.cmp), pin.prefix.length / 2),
          pin.prefix,
          `${label} cmp opcode prefix at 0x${hex(pin.cmp).toString(16)}`,
        );
        assert.equal(pe.immAt(hex(pin.immAt), pin.immSize), pin.bound, `${label} bound`);
        const cmpLength = pin.immSize === 1 ? 3 : pin.prefix === '3d' ? 5 : 6;
        assert.equal(
          pe.hexBytes(hex(pin.cmp) + cmpLength, 2),
          '0f87',
          `${label} unsigned ja default branch`,
        );
        assert.equal(
          pe.hexBytes(hex(pin.jmp), 7),
          pin.jmpBytes,
          `${label} jmp [4*reg+table] encoding`,
        );
        assert.equal(pe.u32(hex(pin.tableAt)), hex(pin.table), `${label} table operand`);
        const section = pe.sectionIndexOf(hex(pin.cmp));
        const targets = new Set();
        for (let member = 0; member <= pin.bound; member++) {
          const target = pe.u32(hex(pin.table) + member * 4);
          assert.equal(
            pe.sectionIndexOf(target),
            section,
            `${label} entry ${member} points into the dispatcher section`,
          );
          targets.add(target);
        }
        assert.equal(targets.size, pin.unique, `${label} unique target count`);
      }
    },
  );

  test(
    `cross-version: ${id} (${fileVersion}) syscom clamps are [0..100]/[0..500]/[0..5000] and koe_mode {0,1,2}`,
    {skip: !isMounted(id)},
    () => {
      const pe = openBinary(id);
      const table = hex(SWITCHES[id].syscom.table);
      const pins = SYSCOM[id];
      const handler = (member) => {
        const va = hex(pins[String(member)]);
        assert.equal(pe.u32(table + member * 4), va, `${id} syscom ${member} handler VA`);
        return va;
      };
      const inline = !pins.clamps[46].callTarget;
      for (const member of [46, 51, 54]) {
        const pin = pins.clamps[String(member)];
        const va = handler(member);
        const label = `${id} syscom ${member}`;
        assert.equal(pe.immAt(hex(pin.immAt), pin.size), pin.max, `${label} clamp max`);
        assert.equal(pe.u32(hex(pin.storeDispAt)), pin.storeDisp, `${label} store disp`);
        if (inline) {
          // test ecx,ecx / jns / mov eax,max / cmp ecx,eax / cmovg ecx,eax
          assert.equal(pe.hexBytes(va + 6, 2), '85c9', `${label} test ecx,ecx`);
          assert.equal(pe.byteAt(va + 8), 0x79, `${label} jns negative path`);
          assert.equal(pe.byteAt(va + 0x1c), 0xb8, `${label} mov eax,imm32 max`);
          assert.equal(pe.hexBytes(va + 0x23, 3), '0f4fc8', `${label} cmovg clamp`);
        } else {
          // push max / xor ecx,ecx (min 0) / call clamp leaf 0x54ef90
          assert.equal(
            pe.byteAt(va + (member === 46 ? 5 : 6)),
            member === 46 ? 0x6a : 0x68,
            `${label} push form`,
          );
          assert.equal(pe.byteAt(hex(pin.callAt)), 0xe8, `${label} call leaf opcode`);
          assert.equal(
            hex(pin.callAt) + 5 + pe.signed32(hex(pin.callAt) + 1),
            hex(pin.callTarget),
            `${label} clamp leaf target`,
          );
        }
      }
      // set_koe_mode (148): je store / cmp 1 je / cmp 2 je / xor ecx,ecx.
      const koe = handler(148);
      assert.equal(pe.hexBytes(koe + 6, 2), '85c9', `${id} koe test ecx,ecx`);
      assert.equal(pe.hexBytes(koe + 0xa, 3), '83f901', `${id} koe cmp ecx,1`);
      assert.equal(pe.hexBytes(koe + 0xf, 3), '83f902', `${id} koe cmp ecx,2`);
      assert.equal(pe.hexBytes(koe + 0x14, 2), '33c9', `${id} koe xor ecx,ecx else-0`);
      assert.equal(pe.u32(hex(pins.koeStoreDispAt)), pins.koeStoreDisp, `${id} koe store disp`);
      // init_koe_mode (149) is a raw cfg copy (no cmp), unlike set (148).
      const initKoe = handler(149);
      assert.equal(pe.byteAt(initKoe), 0xa1, `${id} init koe loads cfg global`);
      assert.equal(pe.hexBytes(initKoe + 5, 2), '8b88', `${id} init koe loads cfg field`);
      assert.equal(
        pe.u32(hex(pins.initKoeCfgDispAt)),
        pins.initKoeCfgDisp,
        `${id} init koe cfg disp`,
      );
      assert.equal(
        pe.u32(hex(pins.initKoeStoreDispAt)),
        pins.initKoeStoreDisp,
        `${id} init koe store disp`,
      );
      // init_message_speed (47) copies the cfg field raw: no clamp bytes.
      const initMsg = handler(47);
      assert.equal(pe.byteAt(initMsg), 0xa1, `${id} init message speed loads cfg global`);
      assert.equal(
        pe.u32(hex(pins.initMsgCfgDispAt)),
        pins.initMsgCfgDisp,
        `${id} init msg cfg disp`,
      );
      assert.equal(pins.initMsgStoreDisp, pins.clamps['46'].storeDisp, `${id} init msg store disp`);
      assert.ok(
        !pe.hexBytes(initMsg, 0x16).includes('0f4fc8'),
        `${id} init message speed has no cmovg clamp (raw copy)`,
      );
      // Getters read the same manager fields the setters store.
      for (const [getter, setterDisp] of [
        [48, pins.clamps['46'].storeDisp],
        [53, pins.clamps['51'].storeDisp],
        [56, pins.clamps['54'].storeDisp],
        [150, pins.koeStoreDisp],
      ]) {
        const va = handler(getter);
        assert.equal(pe.u32(va + 8), setterDisp, `${id} syscom ${getter} getter disp`);
      }
      // Resets 52/55 re-enter the set clamp tail (jns inline / jmp leaf era).
      for (const [reset, setter] of [
        [52, 51],
        [55, 54],
      ]) {
        const va = handler(reset);
        const pin = pins[`reset${reset}`];
        const target =
          pin.kind === 'jns'
            ? va + 0xf + ((pe.byteAt(va + 0xe) << 24) >> 24)
            : va + 0xe + ((pe.byteAt(va + 0xd) << 24) >> 24);
        assert.equal(target, hex(pin.target), `${id} reset ${reset} redirect target`);
        assert.equal(
          hex(pin.target) - handler(setter),
          pin.rel,
          `${id} reset ${reset} lands on the set clamp tail`,
        );
      }
      // Voice speed (152) shares the [100..300] clamp in every revision.
      const voiceSpeed = handler(152);
      assert.equal(pe.u32(hex(pins.vs100At)), 100, `${id} voice speed min 100`);
      assert.equal(pe.u32(hex(pins.vs300At)), 300, `${id} voice speed max 300`);
      assert.equal(
        pe.u32(hex(pins.vsStoreDispAt)),
        pins.vsStoreDisp,
        `${id} voice speed store disp`,
      );
      if (inline) {
        assert.equal(pe.hexBytes(voiceSpeed + 6, 3), '83f964', `${id} voice speed cmp ecx,100`);
      }
    },
  );

  test(
    `cross-version: ${id} (${fileVersion}) syscom 330/331 presence follows the bound`,
    {skip: !isMounted(id)},
    () => {
      const pe = openBinary(id);
      const bound = SWITCHES[id].syscom.bound;
      const table = hex(SWITCHES[id].syscom.table);
      if (bound >= 331) {
        for (const member of [330, 331]) {
          assert.equal(
            pe.u32(table + member * 4),
            hex(SYSCOM[id][String(member)]),
            `${id} syscom ${member} handler (bound ${bound})`,
          );
        }
      } else {
        assert.ok(
          bound < 330,
          `${id} syscom bound ${bound} predates members 330/331 (native default)`,
        );
      }
    },
  );
}

test(
  'cross-version: switch bounds and unique targets are monotonic non-decreasing in version order',
  {skip: mountedIds.length < 2},
  () => {
    const opened = new Map(mountedIds.map((id) => [id, openBinary(id)]));
    for (const dispatcher of DISPATCHERS) {
      let previousBound = -1;
      let previousUnique = -1;
      for (const {id} of EXPECTED) {
        if (!opened.has(id)) continue;
        const pe = opened.get(id);
        const pin = SWITCHES[id][dispatcher];
        const bound = pe.immAt(hex(pin.immAt), pin.immSize);
        const targets = new Set(
          Array.from({length: bound + 1}, (_, m) => pe.u32(hex(pin.table) + m * 4)),
        );
        assert.ok(
          bound >= previousBound,
          `${dispatcher} bound regressed at ${id}: ${previousBound} -> ${bound}`,
        );
        assert.ok(
          targets.size >= previousUnique,
          `${dispatcher} unique targets regressed at ${id}: ${previousUnique} -> ${targets.size}`,
        );
        previousBound = bound;
        previousUnique = targets.size;
      }
    }
  },
);

test(
  'cross-version: fortune-world embedded PE code is identical to hoshiori-pe (same 1.1.137.0 build)',
  {skip: !(isMounted('fortune-world') && isMounted('hoshiori-pe'))},
  () => {
    const fortune = openBinary('fortune-world');
    const hoshiori = openBinary('hoshiori-pe');
    for (const dispatcher of DISPATCHERS) {
      assert.equal(
        SWITCHES['fortune-world'][dispatcher].bound,
        SWITCHES['hoshiori-pe'][dispatcher].bound,
        `${dispatcher} bound shared`,
      );
      assert.equal(
        SWITCHES['fortune-world'][dispatcher].table,
        SWITCHES['hoshiori-pe'][dispatcher].table,
        `${dispatcher} table VA shared`,
      );
    }
    assert.equal(
      fortune.sectionBytesHash(hex(SWITCHES['fortune-world'].syscom.cmp)),
      hoshiori.sectionBytesHash(hex(SWITCHES['hoshiori-pe'].syscom.cmp)),
      'dispatcher section bytes identical (only .data/.rsrc payload and headers differ)',
    );
  },
);

// --- Runtime: one unified implementation must match the shared semantics ---

function makePlaybackState(configEntries = []) {
  return {
    game: {
      config: new Map(configEntries),
      saveKey: 'xver-test',
      pack: {sceneNames: [], commandNames: []},
    },
    playback: {
      messageSpeed: 20,
      autoCharacterWait: 70,
      autoMinimumWait: 300,
      voiceDuckLevel: 192,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    playbackDefaults: {
      messageSpeed: 33,
      autoCharacterWait: 71,
      autoMinimumWait: 301,
      voiceDuckLevel: 193,
      messageNowait: true,
      voiceDuckEnabled: false,
    },
    voiceMode: 0,
    voiceSpeedRate: 100,
    voiceSpeedSwitches: [false, false, false],
    options: new Map(),
    unhandledCommands: new Map(),
    stagePath: (path) => path,
    persistOptions() {
      this.persisted = (this.persisted ?? 0) + 1;
    },
  };
}

const cmd = (state, member, ...args) =>
  siglusSyscomCommand(state, member, {path: [63, member], args, named: []});

test('cross-version runtime: shared clamps 46/51/54 hold at 100/500/5000', async () => {
  assert.equal(playbackLimits.messageSpeed, 100);
  assert.equal(playbackLimits.autoCharacterWait, 500);
  assert.equal(playbackLimits.autoMinimumWait, 5000);
  const state = makePlaybackState();
  for (const [input, expected] of [
    [-1, 0],
    [0, 0],
    [1, 1],
    [100, 100],
    [101, 100],
    [100000, 100],
  ]) {
    assert.equal(await cmd(state, 46, input), 0);
    assert.equal(await cmd(state, 48), expected, `set_message_speed(${input}) clamp [0..100]`);
  }
  for (const [input, expected] of [
    [-1, 0],
    [0, 0],
    [500, 500],
    [501, 500],
  ]) {
    await cmd(state, 51, input);
    assert.equal(await cmd(state, 53), expected, `set_auto_moji(${input}) clamp [0..500]`);
  }
  for (const [input, expected] of [
    [-1, 0],
    [0, 0],
    [5000, 5000],
    [5001, 5000],
    [100000, 5000],
  ]) {
    await cmd(state, 54, input);
    assert.equal(await cmd(state, 56), expected, `set_auto_min(${input}) clamp [0..5000]`);
  }
});

test('cross-version runtime: koe_mode set keeps {0,1,2}, init copies raw, default resolver clamps', async () => {
  const state = makePlaybackState([['CONFIG.KOE_MODE', '2']]);
  for (const [input, expected] of [
    [0, 0],
    [1, 1],
    [2, 2],
    [3, 0],
    [-1, 0],
    [99, 0],
  ]) {
    assert.equal(await cmd(state, 148, input), 0);
    assert.equal(await cmd(state, 150), expected, `set_koe_mode(${input})`);
  }
  await cmd(state, 149);
  assert.equal(state.voiceMode, 2, 'init_koe_mode copies the cfg field');
  state.game.config.set('CONFIG.KOE_MODE', '5');
  await cmd(state, 149);
  assert.equal(state.voiceMode, 5, 'init_koe_mode stores raw, unlike set_koe_mode');
  state.game.config.delete('CONFIG.KOE_MODE');
  await cmd(state, 149);
  assert.equal(state.voiceMode, 0, 'init_koe_mode absent key keeps preset 0');
  assert.equal(resolveSiglusKoeModeDefault(new Map([['CONFIG.KOE_MODE', '5']])), 0);
  assert.equal(resolveSiglusKoeModeDefault(new Map([['CONFIG.KOE_MODE', '2']])), 2);
  assert.equal(resolveSiglusKoeModeDefault(new Map([['CONFIG.KOE_MODE', '-3']])), 0);
});

test('cross-version runtime: resets 47 raw, 52 clamps [0..500], 55 clamps [0..5000]; voice speed [100..300]', async () => {
  const state = makePlaybackState();
  state.playbackDefaults.messageSpeed = 150;
  await cmd(state, 47);
  assert.equal(
    await cmd(state, 48),
    150,
    'init_message_speed (47) is a raw cfg copy in every revision',
  );
  state.playbackDefaults.autoCharacterWait = 999;
  await cmd(state, 52);
  assert.equal(await cmd(state, 53), 500, 'init_auto_moji (52) re-enters the [0..500] clamp');
  state.playbackDefaults.autoCharacterWait = -5;
  await cmd(state, 52);
  assert.equal(await cmd(state, 53), 0);
  state.playbackDefaults.autoMinimumWait = 99999;
  await cmd(state, 55);
  assert.equal(await cmd(state, 56), 5000, 'init_auto_min (55) re-enters the [0..5000] clamp');
  state.playbackDefaults.autoMinimumWait = -3;
  await cmd(state, 55);
  assert.equal(await cmd(state, 56), 0);
  for (const [input, expected] of [
    [-50, 100],
    [0, 100],
    [100, 100],
    [300, 300],
    [301, 300],
  ]) {
    await cmd(state, 152, input);
    assert.equal(await cmd(state, 163), expected, `set_voice_speed(${input}) clamp [100..300]`);
  }
  await cmd(state, 162);
  assert.equal(state.voiceSpeedRate, 100, 'init_voice_speed (162) restores preset 100');
});

test('cross-version runtime: plain-object .call() drives syscom clamps; member past the 1.1.141.3 bound is unhandled', async () => {
  const plain = makePlaybackState();
  const viaProto = (member, ...args) =>
    SiglusPlayer.prototype.command.call(plain, {path: [63, member], args, named: []});
  assert.equal(await viaProto(46, 200), 0);
  assert.equal(
    plain.playback.messageSpeed,
    100,
    'message_speed clamp through prototype delegation',
  );
  assert.equal(await viaProto(148, 7), 0);
  assert.equal(plain.voiceMode, 0, 'koe_mode else-0 through prototype delegation');
  assert.equal(await cmd(plain, 341), undefined, 'member > 340 (1.1.141.3 bound) is unhandled');
  assert.equal(await cmd(plain, 999), undefined);
});

test(
  'sunnyside 1.1.142.1 global message aliases, MWND and movie seek dispatch',
  {skip: !isMounted('sunnyside')},
  () => {
    const {u32, hexBytes} = openBinary('sunnyside');
    for (const [global, op] of [
      [9, 1],
      [21, 18],
      [84, 49],
      [156, 85],
    ]) {
      const handler = u32(0x552e5c + 4 * global);
      assert.equal(hexBytes(handler, 6), 'c78594fdffff');
      assert.equal(u32(handler + 6), op);
    }
    for (const [op, handler] of [
      [0, 0x554f4c],
      [18, 0x5556e6],
      [30, 0x55616a],
      [32, 0x556122],
      [49, 0x55510e],
      [64, 0x5550ff],
      [80, 0x554fb6],
      [83, 0x555013],
      [85, 0x555e74],
    ])
      assert.equal(u32(0x556520 + 4 * (op + 5)), handler);
    assert.equal(u32(0x55da08 + 4 * 137), 0x55d278);
  },
);
