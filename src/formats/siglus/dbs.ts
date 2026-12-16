import {byteDataView} from '../../core/binary.js';
import {unpackSiglusLz} from './compression.js';
import {dbsMask} from './tables.js';

/** Native fold leaf 0x6bbaf0: per UTF-16 code unit, U+0041..U+005A -> +0x20. */
function foldDbsAsciiLower(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    out += String.fromCharCode(code >= 0x41 && code <= 0x5a ? code + 0x20 : code);
  }
  return out;
}

// Verified against SiglusEngine.exe 1.1.134.0 (0x5b9860, 0x5b97f0, 0x6bde00, 0x5b9e00, 0x5b9eb0).
const dbsKeyOuter = 0x89f4622d;
const dbsKeyEven = 0x7190c70e;
const dbsKeyOdd = 0x499bf135;

export interface SiglusDbsColumn {
  readonly id: number;
  readonly type: 'V' | 'S' | string;
  /** Raw type dword; native consumers compare the full dword (0x56/0x53). */
  readonly typeCode: number;
}

/**
 * Decodes a Siglus .dbs binary database table (0x5b9860) and provides ID-keyed
 * linear-scan lookups (0x5b9e00 get_num, 0x5b9eb0 get_str) preserving first-match
 * semantics on duplicate row IDs.
 */
export class SiglusDbs {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly rowCount: number;
  readonly columnCount: number;
  readonly rowIds: readonly number[];
  readonly columns: readonly SiglusDbsColumn[];
  private readonly view: DataView;
  private readonly dataOffset: number;
  private readonly stringOffset: number;
  private readonly encodingType: number;

  constructor(raw: Uint8Array) {
    if (raw.byteLength < 8) throw new Error('Truncated Siglus DBS file');
    const rawView = byteDataView(raw);
    this.encodingType = rawView.getUint32(0, true);
    const outer = new Uint8Array(raw.subarray(4));
    const outerView = byteDataView(outer);
    for (let i = 0; i + 4 <= outer.length; i += 4) {
      outerView.setUint32(i, (outerView.getUint32(i, true) ^ dbsKeyOuter) >>> 0, true);
    }
    const unpacked = unpackSiglusLz(outer);
    if (unpacked.length < 28) throw new Error('Truncated Siglus DBS header');
    const view = byteDataView(unpacked);
    const totalDwords = Math.floor(unpacked.length / 4);
    for (let i = 0; i < totalDwords; i++) {
      const row = Math.floor(i / 16);
      const col = i % 16;
      const key = dbsMask[(row % 5) * 5 + (col % 5)]! >= 0x80 ? dbsKeyEven : dbsKeyOdd;
      view.setUint32(i * 4, (view.getUint32(i * 4, true) ^ key) >>> 0, true);
    }

    this.bytes = unpacked;
    this.view = view;
    // Counts are signed dwords natively (loader stores raw at [this+0xb0/+0xb4]
    // 0x5c9d88/0x5c9d91; every consumer signed-guards with jle/jl). Negative
    // counts load fine and simply make the corresponding scans empty.
    this.rowCount = view.getInt32(4, true);
    this.columnCount = view.getInt32(8, true);
    const rowHeaderOffset = view.getUint32(12, true);
    const colHeaderOffset = view.getUint32(16, true);
    this.dataOffset = view.getUint32(20, true);
    this.stringOffset = view.getUint32(24, true);

    // Reject counts that point their tables past the unpacked buffer before
    // allocating or scanning. Signed nonpositive counts intentionally skip
    // their dimension (native jle guards), leaving the other table usable.
    if (
      this.rowCount > 0 &&
      (rowHeaderOffset > unpacked.length ||
        this.rowCount > Math.floor((unpacked.length - rowHeaderOffset) / 4))
    )
      throw new Error('Truncated Siglus DBS row table');
    if (
      this.columnCount > 0 &&
      (colHeaderOffset > unpacked.length ||
        this.columnCount > Math.floor((unpacked.length - colHeaderOffset) / 8))
    )
      throw new Error('Truncated Siglus DBS column table');
    if (this.rowCount > 0 && this.columnCount > 0) {
      if (this.dataOffset > unpacked.length) throw new Error('Truncated Siglus DBS data table');
      const availableWords = Math.floor((unpacked.length - this.dataOffset) / 4);
      if (
        this.columnCount > availableWords ||
        this.rowCount > Math.floor(availableWords / this.columnCount)
      )
        throw new Error('Truncated Siglus DBS data table');
    }

    const rowIds: number[] = [];
    for (let r = 0; r < this.rowCount; r++) {
      rowIds.push(view.getInt32(rowHeaderOffset + r * 4, true));
    }
    this.rowIds = rowIds;

    const columns: SiglusDbsColumn[] = [];
    for (let c = 0; c < this.columnCount; c++) {
      const typeCode = view.getUint32(colHeaderOffset + c * 8 + 4, true);
      columns.push({
        id: view.getInt32(colHeaderOffset + c * 8, true),
        type: String.fromCharCode(typeCode),
        typeCode,
      });
    }
    this.columns = columns;
  }

  /** Native 0x5983a0 (database[n].check_item_no): returns true if any row matches rowId. */
  hasRow(rowId: number): boolean {
    // Row/column ids compare as int32 dwords in the native scans; coerce so a
    // host double (4294967297) matches slot 1 like the idiv-free dword compare.
    return this.rowIds.includes(rowId | 0);
  }

  /**
   * Native 1.1.141.3 0x55fb30 case 4 (database[n].check_column_no), handler
   * 0x55fd89 (jump table 0x55ff58[4]): first-match column scan; found type
   * 0x56 ('V') returns 1 (0x55fd7a), type 0x53 ('S') returns 2 (cmove at
   * 0x55fde2), and missing column, null table, signed column count <= 0, or
   * any other type dword returns 0. Result pushed via leaf 0x682ea0.
   */
  checkColumn(colId: number): number {
    const col = this.columns.find((c) => c.id === (colId | 0));
    if (!col) return 0;
    // Full-dword compares (0x55fdd3/0x55fddf): 0x00010053 is not 'S'.
    return col.typeCode === 0x56 ? 1 : col.typeCode === 0x53 ? 2 : 0;
  }

  /** Native 0x5b9e00: linear-scan first-match rowId & colId guarded by full type dword 0x56 (0x55fbf8). */
  getNum(rowId: number, colId: number): number {
    const rIdx = this.rowIds.indexOf(rowId | 0);
    const cIdx = this.columns.findIndex((c) => c.id === (colId | 0));
    if (rIdx < 0 || cIdx < 0 || this.columns[cIdx]!.typeCode !== 0x56) return 0;
    const offset = this.cellOffset(rIdx, cIdx);
    return offset === undefined ? 0 : this.view.getInt32(offset, true);
  }

  /** Native 0x5b9eb0: linear-scan first-match rowId & colId guarded by full type dword 0x53 (0x55fcb6). */
  getStr(rowId: number, colId: number): string {
    const rIdx = this.rowIds.indexOf(rowId | 0);
    const cIdx = this.columns.findIndex((c) => c.id === (colId | 0));
    if (rIdx < 0 || cIdx < 0 || this.columns[cIdx]!.typeCode !== 0x53) return '';
    return this.readStrCell(rIdx, cIdx);
  }

  /** Native 0x55fb30 case 5 (database[n].find_num): first rowId where int column colId === value, else -1. */
  findNum(colId: number, value: number): number {
    const cIdx = this.columns.findIndex((c) => c.id === (colId | 0));
    if (cIdx < 0 || this.columns[cIdx]!.typeCode !== 0x56) return -1;
    const target = value | 0;
    const rowLimit = this.rowLimit();
    for (let r = 0; r < rowLimit; r++) {
      const offset = this.cellOffset(r, cIdx);
      if (offset === undefined) break;
      if (this.view.getInt32(offset, true) === target) {
        return this.rowIds[r]!;
      }
    }
    return -1;
  }

  /**
   * Native 0x5ca130 (find_str, case-insensitive) / 0x5ca2d0 (find_str_real, case-sensitive):
   * first rowId where string column colId matches value, else -1. The
   * insensitive form folds target and cells through leaf 0x6bbaf0, which maps
   * only U+0041..U+005A to lowercase (unsigned `ja` skips outside that range
   * at 0x6bbb10/0x6bbb20, `add word …,0x20` at 0x6bbb2b) — NOT Unicode
   * lowercasing. find_str_real has no fold call.
   */
  findStr(colId: number, value: string, caseSensitive = false): number {
    const cIdx = this.columns.findIndex((c) => c.id === (colId | 0));
    // Full-dword type guard: find_str 0x5ca1b9 / find_str_real 0x5ca339.
    if (cIdx < 0 || this.columns[cIdx]!.typeCode !== 0x53) return -1;
    const target = caseSensitive ? value : foldDbsAsciiLower(value);
    const rowLimit = this.rowLimit();
    for (let r = 0; r < rowLimit; r++) {
      if (this.cellOffset(r, cIdx) === undefined) break;
      const cell = this.readStrCell(r, cIdx);
      if ((caseSensitive ? cell : foldDbsAsciiLower(cell)) === target) {
        return this.rowIds[r]!;
      }
    }
    return -1;
  }

  private rowLimit(): number {
    return this.rowCount > 0 ? Math.min(this.rowCount, this.rowIds.length) : 0;
  }

  private cellOffset(rIdx: number, cIdx: number): number | undefined {
    const index = rIdx * this.columnCount + cIdx;
    if (!Number.isSafeInteger(index) || index < 0) return undefined;
    const offset = this.dataOffset + index * 4;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + 4 > this.bytes.length)
      return undefined;
    return offset;
  }

  private readStrCell(rIdx: number, cIdx: number): string {
    const cell = this.cellOffset(rIdx, cIdx);
    if (cell === undefined) return '';
    const rel = this.view.getUint32(cell, true);
    const start = this.stringOffset + rel;
    if (start >= this.bytes.length) return '';
    // Native cell leaf 0x5c9e60: `cmp dword ptr [ecx+0xa0],0 / jne` UTF-16
    // path (0x5c9ed9) — the raw first dword (stored at [this+0xa0] by loader
    // 0x5c9cff) selects UTF-16LE for ANY nonzero value, not only 1; zero
    // falls to the CP932 byte scan + convert leaf 0x6bd300 (0x5c9f22).
    if (this.encodingType !== 0) {
      let end = start;
      while (end + 1 < this.bytes.length && this.view.getUint16(end, true) !== 0) end += 2;
      return new TextDecoder('utf-16le').decode(this.bytes.subarray(start, end));
    }
    let end = start;
    while (end < this.bytes.length && this.bytes[end] !== 0) end++;
    return new TextDecoder('shift_jis').decode(this.bytes.subarray(start, end));
  }
}
