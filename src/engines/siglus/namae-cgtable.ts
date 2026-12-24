import type {ByteSource} from '../../core/source.js';
import {parseCgTable} from '../../formats/siglus/cgtable.js';
import {SiglusDbs} from '../../formats/siglus/dbs.js';
import {configIntPrefix} from './syscom-state.js';

/**
 * Player state owned by the cgtable (root 78), namae (roots 106/107/108),
 * mask (root 135) and database (root 105) helpers. SiglusPlayer passes
 * `this as unknown as SiglusNamaeCgTableState` so plain-object `.call()`
 * invocation of the prototype delegates keeps working.
 */
export interface SiglusNamaeCgTableState {
  game: {
    config: ReadonlyMap<string, string>;
    files: ReadonlyMap<string, ByteSource>;
    saveKey: string;
  };
  databases: Map<number, Promise<SiglusDbs | undefined>>;
  cgTable: Map<string, number>;
  cgNameByFlag: Map<number, string>;
  cgFlags: Map<number, number>;
  cgFlagLimit?: number;
  cgEntryFlags?: readonly (number | undefined)[];
  cgTableLoaded: boolean;
  cgTableDisabled: boolean;
  namaeValues: Map<number, string>;
}

/**
 * Native CGTABLE_FLAG_CNT (preset 1000 at 0x696532; parser string at
 * 0x69d7d6, %d via 0x6be460, validator call 0x6a2d80 with max 0x2710/min 0
 * at 0x69d7ed else preset retained). Sizes the cgtable flag intlist
 * ([esi+0x38] at 0x55f7d2, bound leaf 0x560da0).
 */
export function siglusCgFlagCount(config: ReadonlyMap<string, string> | undefined): number {
  const parsed = configIntPrefix(config?.get('CGTABLE_FLAG_CNT'), 1000);
  return parsed >= 0 && parsed <= 10000 ? parsed : 1000;
}

/**
 * Native MASK.CNT (preset 16 at 0x69654c; parser string at 0x69d8c5, %d via
 * 0x6be460, validator call 0x6a2d80 with max 0x100/min 0 at 0x69d8dc else
 * preset retained).
 */
export function siglusMaskCnt(config: ReadonlyMap<string, string> | undefined): number {
  const parsed = configIntPrefix(config?.get('MASK.CNT'), 16);
  return parsed >= 0 && parsed <= 256 ? parsed : 16;
}

/**
 * Native DATABASE.CNT (preset 0; parser string at 0x69d561, %d via 0x6be460,
 * validator call 0x6a2d80 with max 0x100/min 0 at 0x69d578 else preset
 * retained). The database slot vector is resized to it at init (0x619b90);
 * member 1 returns the vector size (0x55010b) and indexed lookup 0x5612a0
 * fails signed (idx<0 or idx>=count, jle at 0x5612ec) pushing nothing.
 */
export function siglusDatabaseCnt(config: ReadonlyMap<string, string> | undefined): number {
  const value = configIntPrefix(config?.get('DATABASE.CNT'), 0);
  return value >= 0 && value <= 256 ? value : 0;
}

/**
 * Loads CGTABLE_FILE rows into the name/flag maps. Native name-map builder
 * 0x68a4d0 is insert-if-absent (first entry wins; existing key skips the
 * insert at 0x68a74b) and the flag->name builder loop at 0x689c90 likewise
 * skips an existing flagNo key (signed `jge` at 0x689cc6). Neither builder
 * bounds-checks flagNo ([entry+0x18] is stored/returned raw, e.g. member 1
 * at 0x55f921), so out-of-range rows still resolve by name and by flag;
 * only the flag-vector consumers bound through leaf 0x560da0. Row retention
 * for the counts (member 4 at 0x55f88e, counter 0x689930) keeps every row,
 * with flagNo dropped only when outside the constructor cgFlagLimit filter.
 */
export async function loadSiglusCgTable(
  state: SiglusNamaeCgTableState,
  cgFlagLimit: number | undefined = state.cgFlagLimit,
): Promise<void> {
  if (state.cgTableLoaded) return;
  state.cgTableLoaded = true;
  const raw = state.game.config.get('CGTABLE_FILE')?.split('"')[1];
  if (!raw) return;
  const lower = raw.toLowerCase();
  const file = state.game.files.get(`dat/${lower}`) ?? state.game.files.get(lower);
  if (!file) return;
  const parsed = parseCgTable(new Uint8Array(await file.read(0, file.size)));
  const flags: (number | undefined)[] = [];
  for (const {name, flagNo} of parsed.entries) {
    const valid = flagNo >= 0 && (!cgFlagLimit || flagNo < cgFlagLimit);
    flags.push(valid ? flagNo : undefined);
    const key = name.toLowerCase();
    if (!state.cgTable.has(key)) state.cgTable.set(key, flagNo);
    if (!state.cgNameByFlag.has(flagNo)) state.cgNameByFlag.set(flagNo, name);
  }
  state.cgEntryFlags = flags;
}

/**
 * Marks a displayed CG name (and each `|`-composite segment, before any
 * `,` suffix, skipping `(`-prefixed parts) as viewed. Native auto-record
 * sites check the disable byte at +0x496 (0x637727 / 0x637a51), resolve the
 * name through lookup 0x68aa30, and store 1 through bound leaf 0x560da0
 * (0x63779d, and single-name form 0x6899fc via 0x6899b0): the store is
 * unconditional when the flag index is in bounds, overwriting any raw
 * script-written flag dword, and skipped when out of bounds (signed checks
 * at 0x560de7 / 0x560dfa).
 */
export function recordSiglusCgSeen(state: SiglusNamaeCgTableState, name: string): void {
  if (state.cgTableDisabled || !name || !state.cgTable.size) return;
  const count = siglusCgFlagCount(state.game?.config);
  let changed = false;
  const mark = (candidate: string) => {
    const flagNo = state.cgTable.get(candidate.toLowerCase());
    if (flagNo !== undefined && flagNo >= 0 && flagNo < count && state.cgFlags.get(flagNo) !== 1) {
      state.cgFlags.set(flagNo, 1);
      changed = true;
    }
  };
  mark(name);
  if (name.includes('|')) {
    for (const segment of name.split('|')) {
      const trimmed = segment.trim();
      if (!trimmed) continue;
      const comma = trimmed.indexOf(',');
      const partName = comma >= 0 ? trimmed.slice(0, comma).trim() : trimmed;
      if (partName && !partName.startsWith('(')) mark(partName);
    }
  }
  if (changed) {
    localStorage.setItem(
      state.game.saveKey + ':cgtable',
      JSON.stringify([...state.cgFlags.entries()]),
    );
  }
}

/**
 * Lazily loads (and promise-caches) `DATABASE.<nnn>` .dbs files for the
 * root-105 indexed members. Native resolves database[n] through the signed
 * bound-checked lookup 0x5612a0 (called at 0x5500d0) and dispatches members
 * 0/1/3/4/5/6/7 in 0x55fb30; a missing/unparseable slot yields an empty
 * table whose members return the 0 / '' / -1 defaults.
 */
function createEmptySiglusDbs(): SiglusDbs {
  // A configured DATABASE slot whose file is missing/unparseable still
  // occupies the native slot vector as an empty table: lookups then return
  // 0 / '' and find_num/find_str return -1 (unlike an unloaded slot whose
  // indexed access leaves the VM result untouched at 0).
  return Object.assign(Object.create(SiglusDbs.prototype), {
    bytes: new Uint8Array(0),
    rowCount: 0,
    columnCount: 0,
    rowIds: [],
    columns: [],
    view: new DataView(new ArrayBuffer(0)),
    dataOffset: 0,
    stringOffset: 0,
    encodingType: 0,
  }) as SiglusDbs;
}

export async function loadSiglusDatabase(
  state: SiglusNamaeCgTableState,
  index: number,
): Promise<SiglusDbs | undefined> {
  let pending = state.databases.get(index);
  if (!pending) {
    pending = (async () => {
      const entry = state.game.config.get(`DATABASE.${String(index).padStart(3, '0')}`);
      const name = entry?.split('"')[1];
      if (!name) return undefined;
      const lower = name.toLowerCase();
      const file =
        state.game.files.get(`dat/${lower}.dbs`) ??
        state.game.files.get(`dat/${lower}`) ??
        state.game.files.get(`${lower}.dbs`);
      if (!file) return createEmptySiglusDbs();
      try {
        return new SiglusDbs(new Uint8Array(await file.read(0, file.size)));
      } catch {
        return createEmptySiglusDbs();
      }
    })();
    state.databases.set(index, pending);
  }
  return pending;
}

export interface SiglusNamaeToken {
  root: number;
  id: number;
}

/**
 * Native namae resolve (leaf 0x5ce060): wstring length < 2 fails at
 * 0x5ce0b2 and > 3 fails at 0x5ce136; word0 0xFF0A (＊) -> root 107
 * (+0xa10 at 0x5ce1c9), 0xFF05 (％) -> root 106 (+0xac8 at 0x5ce1e7);
 * 1 letter id = letter-0xFF21 (uppercase fullwidth only, unsigned <= 0x19
 * via leaf 0x5cdf40: add 0xffff00df / cmp 0x19 at 0x5cdf43), 2 letters
 * id = (l1+1)*26 + l2 (imul 0x1a at 0x5ce29a, range 26..701). Any miss
 * logs severity 7 and returns 0 (al cleared at 0x5ce2d5).
 */
export function parseSiglusNamaeToken(key: string): SiglusNamaeToken | undefined {
  const chars = Array.from(key);
  if (chars.length < 2 || chars.length > 3) return undefined;
  const first = chars[0]!.charCodeAt(0);
  const root = first === 0xff0a ? 107 : first === 0xff05 ? 106 : undefined;
  if (root === undefined) return undefined;
  const letters = chars.slice(1).map((ch) => ch.charCodeAt(0) - 0xff21);
  if (letters.some((v) => v < 0 || v > 25)) return undefined;
  const id = letters.length === 1 ? letters[0]! : (letters[0]! + 1) * 26 + letters[1]!;
  return {root, id};
}

/**
 * Internal namaeValues key: disjoint ranges for the two 702-entry strlists
 * (％ root 106 -> 0..701, ＊ root 107 -> 1000..1701; get_size 702 at
 * 0x55e0c0 in dispatcher 0x55dfe0).
 */
export function siglusNamaeKey(root: number, id: number): number {
  return (root === 107 ? 1000 : 0) + id;
}

/** Native global.namae (root 108) resolve: hit -> [root, id], miss -> [108, 0]. */
export function resolveSiglusNamae(key: string): number[] {
  const parsed = parseSiglusNamaeToken(key);
  return parsed ? [parsed.root, parsed.id] : [108, 0];
}

/**
 * Text-display namae expansion. Native scanner 0x659a80 walks wchars:
 * 0xFF0A/0xFF05 at 0x659b14 opens a token, the next wchar must satisfy the
 * letter test (add 0xdf / unsigned cmp 0x19 at 0x659b62) or the prefix is
 * emitted literally, a second letter (same test at 0x659bb5) extends the
 * token to 3 wchars, and the value comes from leaf 0x5ce390 (call at
 * 0x659c03) whose strlist get 0x5610b0 yields '' for unregistered ids
 * (tables are pre-sized 702 empties). Uppercase fullwidth letters only.
 */
export function expandSiglusNamae(state: SiglusNamaeCgTableState, text: string): string {
  return text.replace(/[％＊][Ａ-Ｚ]{1,2}/gu, (token) => {
    const parsed = parseSiglusNamaeToken(token);
    return parsed ? (state.namaeValues.get(siglusNamaeKey(parsed.root, parsed.id)) ?? '') : token;
  });
}
