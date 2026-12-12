/** Read-only replay of the native function identities referenced by a Siglus ledger. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {PeImage} from '../../dist/formats/pe/image.js';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Match SiglusWholeBinaryInventory.java. Ghidra function bodies can be discontiguous.
export function hashFunctionBody(image, fn) {
  const hash = createHash('sha256');
  let size = 0;
  for (const {start, end, byteLength} of fn.bodyRanges) {
    assert.equal(Number(end) - Number(start) + 1, byteLength);
    const offset = image.fileOffset(Number(start) - Number(image.imageBase), byteLength);
    hash.update(image.bytes.subarray(offset, offset + byteLength));
    size += byteLength;
  }
  assert.ok(size > 0 && size === fn.byteLength, 'Incomplete function body at ' + fn.va);
  return hash.digest('hex');
}

export function verifyNativeEvidence(entries, corpus, inventoryDir) {
  const references = entries.flatMap((record) => {
    assert.ok(record.nativeEvidence?.length, 'Missing references for ' + record.entryId);
    for (const ref of record.nativeEvidence) {
      const pin = record.verifiedSnapshot?.binaryHashes?.[ref.binaryId];
      const binary = corpus.binaries.find((b) => b.id === ref.binaryId);
      assert.ok(binary && pin === binary.analyzedSha256, 'Wrong binary pin for ' + record.entryId);
    }
    return record.nativeEvidence;
  });
  const groups = Map.groupBy(references, (ref) => ref.binaryId);
  assert.ok(groups.size, 'Missing native evidence');
  let functions = 0;
  for (const [id, refs] of groups) {
    const binary = corpus.binaries.find((b) => b.id === id);
    const file = fs.readFileSync(binary.exePath);
    assert.equal(sha256(file), binary.sha256, 'Unexpected container for ' + id);
    const bytes = binary.embeddedPeOffset ? file.subarray(Number(binary.embeddedPeOffset)) : file;
    assert.equal(sha256(bytes), binary.analyzedSha256, 'Unexpected executable for ' + id);
    const image = PeImage.parse(bytes);
    const checkpoint = JSON.parse(
      fs.readFileSync(
        path.join(inventoryDir, 'checkpoints', id + '.export.checkpoint.json'),
        'utf8',
      ),
    );
    assert.equal(checkpoint.binaryId, id);
    assert.equal(checkpoint.analyzedSha256, binary.analyzedSha256);
    const data = fs.readFileSync(path.join(inventoryDir, 'exports', id + '.inventory.json'));
    assert.equal(sha256(data), checkpoint.outputSha256, 'Inventory checksum mismatch for ' + id);
    const inventory = JSON.parse(data);
    assert.equal(inventory.binary.id, id);
    assert.equal(inventory.binary.analyzedSha256, binary.analyzedSha256);
    assert.equal(inventory.binary.fileVersion, binary.fileVersion);
    assert.equal(BigInt(inventory.binary.imageBase), image.imageBase);
    const byVA = new Map(inventory.functions.map((fn) => [fn.va, fn]));
    const checked = new Set();
    for (const ref of refs) {
      const context = id + ' at ' + ref.va;
      const fn = byVA.get(ref.va);
      assert.ok(fn, 'Missing function in ' + context);
      assert.equal(ref.fileVersion, binary.fileVersion, context);
      assert.equal(ref.rva, fn.rva, context);
      assert.equal(Number(ref.va) - Number(image.imageBase), Number(ref.rva), context);
      assert.equal(ref.normalizedInsnSha256, fn.normalizedInsnSha256, context);
      assert.equal(ref.rawBytesSha256, fn.rawBytesSha256, context);
      if (checked.has(ref.va)) continue;
      assert.equal(hashFunctionBody(image, fn), ref.rawBytesSha256, context);
      checked.add(ref.va);
    }
    functions += checked.size;
  }
  return {binaries: groups.size, functions, references: references.length};
}
