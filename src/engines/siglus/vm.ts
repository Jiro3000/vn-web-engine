import {byteDataView} from '../../core/binary.js';
import {scheduleFrameDeadline} from '../../core/frame-deadline.js';
import {HostTaskBudget} from '../../core/host-task-budget.js';
import type {SiglusScene, SiglusScenePack} from '../../formats/siglus/scene-pack.js';

export type Value = number | string;
export type Argument = Value | readonly Argument[];
export type SiglusLineAsset =
  | {kind: 'voice'; id: number}
  | {kind: 'graphic'; name: string; pattern: number}
  | {kind: 'background' | 'portrait' | 'cast' | 'music' | 'sound'; name: string}
  | {kind: 'movie'; name: string; loop: boolean};

export interface ScriptPosition {
  scene: string;
  offset: number;
  line: number;
}
export interface SiglusCommand extends ScriptPosition {
  path: number[];
  name?: string;
  args: Argument[];
  named: number[];
  readFlag?: number;
}
export type SiglusTag =
  | (SiglusCommand & {tag: 'command'})
  | (ScriptPosition & {tag: 'name' | 'text'; value: string; readFlag?: number});

export interface SiglusServices {
  command(command: SiglusCommand): Argument | undefined | Promise<Argument | undefined>;
  property(path: number[], value?: Value): Value | undefined;
  message(tag: Extract<SiglusTag, {tag: 'name' | 'text'}>): void | Promise<void>;
  trace?(tag: SiglusTag): void;
  resetStageForMenu?(): void;
  sceneEntered?(scene: SiglusScene): void;
  sceneStringUsed?(scene: SiglusScene, index: number): void;
  yieldDelay?(): number;
}

export interface SiglusFlagCounts {
  flag?: number;
  globalFlag?: number;
  callFlag?: number;
}

/**
 * Parses Gameexe.dat flag list sizes matching native 1.1.141.3 0x6963e1..0x696408 & 0x69d465..0x69d54d:
 * FLAG.CNT (default 1000, [0..10000]), GLOBAL_FLAG.CNT (default 1000, [0..10000]), CALL_FLAG.CNT (default 50, [0..256]).
 */
export function parseSiglusFlagCounts(
  config?: ReadonlyMap<string, string>,
): Required<SiglusFlagCounts> {
  // Native parses with the %d leaf 0x6be110 (digit prefix, int32 wrap) and
  // only then signed-range-validates via 0x6a2d80 ([0..max]); parse failure
  // or out-of-range keeps the preset default (0x6963e0: 1000/1000/50).
  const parse = (key: string, fallback: number, max: number): number => {
    const raw = config?.get(key);
    if (raw === undefined) return fallback;
    let i = 0;
    while (i < raw.length && ' \t\n\v\f\r'.includes(raw[i]!)) i++;
    let sign = 1;
    if (raw[i] === '+') i++;
    else if (raw[i] === '-') {
      sign = -1;
      i++;
    }
    let acc = 0;
    let digits = 0;
    while (i < raw.length) {
      const digit = raw.charCodeAt(i) - 0x30;
      if (digit < 0 || digit > 9) break;
      acc = (Math.imul(acc, 10) + digit) | 0;
      digits++;
      i++;
    }
    if (!digits) return fallback;
    const val = Math.imul(acc, sign);
    return val >= 0 && val <= max ? val : fallback;
  };
  return {
    flag: parse('FLAG.CNT', 1000, 10000),
    globalFlag: parse('GLOBAL_FLAG.CNT', 1000, 10000),
    callFlag: parse('CALL_FLAG.CNT', 50, 256),
  };
}

export interface SiglusCheckpoint {
  globals: [string, Value][];
  declaredListSizes?: [string, number][];
  frames: {
    scene: string;
    pc: number;
    line: number;
    stack: Argument[];
    points: number[];
    locals: [string, Value][];
    declarations: [number, number][];
    localListSizes?: [number, number][];
    localListInitialSizes?: [number, number][];
    callIntListSize?: number;
    callStrListSize?: number;
    references?: [number, readonly number[]][];
    pendingRetForm?: number;
  }[];
}

const globalCommand = 0x7e000000;
const localRoot = 83;
const userProperty = 127;
const callProperty = 125;
const emptyPath: number[] = [];
const sceneCodeViews = new WeakMap<Uint8Array, DataView>();
const elementOwner = (code: number): number => code >>> 24;
const elementIndex = (code: number): number => code & 0xffff;

// Native 0x54c4a0 global roots and 0x5502a0 mwnd members consuming a trailing 4-byte readFlag.
const readFlagGlobalRoots = new Set([
  0x0c, 0x12, 0x13, 0x4c, 0x4d, 0x5a, 0x5b, 0x64, 0x65, 0x66, 0x7f,
]);
const readFlagMwndMembers = new Set([4, 5, 9, 0x1a, 0x1b, 0x32, 0x33, 0x34]);

function hasTrailingReadFlag(path: readonly number[]): boolean {
  if (path.length === 1) return readFlagGlobalRoots.has(path[0]!);
  if (path.length >= 4) {
    const member = path.at(-1)!;
    if (
      readFlagMwndMembers.has(member) &&
      path[path.length - 4] === 3 &&
      path[path.length - 3] === -1 &&
      (path[0] === 37 || path[0] === 38 || path[0] === 49 || path[0] === 65)
    )
      return true;
  }
  return false;
}

const lineAssetIncludes: ReadonlyMap<
  string,
  readonly ['background' | 'portrait' | 'music' | 'sound', number]
> = new Map([
  ['$bg_set', ['background', 0]],
  ['$bg_disp_in', ['background', 0]],
  ['$bg_pan', ['background', 0]],
  ['$bg_pan_ud', ['background', 1]],
  ['$bg_pan_du', ['background', 1]],
  ['$bg_pan_lr', ['background', 1]],
  ['$bg_pan_rl', ['background', 1]],
  ['$set_face', ['portrait', 0]],
  ['$bgm_play', ['music', 0]],
  ['$pcmch_play', ['sound', 1]],
  ['$pcmch_play_loop', ['sound', 1]],
]);
const lineCastIncludes = new Set([
  '$$change_bs_face',
  '$$change_bs_only_face',
  '$$create_bs_object',
  '$$create_bs_object_back',
  '$$create_face',
]);
const literalCastCode = /^((?:bs[123]_)?[a-z][a-z0-9]\d\d_\d\d)(?:_act_)?$/i;

function lineBoundary(path: readonly number[]): boolean {
  const [root, member] = path;
  if (path.length === 1)
    return [2, 3, 4, 5, 12, 13, 14, 55, 76, 77, 115, 138, 140, 141].includes(root!);
  if (path.length === 2)
    return (
      (root === 24 && (member === 0 || member === 1)) ||
      (root === 86 && (member === 4 || member === 5))
    );
  return (
    path.length === 5 &&
    path[1] === 3 &&
    path[2] === -1 &&
    (root === 37 || root === 38 || root === 49 || root === 65) &&
    [4, 5, 0x32, 0x33, 0x34].includes(path[4]!)
  );
}

function literalLineAsset(
  path: readonly number[],
  args: readonly unknown[],
  named: readonly number[],
): SiglusLineAsset | undefined {
  const root = path[0];
  const op = path.at(-1);
  const positional = args.length - named.length;
  const messageVoice =
    path.length === 5 &&
    path[1] === 3 &&
    path[2] === -1 &&
    (root === 37 || root === 38 || root === 49 || root === 65) &&
    (op === 9 || op === 26 || op === 27);
  if (messageVoice || (path.length === 1 && [18, 87, 88, 89, 90, 91].includes(root!))) {
    const namedId = root === 87 || root === 88 || root === 89 ? named.indexOf(0) : -1;
    const id = namedId >= 0 ? args[positional + namedId] : positional > 0 ? args[0] : undefined;
    if (typeof id === 'number' && id >= 0) return {kind: 'voice', id};
  }
  const name = args[0];
  if (typeof name !== 'string' || !name) return;
  if (path.length === 1 && root === 41 && positional === 1)
    return {kind: 'graphic', name, pattern: 0};
  if (root === 135 && path.length === 4 && path[1] === -1 && op === 0)
    return {kind: 'graphic', name, pattern: 0};
  let index = (root === 37 || root === 38) && path[1] === 2 ? 2 : -1;
  if (
    path[1] === 3 &&
    path[2] === -1 &&
    ((path[4] === 30 && (root === 37 || root === 38)) || (path[4] === 53 && root === 38))
  )
    index = 5;
  if (index < 0) return;
  while (path[index] === -1 && path[index + 2] === 93) index += 3;
  if (path.length !== index + 3 || path[index] !== -1) return;
  if (op === 38) {
    const pattern = positional < 5 ? 0 : args[4];
    if (typeof pattern === 'number' && pattern >= 0) return {kind: 'graphic', name, pattern};
  }
  if (op === 53 && name.includes('|')) return {kind: 'graphic', name, pattern: 0};
  if (op === 120 || op === 121 || op === 122 || op === 143)
    return {kind: 'movie', name, loop: op === 121};
}

class ReturnFromHostScene {}

class ReturnToMenu {
  constructor(
    readonly scene: string,
    readonly entry: number,
  ) {}
}

// Built-in string comparisons use case-insensitive resource identifiers.
const foldAscii = (value: string): string =>
  value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

function binary(op: number, a: Value, b: Value): Value {
  if (op >= 16 && op <= 21 && typeof a === 'string' && typeof b === 'string') {
    a = foldAscii(a);
    b = foldAscii(b);
  }
  switch (op) {
    case 1:
      return typeof a === 'string' || typeof b === 'string' ? String(a) + b : (a + b) | 0;
    case 2:
      return (Number(a) - Number(b)) | 0;
    case 3:
      if (typeof a === 'string') {
        const count = Number(b) | 0;
        return count > 0 ? a.repeat(count) : '';
      }
      return Math.imul(Number(a), Number(b));
    case 4: {
      // Native 0x67f7fc: zero divisor logs severity 6 (0xa73630) and pushes 0;
      // cdq/idiv at 0x67f839/0x67f83a has no INT32_MIN/-1 guard (hardware #DE).
      // The web port returns the wrapped quotient (INT32_MIN) instead of faulting.
      const divisor = Number(b) | 0;
      return divisor === 0 ? 0 : Math.trunc((Number(a) | 0) / divisor) | 0;
    }
    case 5: {
      // Native 0x67f848: same zero-divisor log/push-0 (0xa73650); idiv remainder
      // at 0x67f888. INT32_MIN % -1 is 0 here; native faults on the overflow.
      const divisor = Number(b) | 0;
      return divisor === 0 ? 0 : ((Number(a) | 0) % divisor) | 0;
    }
    case 16:
      return Number(a === b);
    case 17:
      return Number(a !== b);
    case 18:
      return Number(a > b);
    case 19:
      return Number(a >= b);
    case 20:
      return Number(a < b);
    case 21:
      return Number(a <= b);
    case 32:
      return Number(Boolean(a && b));
    case 33:
      return Number(Boolean(a || b));
    case 49:
      return Number(a) & Number(b);
    case 50:
      return Number(a) | Number(b);
    case 51:
      return Number(a) ^ Number(b);
    case 52:
      return Number(a) << Number(b);
    case 53:
      return Number(a) >> Number(b);
    case 54:
      return (Number(a) >>> Number(b)) | 0;
    default:
      throw new Error(`Unsupported Siglus binary operator ${op}`);
  }
}

class Frame {
  pc: number;
  line = 0;
  pendingRetForm?: number;
  expectedRetForm?: number;
  callIntListSize?: number;
  callStrListSize?: number;
  readonly stack: Argument[] = [];
  readonly points: number[] = [];
  readonly locals = new Map<string, Value>();
  readonly declarations = new Map<number, number>();
  readonly localListSizes = new Map<number, number>();
  readonly localListInitialSizes = new Map<number, number>();
  readonly references = new Map<number, readonly number[]>();
  readonly code: DataView;
  constructor(
    readonly scene: SiglusScene,
    offset: number,
    readonly parameters: Argument[] = [],
  ) {
    this.pc = offset;
    let code = sceneCodeViews.get(scene.code);
    if (!code) {
      code = byteDataView(scene.code);
      sceneCodeViews.set(scene.code, code);
    }
    this.code = code;
  }
  byte(): number {
    return this.code.getUint8(this.pc++);
  }
  word(): number {
    const value = this.code.getInt32(this.pc, true);
    this.pc += 4;
    return value;
  }
  words(): number[] {
    const count = this.word();
    if (count < 0 || count > (this.code.byteLength - this.pc) / 4)
      throw new Error('Invalid Siglus argument table');
    const words: number[] = [];
    for (let index = 0; index < count; index++) words.push(this.word());
    return words;
  }
  pop(): Argument {
    const value = this.stack.pop();
    if (value === undefined) throw new Error('Siglus value stack underflow');
    return value;
  }
  scalar(): Value {
    const value = this.pop();
    if (typeof value === 'object') throw new Error('Expected a Siglus scalar');
    return value;
  }
  path(): number[] {
    const stack = this.stack;
    const start = this.points.pop();
    if (start === undefined || stack.length <= start)
      throw new Error('Missing Siglus element path');
    const path: number[] = [];
    for (let index = start; index < stack.length; index++) {
      const value = stack[index]!;
      if (Array.isArray(value)) {
        for (const member of value as readonly number[]) path.push(member);
      } else {
        path.push(Number(value));
      }
    }
    stack.length = start;
    return path;
  }
  args(): Argument[] {
    return this.readArguments(this.word());
  }
  private readArguments(count: number): Argument[] {
    if (count < 0 || count > (this.code.byteLength - this.pc) / 4)
      throw new Error('Invalid Siglus argument table');
    const args: Argument[] = [];
    for (let index = 0; index < count; index++) {
      const form = this.word();
      if (form === -1) {
        args.push(this.readArguments(this.word()));
      } else if (form === 0 || form === 10 || form === 20 || form === 30) {
        args.push(this.scalar());
      } else if (form > 0) {
        args.push(this.path());
      } else throw new Error(`Unsupported Siglus argument form ${form}`);
    }
    return count > 1 ? args.reverse() : args;
  }
}

/** SceneScript stack machine. Include commands can bind to equivalent host services. */
export class SiglusVm {
  private readonly globals = new Map<string, Value>();
  private readonly declaredListSizes = new Map<string, number>();
  private readonly frames: Frame[] = [];
  private readonly sceneJumps = new Map<Frame, Frame>();
  private readonly prunedFrames = new WeakSet<Frame>();
  private readonly taskBudget = new HostTaskBudget();
  private pendingLoad?: {checkpoint: SiglusCheckpoint; beforeResume: () => Promise<void>};

  private readonly flagCount: number;
  private readonly globalFlagCount: number;
  private readonly callFlagCount: number;

  constructor(
    private readonly pack: SiglusScenePack,
    private readonly services: SiglusServices,
    private readonly signal: AbortSignal,
    private readonly menu?: {scene: string; entry: number},
    flagCounts?: SiglusFlagCounts,
  ) {
    this.flagCount = flagCounts?.flag ?? 1000;
    this.globalFlagCount = flagCounts?.globalFlag ?? 1000;
    this.callFlagCount = flagCounts?.callFlag ?? 50;
  }

  async run(scene: string, label = 0): Promise<void> {
    let frames = [this.entry(scene, label)];
    let beforeResume: (() => Promise<void>) | undefined;
    for (;;) {
      try {
        const initialize = beforeResume;
        beforeResume = undefined;
        await this.resume(frames, initialize);
        return;
      } catch (error) {
        if (error instanceof ReturnToMenu) {
          this.services.resetStageForMenu?.();
          frames = [this.entry(error.scene, error.entry)];
        } else if (this.pendingLoad && error === this.pendingLoad.checkpoint) {
          frames = this.restore(this.pendingLoad.checkpoint);
          beforeResume = this.pendingLoad.beforeResume;
          this.pendingLoad = undefined;
        } else {
          throw error;
        }
      }
    }
  }

  /** Capture the stack while a host command is waiting at a save point. */
  checkpoint(commandResult?: Value): SiglusCheckpoint {
    const activeFrames = this.frames
      .filter((original) => !this.prunedFrames.has(original))
      .map((original) => this.sceneJumps.get(original) ?? original);
    const frames = activeFrames.map((frame) => ({
      scene: frame.scene.name,
      pc: frame.pc,
      line: frame.line,
      stack: [...frame.stack],
      points: [...frame.points],
      locals: [...frame.locals],
      declarations: [...frame.declarations],
      localListSizes: frame.localListSizes.size ? [...frame.localListSizes] : undefined,
      localListInitialSizes: frame.localListInitialSizes.size
        ? [...frame.localListInitialSizes]
        : undefined,
      callIntListSize: frame.callIntListSize,
      callStrListSize: frame.callStrListSize,
      references: [...frame.references],
      pendingRetForm: frame.pendingRetForm,
    }));
    if (!frames.length) throw new Error('Siglus has no running frame');
    const topRetForm = activeFrames.at(-1)!.pendingRetForm;
    if (commandResult !== undefined && topRetForm !== 0) frames.at(-1)!.stack.push(commandResult);
    return {
      globals: [...this.globals],
      declaredListSizes: this.declaredListSizes.size ? [...this.declaredListSizes] : undefined,
      frames,
    };
  }

  /** Read literal asset requests without running the script. A reveal may look past one page pause. */
  peekNextLineAssets(limit = 8, maxInstructions = 384, afterPagePause = false): SiglusLineAsset[] {
    if (limit <= 0 || !this.frames.length) return [];
    const assets: SiglusLineAsset[] = [];
    const seen = new Set<string>();
    const add = (asset: SiglusLineAsset) => {
      if (afterPagePause) return;
      const key = JSON.stringify(asset);
      if (!seen.has(key) && assets.length < limit) {
        seen.add(key);
        assets.push(asset);
      }
    };
    const visitedJumps = new Set<number>();
    let frameIndex = this.frames.length - 1;
    let frame = this.sceneJumps.get(this.frames[frameIndex]!) ?? this.frames[frameIndex]!;
    let pc = frame.pc;
    let stack: unknown[] = [...frame.stack];
    let points = [...frame.points];
    try {
      for (let step = 0; step < maxInstructions && assets.length < limit; step++) {
        const code = frame.code;
        if (pc < 0 || pc >= code.byteLength) break;
        const readWord = (): number => {
          const v = code.getInt32(pc, true);
          pc += 4;
          return v;
        };
        const readArgs = (): unknown[] => {
          const count = readWord();
          if (count < 0 || count > (code.byteLength - pc) / 4) throw new Error('bounds');
          const out: unknown[] = [];
          for (let i = 0; i < count; i++) {
            const form = readWord();
            if (form === -1) out.push(readArgs());
            else if (form === 0 || form === 10 || form === 20 || form === 30) out.push(stack.pop());
            else if (form > 0) {
              const start = points.pop();
              out.push(start !== undefined && stack.length > start ? stack.splice(start) : []);
            } else throw new Error('form');
          }
          return out.reverse();
        };
        const op = code.getUint8(pc++);
        switch (op) {
          case 0:
            step = maxInstructions;
            break;
          case 1:
            pc += 4;
            break;
          case 2: {
            const form = readWord();
            const raw = readWord();
            if (form === 20) stack.push(frame.scene.strings[raw]);
            else if (form === 10) stack.push(raw);
            break;
          }
          case 3: {
            const form = readWord();
            if (form === 10 || form === 20) stack.pop();
            break;
          }
          case 4: {
            const form = readWord();
            if (form === 10 || form === 20) stack.push(stack.at(-1) ?? null);
            break;
          }
          case 5: {
            const start = points.pop();
            if (start !== undefined && stack.length > start) stack.length = start;
            stack.push(null);
            break;
          }
          case 6: {
            const start = points.at(-1);
            if (start === undefined) {
              step = maxInstructions;
              break;
            }
            const slice = stack.slice(start);
            points.push(stack.length);
            stack.push(...slice);
            break;
          }
          case 7: {
            const form = readWord();
            pc += 4;
            if (form === 11 || form === 21) stack.pop();
            break;
          }
          case 8:
            points.push(stack.length);
            break;
          case 9:
            break;
          case 16:
          case 17:
          case 18: {
            const label = readWord();
            if (op !== 16) {
              const condition = stack.pop();
              if (typeof condition !== 'number' && typeof condition !== 'string') return assets;
              if (Boolean(condition) !== (op === 17)) break;
            }
            const target = frame.scene.labels[label];
            const visitKey = (frameIndex << 24) ^ (target ?? -1);
            if (target === undefined || visitedJumps.has(visitKey)) {
              step = maxInstructions;
              break;
            }
            visitedJumps.add(visitKey);
            pc = target;
            break;
          }
          case 19:
          case 20:
            step = maxInstructions;
            break;
          case 21:
          case 22:
            if (frameIndex > 0) {
              frameIndex--;
              frame = this.sceneJumps.get(this.frames[frameIndex]!) ?? this.frames[frameIndex]!;
              pc = frame.pc;
              stack = [...frame.stack];
              points = [...frame.points];
              if (frame.pendingRetForm) stack.push(null);
            } else {
              step = maxInstructions;
            }
            break;
          case 32: {
            pc += 12;
            stack.pop();
            const start = points.pop();
            if (start !== undefined && stack.length > start) stack.length = start;
            break;
          }
          case 33: {
            const form = readWord();
            const operator = code.getUint8(pc++);
            // Mirror native pre-pop form gate (0x67f3b1): form != 10 untouched.
            if (form !== 10) break;
            const value = stack.pop();
            const supported = operator === 1 || operator === 2 || operator === 48;
            if (supported) {
              stack.push(
                typeof value === 'number'
                  ? operator === 1
                    ? value
                    : operator === 2
                      ? -value | 0
                      : ~value
                  : null,
              );
            }
            break;
          }
          case 34: {
            const form1 = readWord();
            const form2 = readWord();
            const operator = code.getUint8(pc++);
            // Mirror native form routing (0x67f660): mismatched forms untouched.
            const matched =
              form1 === 10 ? form2 === 10 : form1 === 20 && (form2 === 10 || form2 === 20);
            if (!matched) break;
            const right = stack.pop();
            const left = stack.pop();
            const valid =
              form1 === 10
                ? operator === 1 ||
                  operator === 2 ||
                  operator === 3 ||
                  operator === 4 ||
                  operator === 5 ||
                  (operator >= 16 && operator <= 21) ||
                  operator === 32 ||
                  operator === 33 ||
                  (operator >= 49 && operator <= 54)
                : form2 === 10
                  ? operator === 3
                  : operator === 1 || (operator >= 16 && operator <= 21);
            // Numeric operations are bounded. Avoid speculative string construction.
            if (valid) {
              stack.push(
                typeof left === 'number' && typeof right === 'number'
                  ? binary(operator, left, right)
                  : null,
              );
            }
            break;
          }
          case 48: {
            pc += 4;
            const args = readArgs();
            const namedCount = readWord();
            if (namedCount < 0 || namedCount > (code.byteLength - pc) / 4) {
              step = maxInstructions;
              break;
            }
            const named = Array.from({length: namedCount}, readWord).reverse();
            const retForm = readWord();
            const start = points.pop();
            const rawPath = start !== undefined && stack.length > start ? stack.splice(start) : [];
            const path = rawPath.flatMap((v) =>
              Array.isArray(v) ? (v as number[]) : [typeof v === 'number' ? v : Number.NaN],
            );
            if (hasTrailingReadFlag(path)) pc += 4;
            if (lineBoundary(path)) {
              if (
                afterPagePause &&
                path.length === 1 &&
                retForm === 0 &&
                (path[0] === 13 || path[0] === 14 || path[0] === 115)
              ) {
                afterPagePause = false;
                break;
              }
              return assets;
            }
            const id = path.length === 1 ? path[0]! : -1;
            const include = elementOwner(id) === elementOwner(globalCommand);
            if (include) {
              const name = this.pack.commandNames[elementIndex(id)];
              const hint = name && lineAssetIncludes.get(name);
              if (hint) {
                const [kind, arg] = hint;
                const resource = args[arg];
                if (typeof resource === 'string' && resource) add({kind, name: resource});
              } else if (name && lineCastIncludes.has(name)) {
                for (const code of args.slice(0, args.length - named.length)) {
                  const resource =
                    typeof code === 'string' ? literalCastCode.exec(code)?.[1] : undefined;
                  if (resource) add({kind: 'cast', name: resource});
                }
              } else if (name !== '$$init_bs_async_change_time') {
                // Unknown scripts can branch, display text, or wait for input.
                return assets;
              }
            } else {
              const asset = literalLineAsset(path, args, named);
              if (asset) add(asset);
            }
            if (retForm !== 0) {
              if (retForm === 23) points.push(stack.length);
              stack.push(null);
            }
            break;
          }
          case 49:
            return assets;
          case 50:
            stack.pop();
            break;
          case 51:
          case 52:
            // Native 1.1.141.3 0x67f175 (`cmp eax, 0x32; ja next`): 0x33
            // (CD_SEL_BLOCK_START) and 0x34 (CD_SEL_BLOCK_END) are 0-operand no-ops.
            break;
          default:
            step = maxInstructions;
            break;
        }
      }
    } catch {
      // Best-effort read-only prefetch; ignore partial/symbolic stack shapes cleanly.
    }
    return assets;
  }

  requestLoad(checkpoint: SiglusCheckpoint, beforeResume: () => Promise<void>): never {
    this.pendingLoad = {checkpoint, beforeResume};
    throw checkpoint;
  }

  get canSuspend(): boolean {
    return this.frames.length > 0;
  }

  /** Run a host-invoked scenario while the current command is suspended. */
  async callScene(
    scene: string,
    entry: number | string = 0,
    parameters: Argument[] = [],
  ): Promise<Value> {
    this.signal.throwIfAborted();
    if (!this.frames.length) throw new Error('No Siglus command to suspend');
    try {
      if (typeof entry === 'number')
        return await this.call(this.entry(scene, entry, parameters), this.frames.length);
      const script = this.pack.scene(scene);
      const offset = this.commandOffset(script, entry);
      if (offset === undefined) throw new Error(`Missing Siglus system command ${scene}.${entry}`);
      return await this.call(new Frame(script, offset, parameters), this.frames.length);
    } catch (error) {
      if (error instanceof ReturnFromHostScene) return 0;
      throw error;
    }
  }

  private commandOffset(script: SiglusScene, entry: string): number | undefined {
    const exported = this.pack.commandNames.findIndex(
      (name, index) =>
        name === entry && this.pack.sceneNames[this.pack.commandScenes[index * 2]!] === script.name,
    );
    return exported >= 0
      ? this.pack.commandScenes[exported * 2 + 1]
      : script.commands[script.commandNames.indexOf(entry)];
  }

  /** Inspect leading parameter declarations up to the first `ARG_BIND` opcode (`9`). */
  commandArity(scene: string, entry: string): number | undefined {
    const script = this.pack.scene(scene);
    const offset = this.commandOffset(script, entry);
    if (offset === undefined) return undefined;
    const {code} = script;
    const view = new DataView(code.buffer, code.byteOffset, code.byteLength);
    let pc = offset;
    let count = 0;
    while (pc < code.length) {
      const op = code[pc++]!;
      if (op === 1) {
        if (pc + 4 > code.length) return undefined;
        pc += 4;
      } else if (op === 7) {
        if (pc + 8 > code.length) return undefined;
        const form = view.getInt32(pc, true);
        pc += 8;
        if (form === 11 || form === 21) return undefined;
        count++;
      } else if (op === 9) {
        return count;
      } else {
        return undefined;
      }
    }
    return undefined;
  }

  returnFromHostScene(): never {
    throw new ReturnFromHostScene();
  }

  currentPosition(): {scene: string; line: number} | undefined {
    const original = this.frames.at(-1);
    if (!original) return;
    const frame = this.sceneJumps.get(original) ?? original;
    return {scene: frame.scene.name, line: frame.line};
  }

  /** Native 1.1.141.3 0x54fc20 case 0x8b (139): active call stack depth (DAT_00ae1a68+0xb8, >= 1). */
  callStackCount(): number {
    let count = 0;
    for (const f of this.frames) {
      if (!this.prunedFrames.has(f)) count++;
    }
    return Math.max(1, count);
  }

  /** Native 1.1.141.3 0x54fc20 case 0x8a (138) -> 0x5c71f0: drop up to `drop` caller frames, keeping >= 1. */
  delCallStack(drop: number): void {
    const n = drop | 0;
    if (n <= 0) return;
    this.setCallStackCount(Math.max(1, this.callStackCount() - n));
  }

  /** Native 1.1.141.3 0x54fc20 case 0x8c (140) -> 0x5c71f0: shrink active call stack to `target` (1 <= target < depth). */
  setCallStackCount(target: number): void {
    const desired = target | 0;
    const current = this.callStackCount();
    if (desired < 1 || desired >= current) return;
    let toPrune = current - desired;
    // Prune the most recent non-pruned caller frames immediately below the currently executing frame.
    for (let i = this.frames.length - 2; i >= 0 && toPrune > 0; i--) {
      const f = this.frames[i]!;
      if (!this.prunedFrames.has(f)) {
        this.prunedFrames.add(f);
        toPrune--;
      }
    }
  }

  /** Native 1.1.141.3 0x54fc20 case 0x8d (141) -> 0x5c71f0(1): discard all pending caller frames. */
  clearCallStack(): void {
    this.setCallStackCount(1);
  }

  returnToMenu(scene = this.menu?.scene, entry = this.menu?.entry): never {
    if (scene === undefined || entry === undefined)
      throw new Error('Siglus menu scene is undefined');
    throw new ReturnToMenu(scene, entry);
  }

  private activeFrame(): Frame | undefined {
    const raw = this.frames.at(-1);
    return raw ? (this.sceneJumps.get(raw) ?? raw) : undefined;
  }

  private canonicalPath(path: readonly number[]): number[] {
    // Native 1.1.141.3 0x54cfcb..0x54cfe5 -> 0x54d0cc..0x54d0e6:
    // excall[0].f ([65, -1, 0, 7, ...]) aliases story flag bank F ([30, ...]) at [0xae1a50]+0x398 (0x5cdac7).
    if (path[0] === 65 && path[1] === -1 && path[2] === 0 && path[3] === 7) {
      return [30, ...path.slice(4)];
    }
    return [...path];
  }

  /** Write a value through an element-reference path (e.g. intref args for system.get_calendar). */
  assign(path: readonly number[], value: Value): void {
    const frame = this.activeFrame();
    if (!frame) throw new Error('Siglus has no running frame');
    const slot = path[1];
    const reference =
      path[0] === localRoot && slot !== undefined && elementOwner(slot) === callProperty
        ? frame.references.get(elementIndex(slot))
        : undefined;
    this.property(
      frame,
      this.canonicalPath(reference ? [...reference, ...path.slice(2)] : path),
      value,
    );
  }

  /** Resolve the current element count of an intlist reference (0x66ce20 / 0x66d950). */
  intListSize(path: readonly number[]): number | undefined {
    const frame = this.activeFrame();
    const slot = path[1];
    const reference =
      frame && path[0] === localRoot && slot !== undefined && elementOwner(slot) === callProperty
        ? frame.references.get(elementIndex(slot))
        : undefined;
    const base = this.canonicalPath(reference ? [...reference, ...path.slice(2)] : path);
    if (frame) return this.listSize(frame, base);
    if (base.length === 1) {
      const r = base[0]!;
      if (r >= 25 && r <= 30) return this.flagCount;
      if (r === 31 || r === 32) return this.globalFlagCount;
    }
    if (base.length === 2 && base[0] === localRoot && base[1] === 0) return this.callFlagCount;
    return undefined;
  }

  readIntList(path: readonly number[], start: number, count: number): number[] {
    const frame = this.activeFrame();
    if (!frame || count <= 0) return [];
    const slot = path[1];
    const reference =
      path[0] === localRoot && slot !== undefined && elementOwner(slot) === callProperty
        ? frame.references.get(elementIndex(slot))
        : undefined;
    const base = this.canonicalPath(reference ? [...reference, ...path.slice(2)] : path);
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      // Native element leaves take a signed int32 index (0x560da0 `js` guard);
      // wrap the computed index so start+i overflow cannot alias past it.
      out.push(Number(this.property(frame, [...base, -1, (start + i) | 0])) | 0);
    }
    return out;
  }

  writeIntList(path: readonly number[], start: number, values: readonly number[]): void {
    const frame = this.activeFrame();
    if (!frame) return;
    const slot = path[1];
    const reference =
      path[0] === localRoot && slot !== undefined && elementOwner(slot) === callProperty
        ? frame.references.get(elementIndex(slot))
        : undefined;
    const base = this.canonicalPath(reference ? [...reference, ...path.slice(2)] : path);
    for (let i = 0; i < values.length; i++) {
      this.property(frame, [...base, -1, (start + i) | 0], values[i]! | 0);
    }
  }

  private restore(checkpoint: SiglusCheckpoint): Frame[] {
    const system = [...this.globals].filter(([key]) => key.startsWith('31.'));
    this.globals.clear();
    for (const [key, value] of checkpoint.globals)
      if (!key.startsWith('31.')) this.globals.set(key, value);
    for (const [key, value] of system) this.globals.set(key, value);
    this.declaredListSizes.clear();
    for (const [key, size] of checkpoint.declaredListSizes ?? [])
      this.declaredListSizes.set(key, size);
    return checkpoint.frames.map((saved) => {
      const scene = this.pack.scene(saved.scene);
      if (!Number.isInteger(saved.pc) || saved.pc < 0 || saved.pc >= scene.code.length)
        throw new Error('Invalid Siglus save address');
      const frame = new Frame(scene, saved.pc);
      frame.line = saved.line;
      frame.stack.push(...saved.stack);
      frame.points.push(...saved.points);
      for (const [key, value] of saved.locals) frame.locals.set(key, value);
      for (const [key, form] of saved.declarations) frame.declarations.set(key, form);
      for (const [key, size] of saved.localListSizes ?? []) frame.localListSizes.set(key, size);
      for (const [key, size] of saved.localListInitialSizes ?? saved.localListSizes ?? [])
        frame.localListInitialSizes.set(key, size);
      frame.callIntListSize = saved.callIntListSize;
      frame.callStrListSize = saved.callStrListSize;
      for (const [key, reference] of saved.references ?? []) frame.references.set(key, reference);
      frame.pendingRetForm = saved.pendingRetForm;
      return frame;
    });
  }

  private async resume(
    frames: Frame[],
    beforeResume?: () => Promise<void>,
    index = 0,
  ): Promise<Value> {
    const frame = frames[index]!;
    this.frames.push(frame);
    try {
      if (index + 1 < frames.length) {
        const retForm = frame.pendingRetForm;
        const child = frames[index + 1]!;
        if (retForm !== undefined) child.expectedRetForm = retForm;
        const result = await this.resume(frames, beforeResume, index + 1);
        frame.pendingRetForm = undefined;
        if (this.prunedFrames.has(frame)) return result;
        if (retForm !== 0) frame.stack.push(result);
      } else {
        frame.pendingRetForm = undefined;
        await beforeResume?.();
      }
      return await this.execute(frame, index);
    } finally {
      this.frames.pop();
      this.sceneJumps.delete(frame);
      this.prunedFrames.delete(frame);
    }
  }

  private async call(frame: Frame, depth: number): Promise<Value> {
    this.frames.push(frame);
    try {
      return await this.execute(frame, depth);
    } finally {
      this.frames.pop();
      this.sceneJumps.delete(frame);
      this.prunedFrames.delete(frame);
    }
  }

  private entry(name: string, label: number, parameters: Argument[] = []): Frame {
    const scene = this.pack.scene(name);
    const offset = scene.entries[label];
    if (offset === undefined) throw new Error(`Missing Siglus entry ${name}:${label}`);
    const frame = this.labelFrame(scene, offset, parameters);
    this.services.sceneEntered?.(scene);
    return frame;
  }

  private labelFrame(scene: SiglusScene, offset: number, parameters: Argument[]): Frame {
    const frame = new Frame(scene, offset);
    const indices = [0, 0];
    for (const value of parameters) {
      // Native gosub leaf 0x67fd50 binds only argstruct types 10 (int, cmp at
      // 0x67fe2b) and 20 (str, cmp at 0x67fe61) into the callee L/K lists;
      // path/reference entries are skipped without consuming a slot counter
      // (inc ebx only at 0x67fe52, inc edi only at 0x67fe87).
      if (typeof value === 'object') continue;
      const list = typeof value === 'string' ? 1 : 0;
      frame.locals.set(`${localRoot}.${list}.-1.${indices[list]}`, value);
      indices[list] = indices[list]! + 1;
    }
    return frame;
  }

  private propertyForm(frame: Frame, path: readonly number[]): number | undefined {
    const root = path[0] ?? 0;
    const member = path[1] ?? 0;
    if (root === localRoot) {
      if (elementOwner(member) === callProperty)
        return [...frame.declarations.values()][elementIndex(member)];
      return member === 1 ? 21 : 11;
    }
    if (elementOwner(root) !== userProperty) return undefined;
    const index = elementIndex(root);
    if (index < this.pack.properties.length / 2) return this.pack.properties[index * 2];
    return frame.scene.properties[index * 2 - this.pack.properties.length];
  }

  private intListBitWidth(member: number): number {
    // Native 1.1.141.3 0x55d587..0x55d629: 3=bit(1), 4=bit2(2), 5=bit4(4), 6=bit16(16), 7=bit8(8).
    return member === 3
      ? 1
      : member === 4
        ? 2
        : member === 5
          ? 4
          : member === 6
            ? 16
            : member === 7
              ? 8
              : 0;
  }

  /**
   * Current element count of a list receiver, mirroring native vector sizes:
   * the bound leaf 0x560da0 (int) / 0x5610b0 (str) compares idx against the
   * same vector count get_size reports, via signed `jle` (idx >= count is
   * out of bounds -> NULL -> get 0/'', set no-op). Undefined for receivers
   * whose native size is not established here (roots 106/107).
   */
  private listSize(frame: Frame, receiver: readonly number[]): number | undefined {
    if (receiver.length === 1) {
      const r = receiver[0]!;
      if (r >= 25 && r <= 30) return this.flagCount;
      if (r === 31 || r === 32) return this.globalFlagCount;
      if (r === 34) return this.flagCount;
      if (r === 106 || r === 107) return 702;
      if (r === 35) return this.globalFlagCount;
      if (elementOwner(r) === userProperty) {
        const lk =
          (elementIndex(r) >= this.pack.properties.length / 2 ? frame.scene.name + ':' : '') +
          receiver.join('.');
        const sIdx = elementIndex(r) * 2 + 1;
        return (
          this.declaredListSizes.get(lk) ??
          this.pack.properties[sIdx] ??
          frame.scene.properties[sIdx - this.pack.properties.length] ??
          0
        );
      }
      return undefined;
    }
    if (receiver.length === 2 && receiver[0] === localRoot) {
      if (receiver[1] === 0) return frame.callIntListSize ?? this.callFlagCount;
      if (receiver[1] === 1) return frame.callStrListSize ?? this.callFlagCount;
      if (elementOwner(receiver[1]!) === callProperty) {
        const declKey = [...frame.declarations.keys()][elementIndex(receiver[1]!)];
        return declKey !== undefined ? (frame.localListSizes.get(declKey) ?? 0) : 0;
      }
    }
    return undefined;
  }

  private isIntListReceiver(frame: Frame, receiver: readonly number[]): boolean {
    if (receiver.length === 1 && receiver[0]! >= 25 && receiver[0]! <= 32) return true;
    if (receiver.length === 2 && receiver[0] === localRoot && receiver[1] === 0) return true;
    const form = this.propertyForm(frame, receiver);
    return form === 11 || form === 14;
  }

  private property(frame: Frame, rawPath: number[], value?: Value): Value {
    const path = this.canonicalPath(rawPath);
    const owned = this.services.property(path, value);
    if (owned !== undefined) return owned;
    const root = path[0] ?? 0;
    // Native 1.1.141.3 0x55d3d0: intlist bit views apply to ALL intlists (A..F, cur_call.L, declared intlist).
    const length = path.length;
    const bitWidth =
      length >= 4 && path[length - 2] === -1 ? this.intListBitWidth(path[length - 3]!) : 0;
    if (bitWidth) {
      const basePath = path.slice(0, -3);
      const idx = path[length - 1]!;
      if (this.isIntListReceiver(frame, basePath)) {
        // Native bit leaves (setters 0x5d2620/0x5d2840/0x5d2a60/0x5d2c80) form
        // bitPos = idx*w in int32 (e.g. `leal (,%eax,4),%esi` at 0x5d288a),
        // test its sign (`js` at 0x5d2893), then bounds-check wordIdx=bitPos>>5
        // against the vector word count with signed `jle` (0x5d28be). The
        // multiply wraps: idx 0x40000000 at width 4 lands on word 0, not OOR
        // (Pillar2 #390-#394).
        const bitPos = Math.imul(idx, bitWidth);
        if (bitPos < 0) return 0;
        const boundWords = this.listSize(frame, basePath);
        const wordIdx = bitPos >> 5;
        if (boundWords !== undefined && wordIdx >= boundWords) return 0;
        const mask = (1 << bitWidth) - 1;
        const shift = bitPos & 31;
        const wordPath = [...basePath, -1, wordIdx];
        if (value !== undefined) {
          const cur = Number(this.property(frame, wordPath)) | 0;
          this.property(
            frame,
            wordPath,
            (cur & ~(mask << shift)) | ((Number(value) & mask) << shift),
          );
        }
        return ((Number(this.property(frame, wordPath)) | 0) >>> shift) & mask;
      }
    }
    // Native element leaves 0x560da0 (int: signed `js` at 0x560de7, count
    // `cmp/jle` at 0x560dfc) and 0x5610b0 (str: `js` at 0x5610f5, `jle` at
    // 0x561112) return NULL outside [0, size): getters push 0 (int leaf
    // 0x682ea0) or '' (str dispatcher 0x55e05f retform 10/20), setters store
    // nothing (0x55d380 je-skip). Applies to A..F/Z/G/S/M, declared lists and
    // cur_call L/K; scalar property paths (no -1 index segment) are exempt.
    if (length >= 3 && path[length - 2] === -1) {
      const size = this.listSize(frame, path.slice(0, -2));
      const idx = path[length - 1]!;
      if (size !== undefined && (idx < 0 || idx >= size)) {
        if (value !== undefined) return 0;
        const form =
          this.propertyForm(frame, path) ??
          (root === 34 || root === 35 || root === 106 || root === 107 ? 20 : 0);
        return form === 20 || form === 21 ? '' : 0;
      }
    }
    const index = elementIndex(root);
    const sceneProperty =
      elementOwner(root) === userProperty && index >= this.pack.properties.length / 2;
    const store = root === localRoot ? frame.locals : this.globals;
    const pathKey =
      path.length === 2
        ? `${root}.${path[1]}`
        : path.length === 3
          ? `${root}.${path[1]}.${path[2]}`
          : path.join('.');
    const key = sceneProperty ? `${frame.scene.name}:${pathKey}` : pathKey;
    if (value !== undefined) {
      store.set(key, value);
      return value;
    }
    const stored = store.get(key);
    if (stored !== undefined) return stored;
    const stringRoot = root === 34 || root === 35 || root === 106 || root === 107;
    const form = this.propertyForm(frame, path) ?? (stringRoot ? 20 : 0);
    return form === 20 || form === 21 ? '' : 0;
  }

  private setList(
    frame: Frame,
    receiver: number[],
    [start, ...values]: Argument[],
    form?: number,
  ): void {
    // Native 1.1.141.3 0x55d3d0 lines 584-646 + 0x560da0: skips out-of-bounds/negative indices without throwing.
    if (typeof start !== 'number') throw new Error('Invalid Siglus list start index');
    const base = start | 0;
    for (const [index, value] of values.entries()) {
      if (form === 21) {
        if (typeof value !== 'string') throw new Error('Expected a Siglus list string');
      } else if (typeof value !== 'number') {
        throw new Error('Expected a Siglus list integer');
      }
      // Signed int32 target index: native set leaf 0x560da0 rejects wrapped
      // negatives via `js`; a JS double sum would alias to a huge positive key.
      const targetIdx = (base + index) | 0;
      if (targetIdx < 0) continue;
      this.property(frame, [...receiver, -1, targetIdx], value);
    }
  }

  private async execute(initial: Frame, depth = 0): Promise<Value> {
    if (depth >= 128) throw new Error('Siglus call stack overflow');
    let frame = initial;
    for (let steps = 0; ; steps++) {
      if (steps % 8192 === 0) {
        this.signal.throwIfAborted();
        if (steps) {
          const delay = this.services.yieldDelay?.() ?? 0;
          // A configured sleep is part of playback. Otherwise yield only when
          // the host's work slice has run out, without nested timer delays.
          if (delay > 0) {
            await new Promise<void>((resolve) => scheduleFrameDeadline(delay, resolve));
            this.taskBudget.reset();
            this.signal.throwIfAborted();
          } else {
            const yieldTask = this.taskBudget.checkpoint();
            if (yieldTask) {
              await yieldTask;
              this.signal.throwIfAborted();
            }
          }
        }
      }
      const offset = frame.pc;
      const position = () => ({scene: frame.scene.name, offset, line: frame.line});
      try {
        const op = frame.byte();
        switch (op) {
          case 0:
            break;
          case 1:
            frame.line = frame.word();
            break;
          case 2: {
            const form = frame.word();
            const raw = frame.word();
            // Native (0x67ea74): form 10 pushes int, form 20 pushes string,
            // any other form falls back pushing nothing.
            if (form === 10) {
              frame.stack.push(raw);
            } else if (form === 20) {
              const value = frame.scene.strings[raw];
              if (value === undefined) throw new Error('Invalid Siglus string index');
              frame.stack.push(value);
              if (
                value.length === 7 ||
                value.length === 11 ||
                value.length === 12 ||
                value.length === 16
              )
                this.services.sceneStringUsed?.(frame.scene, raw);
            }
            break;
          }
          case 3: {
            const form = frame.word();
            // Native (0x67f265): form 10 int-pop, form 20 string-pop, else no-op.
            if (form === 10 || form === 20) frame.pop();
            break;
          }
          case 4: {
            const form = frame.word();
            // Native (0x67f2ba): form 10/20 dup, other forms no-op.
            if (form === 10 || form === 20) frame.stack.push(frame.stack.at(-1)!);
            break;
          }
          case 5: {
            const path = frame.path();
            const slot = path[1];
            const reference =
              path[0] === localRoot && slot !== undefined && elementOwner(slot) === callProperty
                ? frame.references.get(elementIndex(slot))
                : undefined;
            if (reference && path.length === 2) {
              // The object-valued property becomes the replacement root of the
              // current element, whose following members still need its point.
              frame.points.push(frame.stack.length);
              frame.stack.push(reference);
            } else {
              frame.stack.push(
                this.property(frame, reference ? [...reference, ...path.slice(2)] : path),
              );
            }
            break;
          }
          case 6: {
            const start = frame.points.at(-1);
            if (start === undefined) throw new Error('Missing Siglus element to copy');
            frame.points.push(frame.stack.length);
            frame.stack.push(...frame.stack.slice(start));
            break;
          }
          case 7: {
            const form = frame.word();
            const index = frame.word();
            if (form === 11 || form === 21) {
              const initialSize = Math.max(0, Number(frame.scalar()) | 0);
              frame.localListSizes.set(index, initialSize);
              frame.localListInitialSizes.set(index, initialSize);
            }
            frame.declarations.set(index, form);
            break;
          }
          case 8:
            frame.points.push(frame.stack.length);
            break;
          case 9: {
            for (const [i, value] of frame.parameters.entries()) {
              if (i >= frame.declarations.size)
                throw new Error('Unsupported Siglus parameter binding');
              if (Array.isArray(value)) frame.references.set(i, value as readonly number[]);
              else frame.locals.set(`${localRoot}.${(callProperty << 24) | i}`, value as Value);
            }
            break;
          }
          case 16:
          case 17:
          case 18: {
            const op = frame.code.getUint8(offset);
            const label = frame.word();
            const jump = op === 16 || Boolean(frame.scalar()) === (op === 17);
            if (jump) {
              const target = frame.scene.labels[label];
              if (target === undefined) throw new Error(`Invalid Siglus label ${label}`);
              frame.pc = target;
            }
            break;
          }
          case 19:
          case 20: {
            const label = frame.word();
            const args = frame.args();
            const target = frame.scene.labels[label];
            if (target === undefined) throw new Error(`Invalid Siglus label ${label}`);
            const sub = this.labelFrame(frame.scene, target, args);
            sub.expectedRetForm = op === 20 ? 20 : 10;
            frame.pendingRetForm = sub.expectedRetForm;
            try {
              const value = await this.call(sub, depth + 1);
              if (this.prunedFrames.has(initial)) return value;
              frame.stack.push(value);
            } finally {
              frame.pendingRetForm = undefined;
            }
            break;
          }
          case 21: {
            // 1.1.141.3 0x67fea0 lines 276-297: return arg is forwarded only when its type matches expectedRetForm (10=int, 20=str).
            // Type/count mismatch (cmp esi,1 at 0x67ffc0/0x67fff6, arg type cmp
            // at 0x67ffc8/0x680001) pushes the typed zero (0x67ffde int / '' via
            // 0xa500a0 at 0x680014) instead of failing; a reference-form arg is
            // just another mismatch. Other retforms push nothing (0x680038).
            const args = frame.args();
            const value = args.length === 1 ? args[0] : undefined;
            if (frame.expectedRetForm === 20) return typeof value === 'string' ? value : '';
            if (frame.expectedRetForm === 10) return typeof value === 'number' ? value : 0;
            return typeof value === 'object' ? 0 : (value ?? 0);
          }
          case 22:
            return frame.expectedRetForm === 20 ? '' : 0;
          case 32: {
            frame.word();
            const rhsForm = frame.word();
            frame.word();
            if ((rhsForm !== 10 && rhsForm !== 20) || Array.isArray(frame.stack.at(-1))) {
              // Reference-form RHS (native 0x67eeb6): leaf 0x682fb0 pops the
              // RHS path segment into the argstruct, then LHS segment pops
              // and the dispatcher set-mode binds the reference into the LHS
              // declaration instead of storing a scalar.
              const refPath = frame.path();
              const path = frame.path();
              const slot = path[1];
              if (
                path[0] === localRoot &&
                slot !== undefined &&
                elementOwner(slot) === callProperty
              ) {
                frame.references.set(elementIndex(slot), refPath);
              } else {
                this.property(frame, path, refPath as unknown as Value);
              }
              break;
            }
            const value = frame.scalar();
            const path = frame.path();
            const slot = path[1];
            const reference =
              path[0] === localRoot && slot !== undefined && elementOwner(slot) === callProperty
                ? frame.references.get(elementIndex(slot))
                : undefined;
            this.property(frame, reference ? [...reference, ...path.slice(2)] : path, value);
            break;
          }
          case 33: {
            const form = frame.word();
            const op = frame.byte();
            // Native 0x67f397: form != 10 returns before any pop (operand
            // untouched); form 10 with an invalid subop consumes the operand
            // and pushes nothing (jne 0x67f5ae after the pop).
            if (form !== 10) break;
            const value = Number(frame.scalar());
            // Native 0x67f3cb op-1 path (0x67f335) re-pushes the popped int32
            // dword unchanged; coerce like neg (0x67f3eb) / not (0x67f3df) so
            // a host-produced double cannot leak past the identity op.
            if (op === 1) frame.stack.push(value | 0);
            else if (op === 2) frame.stack.push(-value | 0);
            else if (op === 48) frame.stack.push(~value);
            break;
          }
          case 34: {
            const form1 = frame.word();
            const form2 = frame.word();
            const op = frame.byte();
            // Native leaf 0x67f660 form routing: mismatched/other forms are
            // untouched no-push exits BEFORE any pop (0x67f693/0x67f896/
            // 0x67f932); matched forms pop both operands, and an invalid
            // subop for the path consumes them without pushing.
            if (form1 === 10) {
              if (form2 !== 10) break;
              const right = frame.scalar();
              const left = frame.scalar();
              if (
                op === 1 ||
                op === 2 ||
                op === 3 ||
                op === 4 ||
                op === 5 ||
                (op >= 16 && op <= 21) ||
                op === 32 ||
                op === 33 ||
                (op >= 49 && op <= 54)
              ) {
                frame.stack.push(binary(op, left, right));
              }
              break;
            }
            if (form1 !== 20) break;
            if (form2 === 10) {
              const count = frame.scalar();
              const text = frame.scalar();
              if (op === 3) frame.stack.push(binary(3, text, count));
              break;
            }
            if (form2 !== 20) break;
            {
              const right = frame.scalar();
              const left = frame.scalar();
              if (op === 1 || (op >= 16 && op <= 21)) {
                frame.stack.push(binary(op, left, right));
              }
            }
            break;
          }
          case 48: {
            frame.word(); // Overload index, reflected in the argument forms and count.
            const args = frame.args();
            const named = frame.words().reverse();
            const retForm = frame.word();
            const rawPath = frame.path();
            // Native 1.1.141.3 C_elm_call (0x54ce20 -> 0x680060): call-local
            // reference properties (owner 0x7d) resolve to their target path
            // before command dispatch, matching op 5 (read) and op 32 (write).
            const refSlot = rawPath[1];
            const reference =
              rawPath[0] === localRoot &&
              refSlot !== undefined &&
              elementOwner(refSlot) === callProperty
                ? frame.references.get(elementIndex(refSlot))
                : undefined;
            const path = this.canonicalPath(
              reference ? [...reference, ...rawPath.slice(2)] : rawPath,
            );
            const id = path.length === 1 ? path[0]! : -1;
            const include =
              elementOwner(id) === elementOwner(globalCommand) ? elementIndex(id) : -1;
            const name = this.pack.commandNames[include];
            const readFlag = hasTrailingReadFlag(path) ? frame.word() : undefined;
            const command = {...position(), path, args, named, name, readFlag};
            this.services.trace?.({...command, tag: 'command'});
            const pushResult = (value: Argument): void => {
              if (retForm === 0) return;
              if (retForm === 23 && Array.isArray(value)) {
                frame.points.push(frame.stack.length);
                frame.stack.push(value);
              } else {
                frame.stack.push(value);
              }
            };
            if (path.length === 2 && path[0]! >= 25 && path[0]! <= 32) {
              if (path[1] === 1) {
                // 1.1.102.1 (0x5313aa): assign consecutive integer list entries.
                this.setList(frame, path.slice(0, 1), args);
                pushResult(0);
                break;
              }
              if (path[1] === 2) {
                // Native 1.1.141.3 0x55d3d0 case 2 (0x55d64f) -> leaf 0x560cd0:
                // fixed roots are registered locked (byte [this+0xb4]==0, helper
                // 0x5d38b0), so resize only logs severity 2 via 0x68f530 with
                // name + " はサイズを変更できません。" (0xa50b94) and keeps the size.
                pushResult(0);
                break;
              }
              if (path[1] === 9) {
                // Native 1.1.141.3 0x55d3d0 line 528 -> 0x55d663 & 0x5cd3a0/0x5cd6d0:
                // A..F (25..30) use FLAG.CNT (default 1000); G/Z (31..32) use GLOBAL_FLAG.CNT (default 1000).
                pushResult(path[0]! <= 30 ? this.flagCount : this.globalFlagCount);
                break;
              }
              if (path[1] === 10 && path[0]! <= 30) {
                for (const key of this.globals.keys()) {
                  if (key.startsWith(path[0] + '.')) this.globals.delete(key);
                }
                pushResult(0);
                break;
              }
              if (path[1] === 8 && (args.length === 2 || args.length === 3)) {
                // Native 1.1.141.3 0x55d3d0 lines 555-582: no-op when last < first; skips < 0 via 0x560da0.
                const first = Math.max(0, Number(args[0]) | 0);
                const last = Number(args[1]) | 0;
                const fill = args.length >= 3 ? Number(args[2]) | 0 : 0;
                if (last >= first) {
                  if (last - first > 1_000_000) throw new Error('Invalid Siglus list clear range');
                  for (let index = first; index <= last; index++)
                    this.property(frame, [path[0]!, -1, index], fill);
                }
                pushResult(0);
                break;
              }
            }
            // Native 1.1.141.3 0x55d3d0 lines 507-646: bit views (3=1, 4=2, 5=4, 6=16, 7=8) recursively support sets(1), clear(8), get_size(9).
            if (path.length >= 3 && (path.at(-1) === 1 || path.at(-1) === 8 || path.at(-1) === 9)) {
              const bitMember = path.at(-2)!;
              const bitWidth = this.intListBitWidth(bitMember);
              const basePath = path.slice(0, -2);
              if (bitWidth > 0 && this.isIntListReceiver(frame, basePath)) {
                const opMember = path.at(-1)!;
                const bitReceiver = path.slice(0, -1);
                if (opMember === 1) {
                  this.setList(frame, bitReceiver, args);
                  pushResult(0);
                  break;
                }
                if (opMember === 8 && (args.length === 2 || args.length === 3)) {
                  const first = Math.max(0, Number(args[0]) | 0);
                  const last = Number(args[1]) | 0;
                  const fill = args.length >= 3 ? Number(args[2]) | 0 : 0;
                  if (last >= first) {
                    if (last - first > 1_000_000)
                      throw new Error('Invalid Siglus list clear range');
                    for (let index = first; index <= last; index++)
                      this.property(frame, [...bitReceiver, -1, index], fill);
                  }
                  pushResult(0);
                  break;
                }
                if (opMember === 9) {
                  let wordCount = this.flagCount;
                  if (basePath.length === 1 && basePath[0]! >= 25 && basePath[0]! <= 32) {
                    wordCount = basePath[0]! <= 30 ? this.flagCount : this.globalFlagCount;
                  } else if (
                    basePath.length === 2 &&
                    basePath[0] === localRoot &&
                    basePath[1] === 0
                  ) {
                    wordCount = frame.callIntListSize ?? this.callFlagCount;
                  } else if (elementOwner(basePath[0]!) === userProperty && basePath.length === 1) {
                    const lk =
                      (elementIndex(basePath[0]!) >= this.pack.properties.length / 2
                        ? frame.scene.name + ':'
                        : '') + basePath.join('.');
                    const sIdx = elementIndex(basePath[0]!) * 2 + 1;
                    wordCount =
                      this.declaredListSizes.get(lk) ??
                      this.pack.properties[sIdx] ??
                      frame.scene.properties[sIdx - this.pack.properties.length] ??
                      0;
                  } else if (
                    basePath[0] === localRoot &&
                    basePath.length === 2 &&
                    elementOwner(basePath[1]!) === callProperty
                  ) {
                    const declKey = [...frame.declarations.keys()][elementIndex(basePath[1]!)];
                    wordCount =
                      declKey !== undefined ? (frame.localListSizes.get(declKey) ?? 0) : 0;
                  }
                  pushResult((wordCount * (32 / bitWidth)) | 0);
                  break;
                }
              }
            }
            if (path.length === 2 && path[1] === 1 && (path[0] === 106 || path[0] === 107)) {
              // Same invalid-member fallthrough as 34/35 below (dispatcher 0x55dfe0).
              pushResult(0);
              break;
            }
            if (
              path.length === 2 &&
              path[1] === 2 &&
              (path[0] === 34 || path[0] === 35 || path[0] === 106 || path[0] === 107)
            ) {
              // Native 1.1.141.3 0x55dfe0 case 2 (0x55e0b4) -> leaf 0x560fe0:
              // locked fixed strlists (roots 34/35 at +0x678/+0x730 and 106/107
              // at +0xa10/+0xac8 via 0x54fe44..0x54fec3) log severity 2 via
              // 0x68f530 (0x56107a) and keep their size instead of throwing.
              pushResult(0);
              break;
            }
            if (path.length === 2 && (path[0] === 34 || path[0] === 35)) {
              if (path[1] === 1) {
                // Native strlist dispatcher 0x55dfe0 has no member 1 (exact
                // cmp chain 3/2/4 at 0x55e09d..0x55e0bb): falls through to the
                // invalid-command log at 0x55e0dc, handled with no store/push.
                pushResult(0);
                break;
              }
              if (path[1] === 3) {
                for (const key of this.globals.keys()) {
                  if (key.startsWith(path[0] + '.')) this.globals.delete(key);
                }
                pushResult(0);
                break;
              }
              if (path[1] === 4) {
                // Native 1.1.141.3 0x55dfe0 line 570 & 0x5cd3a0/0x5cd6d0: S (34) uses FLAG.CNT, M (35) uses GLOBAL_FLAG.CNT.
                pushResult(path[0] === 34 ? this.flagCount : this.globalFlagCount);
                break;
              }
            }
            if (path.length === 3 && path[0] === localRoot && path[1] === 0) {
              if (path[2] === 9) {
                // Native 1.1.141.3 0x5c6f49 & 0x55d3d0: cur_call.L defaults to CALL_FLAG.CNT (50) and is resizable.
                pushResult(frame.callIntListSize ?? this.callFlagCount);
                break;
              }
              if (path[2] === 2 && args.length === 1) {
                const nextSize = Math.max(0, Number(args[0]) | 0);
                frame.callIntListSize = nextSize;
                const prefix = `${localRoot}.0.-1.`;
                for (const key of frame.locals.keys()) {
                  if (!key.startsWith(prefix)) continue;
                  if (Number(key.slice(prefix.length)) >= nextSize) frame.locals.delete(key);
                }
                pushResult(0);
                break;
              }
              if (path[2] === 10) {
                const prefix = `${localRoot}.0.`;
                for (const key of frame.locals.keys()) {
                  if (key.startsWith(prefix)) frame.locals.delete(key);
                }
                frame.callIntListSize = undefined;
                pushResult(0);
                break;
              }
            }
            if (path.length === 3 && path[0] === localRoot && path[1] === 1) {
              if (path[2] === 4) {
                // Native 1.1.141.3 0x5c6fcf & 0x55dfe0: cur_call.K defaults to CALL_FLAG.CNT (50) and is resizable.
                pushResult(frame.callStrListSize ?? this.callFlagCount);
                break;
              }
              if (path[2] === 2 && args.length === 1) {
                const nextSize = Math.max(0, Number(args[0]) | 0);
                frame.callStrListSize = nextSize;
                const prefix = `${localRoot}.1.-1.`;
                for (const key of frame.locals.keys()) {
                  if (!key.startsWith(prefix)) continue;
                  if (Number(key.slice(prefix.length)) >= nextSize) frame.locals.delete(key);
                }
                pushResult(0);
                break;
              }
              if (path[2] === 3) {
                const prefix = `${localRoot}.1.`;
                for (const key of frame.locals.keys()) {
                  if (key.startsWith(prefix)) frame.locals.delete(key);
                }
                frame.callStrListSize = undefined;
                pushResult(0);
                break;
              }
            }
            if (id === 3) {
              if (args.length) this.returnToMenu(String(args[0]), Number(args[1] ?? 0));
              this.returnToMenu();
            }
            if (id === 4) {
              frame = this.entry(String(args[0]), Number(args[1] ?? 0), args.slice(2));
              this.sceneJumps.set(initial, frame);
              break;
            }
            if (id === 5) {
              const sub = this.entry(String(args[0]), Number(args[1] ?? 0), args.slice(2));
              sub.expectedRetForm = retForm;
              frame.pendingRetForm = retForm;
              let value: Value;
              try {
                value = await this.call(sub, depth + 1);
              } finally {
                frame.pendingRetForm = undefined;
              }
              if (this.prunedFrames.has(initial)) return value;
              pushResult(value);
              break;
            }
            const receiverPath = path.length > 1 ? path.slice(0, -1) : emptyPath;
            const member = path.at(-1)!;
            const form = receiverPath.length ? this.propertyForm(frame, receiverPath) : undefined;
            const declaredList =
              elementOwner(receiverPath[0]!) === userProperty && receiverPath.length === 1;
            const localDeclaration =
              receiverPath[0] === localRoot &&
              receiverPath.length === 2 &&
              elementOwner(receiverPath[1]!) === callProperty
                ? [...frame.declarations.keys()][elementIndex(receiverPath[1]!)]
                : undefined;
            const listKey = declaredList
              ? (elementIndex(receiverPath[0]!) >= this.pack.properties.length / 2
                  ? frame.scene.name + ':'
                  : '') + receiverPath.join('.')
              : undefined;
            const sizeIndex = elementIndex(receiverPath[0]!) * 2 + 1;
            const staticDeclaredSize = declaredList
              ? (this.pack.properties[sizeIndex] ??
                frame.scene.properties[sizeIndex - this.pack.properties.length])
              : undefined;
            const declaredSize =
              localDeclaration !== undefined
                ? frame.localListSizes.get(localDeclaration)
                : declaredList
                  ? (this.declaredListSizes.get(listKey!) ?? staticDeclaredSize)
                  : undefined;
            if (
              declaredSize !== undefined &&
              ((form === 11 && member === 9) || (form === 21 && member === 4))
            ) {
              // 1.1.102.1 local declaration 0x64a2f0 uses the usual list
              // dispatchers. Intlist member 9 (0x531241) and strlist member 4 return its length.
              pushResult(declaredSize);
              break;
            }
            if (
              ((receiverPath[0] === localRoot && receiverPath.length === 2) || declaredList) &&
              (form === 11 || form === 14 || form === 21)
            ) {
              if (member === 1 && form === 21) {
                // Strlist member 1 does not exist natively (dispatcher
                // 0x55dfe0 cmp chain 3/2/4 only): handled invalid-command
                // log, nothing stored. Intlist member 1 (forms 11/14) sets.
                pushResult(0);
                break;
              }
              if (member === 1 && form !== 21) {
                this.setList(frame, receiverPath, args, form);
                pushResult(0);
                break;
              }
              if (member === 2 && args.length === 1) {
                const nextSize = Math.max(0, Number(args[0]) | 0);
                if (localDeclaration !== undefined)
                  frame.localListSizes.set(localDeclaration, nextSize);
                else if (listKey !== undefined) this.declaredListSizes.set(listKey, nextSize);
                const store = receiverPath[0] === localRoot ? frame.locals : this.globals;
                const prefix = (listKey ?? receiverPath.join('.')) + '.-1.';
                for (const key of store.keys()) {
                  if (!key.startsWith(prefix)) continue;
                  const idx = Number(key.slice(prefix.length));
                  if (idx >= nextSize) store.delete(key);
                }
                pushResult(0);
                break;
              }
              if (
                member === 8 &&
                (form === 11 || form === 14) &&
                (args.length === 2 || args.length === 3)
              ) {
                // Native 1.1.141.3 0x55d720: int32 first/last/value; no-op when first > last.
                const rawFirst = args[0];
                const rawLast = args[1];
                const rawValue = args.length >= 3 ? args[2] : 0;
                if (
                  typeof rawFirst !== 'number' ||
                  typeof rawLast !== 'number' ||
                  typeof rawValue !== 'number'
                )
                  throw new Error('Invalid Siglus list clear range');
                const first = rawFirst | 0;
                const last = rawLast | 0;
                const value = rawValue | 0;
                const start = Math.max(0, first);
                const end = declaredSize !== undefined ? Math.min(last, declaredSize - 1) : last;
                if (end - start > 1_000_000) throw new Error('Invalid Siglus list clear range');
                for (let index = start; index <= end; index++)
                  this.property(frame, [...receiverPath, -1, index], value);
                pushResult(0);
                break;
              }
            }
            if (
              (declaredList || localDeclaration !== undefined) &&
              ((member === 10 && form === 11) || (member === 3 && form === 21))
            ) {
              const store = localDeclaration === undefined ? this.globals : frame.locals;
              const prefix = (listKey ?? receiverPath.join('.')) + '.';
              for (const key of store.keys()) {
                if (key.startsWith(prefix)) store.delete(key);
              }
              if (declaredList && listKey !== undefined) this.declaredListSizes.delete(listKey);
              if (
                localDeclaration !== undefined &&
                frame.localListInitialSizes.has(localDeclaration)
              ) {
                frame.localListSizes.set(
                  localDeclaration,
                  frame.localListInitialSizes.get(localDeclaration)!,
                );
              }
              pushResult(0);
              break;
            }
            const isStrListReceiver =
              !receiverPath.includes(-1) &&
              (form === 21 ||
                (receiverPath.length === 1 && (receiverPath[0] === 34 || receiverPath[0] === 35)) ||
                (receiverPath.length === 2 &&
                  receiverPath[0] === localRoot &&
                  receiverPath[1] === 1));
            const receiver =
              path.length > 1 &&
              !isStrListReceiver &&
              (path[0] === localRoot ||
                elementOwner(path[0]!) === userProperty ||
                path[0] === 34 ||
                path[0] === 35)
                ? this.property(frame, receiverPath)
                : undefined;
            frame.pendingRetForm = retForm;
            let result: Argument | undefined;
            try {
              // Native 1.1.141.3 slot dispatcher 0x680060 reads the slot form
              // dword ([ecx+4] at 0x68008d) and routes form 0x14 (20, string)
              // to the string dispatcher 0x55e150 (call at 0x6800ec; member 6
              // cnt at 0x55e249) regardless of the last scalar stored through
              // the port's untyped local store (anemoi __ui_thumbnail_list:319
              // assigns int 0 to a form-20 local, :320 calls .6 on it).
              const handled =
                typeof receiver === 'string' || (form === 20 && !Array.isArray(receiver))
                  ? this.stringCommand(
                      typeof receiver === 'string' ? receiver : String(receiver ?? ''),
                      member,
                      args,
                    )
                  : this.services.command(command);
              result =
                handled && typeof handled === 'object' && 'then' in handled
                  ? await handled
                  : handled;
            } finally {
              frame.pendingRetForm = undefined;
            }
            if (this.pendingLoad) throw this.pendingLoad.checkpoint;
            if (result !== undefined) pushResult(result);
            else if (include >= 0) {
              const count = this.pack.commandScenes.length / 2;
              const target =
                include < count
                  ? this.pack.sceneNames[this.pack.commandScenes[include * 2]!]
                  : frame.scene.name;
              const entry =
                include < count
                  ? this.pack.commandScenes[include * 2 + 1]
                  : frame.scene.commands[include - count];
              if (target === undefined || entry === undefined)
                throw new Error(`Unknown Siglus command ${id}`);
              const sub = new Frame(this.pack.scene(target), entry, args);
              sub.expectedRetForm = retForm;
              frame.pendingRetForm = retForm;
              let value: Value;
              try {
                value = await this.call(sub, depth + 1);
              } finally {
                frame.pendingRetForm = undefined;
              }
              if (this.prunedFrames.has(initial)) return value;
              pushResult(value);
            } else throw new Error(`Unsupported Siglus command ${path.join('.')}`);
            this.signal.throwIfAborted();
            break;
          }
          case 49:
          case 50: {
            const isText = frame.code.getUint8(offset) === 49;
            const readFlag = isText ? frame.word() : undefined;
            const tag = {
              ...position(),
              tag: isText ? ('text' as const) : ('name' as const),
              value: String(frame.scalar()),
              readFlag,
            };
            this.services.trace?.(tag);
            const writing = this.services.message(tag);
            if (writing) await writing;
            break;
          }
          case 51:
          case 52:
            // Native 1.1.141.3 0x67f175 (`cmp eax, 0x32; ja 0x67f5b1`):
            // CD_SEL_BLOCK_START (0x33) and CD_SEL_BLOCK_END (0x34) are 0-operand marker no-ops.
            break;
          default:
            throw new Error(`Unsupported Siglus opcode ${frame.code.getUint8(offset)}`);
        }
      } catch (error) {
        if (
          error instanceof ReturnToMenu ||
          error instanceof ReturnFromHostScene ||
          (this.pendingLoad && error === this.pendingLoad.checkpoint)
        )
          throw error;
        this.signal.throwIfAborted();
        throw new Error(
          `${frame.scene.name}:${frame.line} @ ${offset.toString(16)}: ${error instanceof Error ? error.message : String(error)}`,
          {cause: error},
        );
      }
    }
  }

  private stringCommand(receiver: string, member: number, args: Argument[]): Value {
    const arg0 = Number(args[0] ?? 0) | 0;
    const charWidth = (character: string): number => {
      const code = character.codePointAt(0)!;
      return code <= 0x7f || (code >= 0xff61 && code <= 0xff9f) ? 1 : 2;
    };
    switch (member) {
      case 0:
        // Native 1.1.141.3 0x6bba90: folds ASCII 'a'..'z' only (not fullwidth/Unicode).
        return receiver.replace(/[a-z]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 32));
      case 1:
        // Native 1.1.141.3 0x6bbaf0: folds ASCII 'A'..'Z' only (not fullwidth/Unicode).
        return foldAscii(receiver);
      case 7: {
        // Native 1.1.141.3 0x55e30c: signed int32 display-column limit (1 halfwidth / 2 fullwidth).
        // The width loop steps per UTF-16 code unit (`movzx word [esi]; add esi,2`
        // at 0x55e358/0x55e392), so an astral character counts as two width-2
        // units and the cut may split a surrogate pair.
        const limit = arg0;
        let width = 0;
        let end = 0;
        for (let index = 0; index < receiver.length; index++) {
          width += charWidth(receiver[index]!);
          if (width > limit) break;
          end = index + 1;
        }
        return receiver.slice(0, end);
      }
      case 2:
        // Native 1.1.141.3 0x55e2b9..0x55e2cf: clamp int32 count to [0, len].
        return receiver.slice(0, Math.max(0, Math.min(receiver.length, arg0)));
      case 3: {
        // 1.1.141.3 0x55e150: end = clamp(rawStart + len, clampedStart, receiver.length)
        const rawStart = arg0;
        const clampedStart = Math.max(0, rawStart);
        if (args.length <= 1) return receiver.slice(clampedStart);
        const len = Number(args[1] ?? 0) | 0;
        const end = Math.max(clampedStart, Math.min(receiver.length, (rawStart + len) | 0));
        return receiver.slice(clampedStart, end);
      }
      case 4: {
        // Native 1.1.141.3 0x55e3ac..0x55e3c2: start = clamp((len - arg0) | 0, 0, len).
        const pos = Math.max(0, Math.min(receiver.length, (receiver.length - arg0) | 0));
        return receiver.slice(pos);
      }
      case 5: {
        // 1.1.80.8 0x645ac3: str.len returns halfwidth(1)/fullwidth(2) display-column width.
        // Native iterates UTF-16 code units (0x55e284 `add esi,2` loop), so a
        // surrogate pair contributes 2+2 rather than one code point's width.
        let width = 0;
        for (let index = 0; index < receiver.length; index++) width += charWidth(receiver[index]!);
        return width;
      }
      case 6:
        // 1.1.80.8 0x645ab1: str.cnt returns code-unit count.
        return receiver.length;
      case 8: {
        // 1.1.141.3 0x55e150 lines 254-290: mid_len uses raw signed start for both skip and start+len bound.
        const rawStart = arg0;
        const hasLimit = args.length > 1;
        // 1.1.141.3 0x55e68c: limit = arg2 + arg1 as a wrapping 32-bit add,
        // compared signed (`jg` at 0x55e691) against the column count.
        const limit = (rawStart + (Number(args[1] ?? 0) | 0)) | 0;
        let col = 0;
        let out = '';
        // Per-code-unit scan (`add esi,2` at 0x55e69f/0x55e6be), as in case 7.
        for (let index = 0; index < receiver.length; index++) {
          const character = receiver[index]!;
          const width = charWidth(character);
          if (col < rawStart) {
            col += width;
            continue;
          }
          col += width;
          if (hasLimit && col > limit) break;
          out += character;
        }
        return out;
      }
      case 9: {
        // Native 1.1.141.3 0x55e3ec: signed int32 display-column limit scanning backwards.
        // Steps per UTF-16 code unit from the end (`movzx word [edx-2]` at
        // 0x55e450), so split('') not code points.
        const limit = arg0;
        const chars = receiver.split('');
        let width = 0;
        let begin = chars.length;
        while (begin > 0) {
          width += charWidth(chars[begin - 1]!);
          if (width > limit) break;
          begin--;
        }
        return chars.slice(begin).join('');
      }
      case 10:
        // Native 0x55e6de: needle is copied from the argstruct string slot
        // (+0xc at 0x55e6fc); a missing/non-string arg reads the zeroed
        // default '' entry, so find('') == 0 rather than searching "undefined".
        return foldAscii(receiver).indexOf(foldAscii(typeof args[0] === 'string' ? args[0] : ''));
      case 11: {
        // 1.1.141.3 0x55e792..0x55e7df (std::wstring::rfind): empty needle returns receiver.length via cmovb.
        // Missing/non-string needle reads the default '' argstruct slot (0x55e763).
        const needle = foldAscii(typeof args[0] === 'string' ? args[0] : '');
        return foldAscii(receiver).lastIndexOf(needle);
      }
      case 12: {
        // 1.1.141.3 0x55e81e -> 0x6bb960 -> 0x6bd940: optional +/- followed directly by ASCII digits (no leading space skip), 32-bit signed wrap.
        let i = 0;
        let sign = 1;
        if (receiver.charCodeAt(i) === 0x2b) i++;
        else if (receiver.charCodeAt(i) === 0x2d) {
          i++;
          sign = -1;
        }
        if (i >= receiver.length) return 0;
        const first = receiver.charCodeAt(i) - 0x30;
        if (first < 0 || first > 9) return 0;
        let acc = 0;
        while (i < receiver.length) {
          const digit = receiver.charCodeAt(i) - 0x30;
          if (digit < 0 || digit > 9) break;
          acc = (Math.imul(acc, 10) + digit) | 0;
          i++;
        }
        return Math.imul(acc, sign);
      }
      case 13: {
        // 1.1.141.3 0x55e7f1..0x55e81c: returns UTF-16 code unit or -1 when out of bounds.
        const index = Number(args[0] ?? 0) | 0;
        return index >= 0 && index < receiver.length ? receiver.charCodeAt(index) : -1;
      }
      default:
        throw new Error(`Unsupported Siglus string command ${member}`);
    }
  }
}
