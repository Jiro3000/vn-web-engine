import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  SIGLUS_HIT_ALPHA_THRESHOLD,
  SIGLUS_HIT_TEST_VA,
  selbtnPresentation,
  siglusAlphaTestPasses,
  siglusButtonDrawState,
  siglusButtonHitContains,
  siglusHitButtonInfoForObject,
  siglusHitTestDrawObjects,
  siglusHitTestQuad,
  siglusHitTestQuads,
  siglusHitTestScene,
  siglusPixelsAlphaAt,
  siglusPointToQuadUv,
  siglusQuadCorners,
} from '../dist/engines/siglus/webgl/hit-test.js';
import {evaluateSiglusSceneFrame} from '../dist/engines/siglus/webgl/frame-clock.js';
import {
  SiglusDisplay,
  siglusButtonHitPath,
  siglusDisplayWebglHitAt,
  siglusDisplayWebglHitElementAt,
} from '../dist/engines/siglus/display.js';
import * as displayWebglHitLeaf from '../dist/engines/siglus/display-webgl-hit.js';
import {
  stickySiglusGroupHitNo,
  stickySiglusGroupPushedNo,
} from '../dist/engines/siglus/button-groups.js';

/**
 * WebGL2 exact hit-testing (Phase 5 slice 10): inverse quad mapping
 * (rotated/scaled/trapezoid), destination/source clips, the DOM
 * content-bounds + alpha rule, clickDisable/disabled/objbtngroup
 * filtering, weather pass-through, and DOM-event parity through the
 * real SiglusDisplay wiring (hover, synthesized push/decide, focus
 * preservation). All picks use frozen timestamps and synthetic pixel
 * buffers behind a fake DOM; no game assets are rendered and no
 * wall-clock duration is asserted.
 */

// --- PE pins ---------------------------------------------------------------

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const exeOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

test('PE pin: button hit/alpha/group leaves match anemoi 1.1.141.3', {skip: exeOptional}, () => {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  const at = (va, n) => {
    const off = image.fileOffset(va - Number(image.imageBase), n);
    return [...bytes.subarray(off, off + n)];
  };
  // 0x689020 leaf: cmp edx,-1 (0x68902c), cmp [ecx+0xc],1 (0x689038),
  // cmp [ecx+0xc],edx / cmove (0x689050/0x689053).
  assert.deepEqual(at(0x68902c, 3), [0x83, 0xfa, 0xff]);
  assert.deepEqual(at(0x689038, 4), [0x83, 0x79, 0x0c, 0x01]);
  assert.deepEqual(at(0x689050, 3), [0x39, 0x51, 0x0c]);
  assert.deepEqual(at(0x689053, 3), [0x0f, 0x44, 0xc2]);
  // Draw reader 0x6027f7: cmp eax,3 / cmp eax,4, fallthrough call 0x689020 at 0x602874.
  assert.deepEqual(at(0x6027fd, 3), [0x83, 0xf8, 0x03]);
  assert.deepEqual(at(0x602804, 3), [0x83, 0xf8, 0x04]);
  const callAt = 0x602875;
  const rel = bytes.readInt32LE(image.fileOffset(callAt - Number(image.imageBase), 4));
  assert.equal(0x602879 + rel, 0x689020);
  // objbtngroup sticky stores: hit_no +0x1cc at 0x602976, pushed_no +0x1d0 at 0x602a00.
  assert.deepEqual(at(0x602976, 6), [0x89, 0x86, 0xcc, 0x01, 0x00, 0x00]);
  assert.deepEqual(at(0x602a00, 6), [0x89, 0x86, 0xd0, 0x01, 0x00, 0x00]);
  // alpha_test copy: cmp dword [esi+0x368],0 at 0x5fe427; setter store at 0x55c4d1.
  assert.deepEqual(at(0x5fe427, 7), [0x83, 0xbe, 0x68, 0x03, 0x00, 0x00, 0x00]);
  assert.deepEqual(at(0x55c4d1, 6), [0x89, 0x86, 0x68, 0x03, 0x00, 0x00]);
  // click_disable read at +0x1b8 (0x5594f9).
  assert.deepEqual(at(0x5594f9, 6), [0x8b, 0x8e, 0xb8, 0x01, 0x00, 0x00]);
  // Composed transparency == 0 skip in C_elm_object::disp_proc (0x5fc8d5: cmp [esi+0x1358], 0).
  assert.deepEqual(at(0x5fc8d5, 7), [0x83, 0xbe, 0x58, 0x13, 0x00, 0x00, 0x00]);
  // Module VA table agrees with the verified leaves.
  assert.equal(SIGLUS_HIT_TEST_VA.buttonHitState, 0x689020);
  assert.equal(SIGLUS_HIT_TEST_VA.alphaTestCopy, 0x5fe427);
  assert.equal(SIGLUS_HIT_TEST_VA.groupHitNoStore, 0x602976);
  assert.equal(SIGLUS_HIT_TEST_VA.groupPushedNoStore, 0x602a00);
  assert.equal(SIGLUS_HIT_TEST_VA.transparencyZeroSkip, 0x5fc8d5);
});

// --- Pure geometry -----------------------------------------------------------

const DISABLED_CLIP = {enabled: false, left: 0, top: 0, right: 0, bottom: 0};

function makeQuad(overrides = {}) {
  const color = {
    mono: 0,
    reverse: 0,
    bright: 0,
    dark: 0,
    colorR: 0,
    colorG: 0,
    colorB: 0,
    colorRate: 0,
    addR: 0,
    addG: 0,
    addB: 0,
  };
  return {
    name: 'btn',
    visible: true,
    pattern: 0,
    x: 0,
    y: 0,
    z: 0,
    offsetX: 0,
    offsetY: 0,
    horizontalOffset: 0,
    movementOffset: 0,
    scale: [1000, 1000],
    scaleZ: 1000,
    rotateX: 0,
    rotateY: 0,
    rotateZ: 0,
    center: [0, 0],
    centerZ: 0,
    centerRep: [0, 0],
    centerRepZ: 0,
    transparency: 255,
    alphaByte: 255,
    alpha: 1,
    color,
    clip: DISABLED_CLIP,
    sourceClip: DISABLED_CLIP,
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
    width: 100,
    height: 50,
    corners: [
      [0, 0],
      [100, 0],
      [100, 50],
      [0, 50],
    ],
    events: {},
    children: [],
    ...overrides,
  };
}

const info = (over = {}) => ({id: 3, group: 0, ...over});

test('axis-aligned quad: interior, edges inclusive, exterior misses', () => {
  const quad = makeQuad();
  assert.equal(siglusHitTestQuad(50, 25, quad, info())?.pixelX, 50);
  assert.equal(siglusHitTestQuad(0, 0, quad, info())?.pixelX, 0);
  // Right/bottom edges map to the last pixel (inclusive quad boundary).
  const br = siglusHitTestQuad(100, 50, quad, info());
  assert.deepEqual([br?.pixelX, br?.pixelY], [99, 49]);
  assert.equal(siglusHitTestQuad(-0.5, 25, quad, info()), null);
  assert.equal(siglusHitTestQuad(100.5, 25, quad, info()), null);
  assert.equal(siglusHitTestQuad(50, 50.5, quad, info()), null);
  assert.throws(() => siglusHitTestQuad(Number.NaN, 0, quad, info()), TypeError);
});

test('rotated quad: bbox corners outside the diamond miss, centre hits', () => {
  // 100x50 quad rotated 45 degrees about its centre (50, 25) via corners.
  const c = Math.SQRT1_2;
  const rot = ([px, py]) => {
    const dx = px - 50;
    const dy = py - 25;
    return [50 + dx * c - dy * c, 25 + dx * c + dy * c];
  };
  const quad = makeQuad({
    corners: [
      [0, 0],
      [100, 0],
      [100, 50],
      [0, 50],
    ].map(rot),
  });
  assert.ok(siglusHitTestQuad(50, 25, quad, info()), 'centre hits');
  assert.equal(siglusHitTestQuad(50 - 60 * c + 20 * c, 25 - 60 * c - 20 * c, quad, info()), null);
  // Point near the rotated TL corner (local ~(2,2)) hits with matching uv.
  const nearTl = rot([2, 2]);
  const hit = siglusHitTestQuad(nearTl[0], nearTl[1], quad, info());
  assert.ok(hit);
  assert.ok(Math.abs(hit.u - 0.02) < 1e-6 && Math.abs(hit.v - 0.04) < 1e-6, JSON.stringify(hit));
});

test('trapezoid (non-parallelogram) quad solves the bilinear inverse', () => {
  const corners = [
    [0, 0],
    [100, 0],
    [80, 50],
    [20, 50],
  ];
  const centre = siglusPointToQuadUv(corners, 50, 25);
  assert.ok(
    Math.abs(centre.u - 0.5) < 1e-6 && Math.abs(centre.v - 0.5) < 1e-6,
    JSON.stringify(centre),
  );
  // Left edge at v=0.5 is x=10: x=5 misses, x=15 hits.
  assert.equal(siglusPointToQuadUv(corners, 5, 25).u < 0, true);
  const quad = makeQuad({corners});
  assert.equal(siglusHitTestQuad(5, 25, quad, info()), null);
  assert.ok(siglusHitTestQuad(15, 25, quad, info()));
  // Degenerate zero-area quad never hits.
  const flat = makeQuad({
    corners: [
      [0, 0],
      [10, 0],
      [20, 0],
      [30, 0],
    ],
  });
  assert.equal(siglusPointToQuadUv(flat.corners, 5, 0), null);
  assert.equal(siglusHitTestQuad(5, 0, flat, info()), null);
});

test('missing baked corners fall back to the flat local matrix (scale/rotate)', () => {
  const quad = makeQuad({corners: undefined, x: 10, y: 20, scale: [2000, 1000], rotateZ: 0});
  const corners = siglusQuadCorners(quad);
  assert.deepEqual(corners[0], [10, 20]);
  assert.deepEqual(corners[2], [210, 70]);
  assert.ok(siglusHitTestQuad(200, 60, quad, info()));
  assert.equal(siglusHitTestQuad(220, 60, quad, info()), null);
  assert.equal(
    siglusQuadCorners(makeQuad({width: undefined, height: undefined, corners: undefined})),
    undefined,
  );
});

// --- Alpha + content bounds (DOM clip-path parity) ---------------------------

function makePixels(width, height, alphaAt) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      pixels[at] = 200;
      pixels[at + 1] = 100;
      pixels[at + 2] = 50;
      pixels[at + 3] = alphaAt(x, y);
    }
  }
  return pixels;
}

test('alpha threshold: byte 0 misses, byte 1 hits (alphaTest on); rect hits when off', () => {
  assert.equal(SIGLUS_HIT_ALPHA_THRESHOLD, 1);
  assert.equal(siglusAlphaTestPasses(0, 1), false);
  assert.equal(siglusAlphaTestPasses(1, 1), true);
  assert.equal(siglusAlphaTestPasses(255, true), true);
  assert.equal(siglusAlphaTestPasses(0, 0), true, 'alpha test disabled: alpha ignored');
  const pixels = makePixels(4, 4, (x, y) =>
    x === 1 && y === 1 ? 1 : x === 2 && y === 2 ? 0 : 255,
  );
  assert.equal(siglusPixelsAlphaAt(pixels, 4, 4, 2, 2), 0);
  assert.equal(siglusPixelsAlphaAt(pixels, 4, 4, 9, 9), 0, 'outside yields 0');
  const quad = makeQuad({
    width: 4,
    height: 4,
    corners: [
      [0, 0],
      [4, 0],
      [4, 4],
      [0, 4],
    ],
  });
  const on = info({alphaTest: 1, pixels, width: 4, height: 4});
  assert.equal(siglusHitTestQuad(2.5, 2.5, quad, on), null, 'transparent hole misses');
  assert.equal(siglusHitTestQuad(1.5, 1.5, quad, on)?.alpha, 1, 'byte-1 pixel hits');
  assert.ok(siglusHitTestQuad(0.5, 0.5, quad, on));
  const off = info({alphaTest: 0, pixels, width: 4, height: 4});
  assert.ok(siglusHitTestQuad(2.5, 2.5, quad, off), 'rect mode hits the hole pixel');
});

test('siglusButtonHitContains matches the DOM clip-path for every pixel', () => {
  const width = 6;
  const height = 5;
  const pixels = makePixels(width, height, (x, y) => ((x * 7 + y * 3) % 5 === 0 ? 0 : 200));
  const contentBounds = [1, 1, 5, 4];
  const frame = {width, height, pixels, contentBounds};
  const canvas = {
    getContext: () => ({getImageData: () => ({data: pixels})}),
  };
  const insidePath = (path, x, y) => {
    if (path.startsWith('inset(')) {
      const nums = path.match(/-?\d+/g).map(Number); // top right bottom left
      return x >= nums[3] && x < width - nums[1] && y >= nums[0] && y < height - nums[2];
    }
    const runs = [...path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)].map((m) => [
      Number(m[1]),
      Number(m[2]),
      Number(m[3]),
    ]);
    return runs.some(([sx, sy, len]) => y === sy && x >= sx && x < sx + len);
  };
  for (const alphaTest of [1, 0]) {
    const state = {};
    const path = siglusButtonHitPath(state, frame, canvas, {alphaTest});
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const expected = insidePath(path, x, y);
        const actual = siglusButtonHitContains({
          width,
          height,
          contentBounds,
          alphaTest,
          pixels,
          x,
          y,
        });
        assert.equal(actual, expected, `alphaTest=${alphaTest} pixel(${x},${y}) path=${path}`);
        // The quad picker (identity corners) agrees at the pixel centre.
        const quad = makeQuad({
          width,
          height,
          corners: [
            [0, 0],
            [width, 0],
            [width, height],
            [0, height],
          ],
        });
        const hit = siglusHitTestQuad(x + 0.5, y + 0.5, quad, {
          ...info(),
          alphaTest,
          pixels,
          width,
          height,
          contentBounds,
        });
        assert.equal(Boolean(hit), expected, `picker alphaTest=${alphaTest} pixel(${x},${y})`);
      }
    }
  }
  // Empty content bounds never hit.
  assert.equal(
    siglusButtonHitContains({width, height, contentBounds: [2, 2, 2, 4], alphaTest: 0, x: 2, y: 2}),
    false,
  );
});

// --- Candidate filtering -----------------------------------------------------

test('clickDisable/disabled/select: native draw-state bypass still picks like DOM', () => {
  const quad = makeQuad();
  assert.equal(siglusHitTestQuad(50, 25, quad, info({clickDisable: true})), null);
  assert.equal(siglusHitTestQuad(50, 25, quad, info({disabled: true})), null);
  assert.equal(siglusHitTestQuad(50, 25, quad, info({buttonState: 'disable'})), null);
  assert.ok(
    siglusHitTestQuad(50, 25, quad, info({buttonState: 'select'})),
    'select stays hittable',
  );
  assert.ok(siglusHitTestQuad(50, 25, quad, info({buttonState: 'normal'})));
  // Draw-state read order (0x6027f7): disable 4, select 3, decided/pushed 2, sticky hit 1, live.
  assert.equal(siglusButtonDrawState({disabled: true, live: 1}), 4);
  assert.equal(siglusButtonDrawState({buttonState: 'disable', live: 2}), 4);
  assert.equal(siglusButtonDrawState({buttonState: 'select', live: 1}), 3);
  assert.equal(siglusButtonDrawState({decided: true, live: 0}), 2);
  assert.equal(siglusButtonDrawState({stickyPushed: true, live: 0}), 2);
  assert.equal(siglusButtonDrawState({stickyHit: true, live: 0}), 1);
  assert.equal(siglusButtonDrawState({live: 2}), 2);
  assert.equal(siglusButtonDrawState({live: 1}), 1);
  assert.equal(siglusButtonDrawState({live: 0}), 0);
});

test('objbtngroup activity and composed transparency == 0 gate picking (native 0x5fc8d5)', () => {
  const quad = makeQuad();
  assert.ok(siglusHitTestQuad(50, 25, quad, info({activeGroups: new Set([0])})));
  assert.equal(siglusHitTestQuad(50, 25, quad, info({activeGroups: new Set([9])})), null);
  assert.equal(siglusHitTestQuad(50, 25, quad, info({activeGroups: new Set()})), null);
  assert.ok(siglusHitTestQuad(50, 25, quad, info()), 'no group set recorded: all groups live');
  const ghost = makeQuad({transparency: 0, alphaByte: 0, alpha: 0});
  assert.equal(
    siglusHitTestQuad(50, 25, ghost, info()),
    null,
    'native 0x5fc8d5 skips button hit registration when composed transparency is 0',
  );
  const faint = makeQuad({transparency: 1, alphaByte: 1, alpha: 1 / 255});
  assert.ok(siglusHitTestQuad(50, 25, faint, info()), 'non-zero composed transparency still hits');
});

test('destination clip excludes own and inherited (ancestor) points', () => {
  const clipped = makeQuad({
    clip: {enabled: true, left: 10, top: 10, right: 60, bottom: 40},
  });
  assert.ok(siglusHitTestQuad(50, 25, clipped, info()));
  assert.equal(siglusHitTestQuad(70, 25, clipped, info()), null, 'right of clip');
  assert.equal(siglusHitTestQuad(60, 25, clipped, info()), null, 'right edge excluded');
  assert.equal(siglusHitTestQuad(50, 45, clipped, info()), null, 'below clip');
  const child = makeQuad({children: []});
  const parent = makeQuad({
    clip: {enabled: true, left: 0, top: 0, right: 30, bottom: 50},
    children: [child],
  });
  const resolve = (q) => (q === child ? info({id: 8}) : null);
  assert.equal(siglusHitTestQuads(50, 25, [parent], resolve), null, 'ancestor clip prunes child');
  assert.equal(siglusHitTestQuads(15, 25, [parent], resolve)?.button.id, 8);
});

test('source clip picks through the drawn UV mapping', () => {
  const pixels = makePixels(4, 1, (x) => [0, 255, 255, 0][x]);
  const quad = makeQuad({
    width: 4,
    height: 1,
    corners: [
      [0, 0],
      [4, 0],
      [4, 1],
      [0, 1],
    ],
    uvs: [
      [0.25, 0],
      [0.75, 0],
      [0.75, 1],
      [0.25, 1],
    ],
    sourceClip: {enabled: true, left: 1, top: 0, right: 3, bottom: 1},
  });
  const hit = siglusHitTestQuad(0.5, 0.5, quad, info({alphaTest: 1, pixels, width: 4, height: 1}));
  assert.equal(hit?.pixelX, 1, 'left edge samples the clipped-in texel');
  assert.equal(hit?.alpha, 255);
  // Without baked uvs the source-clip rule derives the same window.
  const derived = makeQuad({...quad, uvs: undefined});
  assert.equal(
    siglusHitTestQuad(0.5, 0.5, derived, info({alphaTest: 1, pixels, width: 4, height: 1}))?.pixelX,
    1,
  );
});

test('weather pass-through, GAN skip, rect buttons, invisible pruning', () => {
  const button = makeQuad({name: 'below'});
  const weather = makeQuad({
    name: 'snow',
    weather: {
      mode: 1,
      elapsed: 0,
      particles: [{x: 50, y: 25, scaleX: 1, scaleY: 1, opacity: 1, cut: 0}],
    },
  });
  const resolve = (q) => info({id: q === weather ? 99 : 1});
  const scene = {now: 0, quads: [button, weather], stageEffects: [], quake: button.quake};
  assert.equal(siglusHitTestScene(50, 25, scene, resolve)?.button.id, 1, 'weather never occludes');
  // Explicit passThrough info also skips without occluding.
  const decoy = makeQuad({name: 'decoy'});
  assert.equal(
    siglusHitTestQuads(50, 25, [button, decoy], (q) =>
      q === decoy ? info({id: 99, passThrough: true}) : info({id: 1}),
    )?.button.id,
    1,
  );
  // GAN quads carry no DOM button: skipped even with button info.
  const ganQuad = makeQuad({
    gan: {
      file: 'a.gan',
      loop: true,
      elapsed: 0,
      phase: 0,
      duration: 0,
      frameIndex: 0,
      pattern: 0,
      alpha: 255,
      x: 0,
      y: 0,
    },
  });
  assert.equal(siglusHitTestQuad(50, 25, ganQuad, info()), null);
  // Rect quad: hits by rect, alpha byte gates when alphaTest is on.
  const rect = makeQuad({
    corners: undefined,
    width: undefined,
    height: undefined,
    rect: {left: 10, top: 10, right: 60, bottom: 40, r: 255, g: 0, b: 0, a: 0},
  });
  assert.ok(siglusHitTestQuad(30, 20, rect, info()));
  assert.equal(siglusHitTestQuad(30, 20, rect, info({alphaTest: 1})), null);
  assert.equal(siglusHitTestQuad(70, 20, rect, info()), null);
  // Invisible parent prunes its button child; invisible quad misses.
  const child = makeQuad({name: 'child'});
  const hiddenParent = makeQuad({visible: false, children: [child]});
  assert.equal(
    siglusHitTestQuads(50, 25, [hiddenParent], () => info()),
    null,
  );
  assert.equal(siglusHitTestQuad(50, 25, makeQuad({visible: false}), info()), null);
});

test('topmost button wins; non-button overlays never occlude', () => {
  const bottom = makeQuad({name: 'bottom'});
  const top = makeQuad({name: 'top'});
  const plain = makeQuad({name: 'plain'});
  const kid = makeQuad({name: 'kid'});
  const parent = makeQuad({name: 'parent', children: [kid]});
  const resolve = (q) => {
    if (q === plain) return null;
    return info({id: {bottom: 1, top: 2, parent: 3, kid: 4}[q.name]});
  };
  assert.equal(siglusHitTestQuads(50, 25, [bottom, plain, top], resolve)?.button.id, 2);
  assert.equal(
    siglusHitTestQuads(50, 25, [parent], resolve)?.button.id,
    4,
    'child drawn after parent',
  );
  assert.equal(siglusHitTestQuads(50, 25, [bottom, plain], resolve)?.button.id, 1);
});

// --- DrawObject evaluation (animations / pattern cycle) ----------------------

function makeGraphic(width = 100, height = 50, pixels) {
  return {
    image: {width, height},
    width,
    height,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    ...(pixels ? {pixels} : {}),
  };
}

function makeObject(overrides = {}) {
  return {
    name: 'btn',
    type: 0,
    frames: [makeGraphic()],
    x: 0,
    y: 0,
    visible: true,
    pattern: 0,
    layer: 0,
    order: 0,
    button: {id: 3, group: 0},
    ...overrides,
  };
}

test('DrawObject pick follows position animation and rotation at a frozen now', () => {
  const animated = makeObject({
    x: 100,
    positionEvents: {
      x: {from: 0, started: 1000, time: {duration: 1000, delay: 0, easing: 'linear'}},
    },
  });
  const resolve = (object, quad) => siglusHitButtonInfoForObject(object, quad);
  // At now=1500 the quad sits at x=50..150, not at its base x=100..200.
  assert.ok(siglusHitTestDrawObjects(75, 25, [animated], 1500, resolve));
  assert.equal(siglusHitTestDrawObjects(175, 25, [animated], 1500, resolve), null);
  assert.ok(siglusHitTestDrawObjects(175, 25, [animated], 2200, resolve), 'settled at target');
  const rotated = makeObject({x: 100, y: 0, rotateZ: 450});
  // Rotated about pivot (100,0)+(0,0): local (100,25) centre maps near (100+~, ...)
  const quad = evaluateSiglusSceneFrame(new Map([[0, rotated]]), 1000, {}).quads[0];
  const centre = siglusPointToQuadUv(quad.corners, quad.corners[1][0], quad.corners[1][1]);
  assert.ok(centre && Math.abs(centre.u - 1) < 1e-6);
  const hit = siglusHitTestDrawObjects(
    (quad.corners[0][0] + quad.corners[2][0]) / 2,
    (quad.corners[0][1] + quad.corners[2][1]) / 2,
    [rotated],
    1000,
    resolve,
  );
  assert.ok(hit, 'rotated centre hits');
});

test('children of transformed parents pick at folded corners (explicit skip restores)', () => {
  const child = makeObject({name: 'kid', button: {id: 9, group: 0}});
  const parent = makeObject({
    name: 'parent',
    button: undefined,
    scale: [2000, 1000],
    children: new Map([[5, child]]),
  });
  const resolve = (o, q) => siglusHitButtonInfoForObject(o, q);
  assert.equal(
    siglusHitTestDrawObjects(50, 25, [parent], 1000, resolve)?.button.id,
    9,
    'presenter draws the folded child, so it picks by default',
  );
  assert.equal(
    siglusHitTestDrawObjects(150, 25, [parent], 1000, resolve)?.button.id,
    9,
    'point past the untransformed width hits inside the scaled child',
  );
  assert.equal(
    siglusHitTestDrawObjects(50, 25, [parent], 1000, resolve, {skipTransformedChildren: true}),
    null,
    'explicit skipTransformedChildren restores the legacy skip',
  );
});

test('pattern-cycle pick uses the evaluated cut alpha', () => {
  const clear = makePixels(100, 50, () => 0);
  const solid = makePixels(100, 50, () => 255);
  const object = makeObject({
    alphaTest: 1,
    frames: [makeGraphic(100, 50, clear), makeGraphic(100, 50, solid)],
    patternCycle: {count: 2, duration: 1000, started: 0},
  });
  const resolve = (o, q) => siglusHitButtonInfoForObject(o, q);
  assert.equal(siglusHitTestDrawObjects(50, 25, [object], 100, resolve), null, 'cut 0 transparent');
  assert.ok(siglusHitTestDrawObjects(50, 25, [object], 750, resolve), 'cut 1 solid');
});

// --- DOM-event parity through the real display -------------------------------

class FakeStyle {
  setProperty(key, value) {
    this[key] = value;
  }
  removeProperty(key) {
    delete this[key];
  }
}

class FakeEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.style = new FakeStyle();
    this.dataset = {};
    const classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      toggle: (name, force) => {
        const on = force === undefined ? !classes.has(name) : Boolean(force);
        if (on) classes.add(name);
        else classes.delete(name);
        return on;
      },
      contains: (name) => classes.has(name),
    };
    this.children = [];
    this.parent = null;
    this.attributes = new Map();
    this.listeners = [];
    this.ownerDocument = null;
    this.isConnected = false;
    this.hidden = false;
    this.inert = false;
    this.disabled = false;
    this.tabIndex = -1;
    this.textContent = '';
    this.width = 0;
    this.height = 0;
    this.capturedPointers = new Set();
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node.isFragment) {
        for (const child of [...node.children]) {
          child.parent = this;
          child.isConnected = this.isConnected;
          this.children.push(child);
        }
        node.children = [];
        continue;
      }
      node.parent = this;
      const propagate = (el) => {
        el.isConnected = this.isConnected;
        el.children.forEach(propagate);
      };
      propagate(node);
      this.children.push(node);
    }
  }
  appendChild(node) {
    this.append(node);
    return node;
  }
  insertBefore(node, ref) {
    node.parent = this;
    node.isConnected = this.isConnected;
    const index = ref ? this.children.indexOf(ref) : -1;
    if (index < 0) this.children.push(node);
    else this.children.splice(index, 0, node);
    return node;
  }
  after(...nodes) {
    if (!this.parent) return;
    for (const node of nodes) {
      node.parent = this.parent;
      node.isConnected = this.parent.isConnected;
      const index = this.parent.children.indexOf(this);
      this.parent.children.splice(index + 1, 0, node);
    }
  }
  remove() {
    if (this.parent) {
      const index = this.parent.children.indexOf(this);
      if (index >= 0) this.parent.children.splice(index, 1);
      this.parent = null;
    }
    const detach = (el) => {
      el.isConnected = false;
      el.children.forEach(detach);
    };
    detach(this);
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove();
    this.append(...nodes);
  }
  contains(node) {
    for (let at = node; at; at = at.parent) if (at === this) return true;
    return false;
  }
  matchesSimple(part) {
    part = part.trim();
    if (!part) return false;
    const bracket = part.indexOf('[');
    if (bracket > 0) {
      return (
        this.tagName === part.slice(0, bracket).toUpperCase() &&
        this.matchesSimple(part.slice(bracket))
      );
    }
    const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
    if (attr) {
      const name = attr[1];
      if (name === 'inert') return this.inert === true;
      if (name === 'contenteditable') return this.attributes.has('contenteditable');
      const key = name.replace(/^data-/, '').replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      return (
        key in this.dataset && (attr[2] === undefined || String(this.dataset[key]) === attr[2])
      );
    }
    return this.tagName === part.toUpperCase();
  }
  closest(selector) {
    const parts = selector.split(',');
    for (let at = this; at; at = at.parent) {
      if (parts.some((part) => at.matchesSimple(part))) return at;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (el) => {
      for (const child of el.children) {
        if (child.matchesSimple(selector.trim())) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  get childElementCount() {
    return this.children.length;
  }
  addEventListener(type, fn, options) {
    if (options?.signal?.aborted) return;
    this.listeners.push({type, fn, capture: Boolean(options?.capture)});
    if (options?.signal) {
      try {
        options.signal.addEventListener(
          'abort',
          () => this.removeEventListener(type, fn, options),
          {once: true},
        );
      } catch {}
    }
  }
  removeEventListener(type, fn, options) {
    const capture = Boolean(options?.capture);
    this.listeners = this.listeners.filter(
      (entry) => !(entry.type === type && entry.fn === fn && entry.capture === capture),
    );
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    const path = [];
    for (let at = event.target; at; at = at.parent) path.push(at);
    const run = (node, phase) => {
      event.currentTarget = node;
      for (const entry of [...(node.listeners ?? [])]) {
        if (entry.type !== event.type) continue;
        if (phase === 'capture' && !entry.capture) continue;
        if (phase === 'bubble' && entry.capture) continue;
        entry.fn(event);
        if (event._stopImmediate) return true;
      }
      return event._stop;
    };
    let stopped = false;
    for (let depth = path.length - 1; depth >= 1 && !stopped; depth--)
      stopped = run(path[depth], 'capture');
    if (!stopped) {
      event.currentTarget = event.target;
      for (const entry of [...(event.target.listeners ?? [])]) {
        if (entry.type !== event.type) continue;
        entry.fn(event);
        if (event._stopImmediate) {
          stopped = true;
          break;
        }
      }
    }
    for (let depth = 1; depth < path.length && !stopped; depth++)
      stopped = run(path[depth], 'bubble');
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  toggleAttribute(key, force) {
    const present = this.attributes.has(key);
    const next = force === undefined ? !present : Boolean(force);
    if (next) this.attributes.set(key, '');
    else this.attributes.delete(key);
    return next;
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  setPointerCapture(id) {
    this.capturedPointers.add(id);
  }
  releasePointerCapture(id) {
    this.capturedPointers.delete(id);
  }
  getBoundingClientRect() {
    return {left: 0, top: 0, width: 1280, height: 720, right: 1280, bottom: 720, x: 0, y: 0};
  }
  getAnimations() {
    return [];
  }
  animate() {
    return {
      playState: 'running',
      currentTime: 0,
      finished: Promise.resolve(),
      cancel() {
        this.playState = 'idle';
      },
      finish() {
        this.playState = 'finished';
      },
      pause() {},
      play() {},
    };
  }
  scrollIntoView() {}
  scrollBy() {}
  getContext() {
    this._context ??= {
      canvas: this,
      drawImage() {},
      clearRect() {},
      fillRect() {},
      save() {},
      restore() {},
      beginPath() {},
      clip() {},
      rect() {},
      setTransform() {},
      translate() {},
      rotate() {},
      scale() {},
      measureText: () => ({width: 0}),
      createImageData: (width, height) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
      }),
      getImageData: (_x, _y, width, height) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
      }),
      putImageData() {},
      fillText() {},
    };
    return this._context;
  }
  toDataURL() {
    return 'data:,';
  }
}

function plainEvent(target, fields) {
  return {
    target,
    currentTarget: null,
    defaultPrevented: false,
    _stop: false,
    _stopImmediate: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this._stop = true;
    },
    stopImmediatePropagation() {
      this._stop = true;
      this._stopImmediate = true;
    },
    ...fields,
  };
}

function dispatch(target, fields) {
  const event = plainEvent(target, fields);
  target.dispatchEvent(event);
  return event;
}

function eventTarget(name) {
  const self = {
    name,
    listeners: [],
    addEventListener(type, fn, options) {
      if (options?.signal?.aborted) return;
      this.listeners.push({type, fn, capture: Boolean(options?.capture)});
      if (options?.signal) {
        try {
          options.signal.addEventListener(
            'abort',
            () => this.removeEventListener(type, fn, options),
            {once: true},
          );
        } catch {}
      }
    },
    removeEventListener(type, fn, options) {
      const capture = Boolean(options?.capture);
      this.listeners = this.listeners.filter(
        (entry) => !(entry.type === type && entry.fn === fn && entry.capture === capture),
      );
    },
    fire(type, fields = {}) {
      const event = plainEvent(this, {type, ...fields});
      for (const entry of [...this.listeners]) if (entry.type === type) entry.fn(event);
      return event;
    },
  };
  return self;
}

function installDom(t) {
  const win = eventTarget('window');
  Object.assign(win, {
    innerWidth: 1280,
    innerHeight: 720,
    screen: {width: 1920, height: 1080},
    devicePixelRatio: 1,
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
    getComputedStyle: (el) => ({
      opacity: '1',
      mixBlendMode: 'normal',
      clipPath: 'none',
      filter: 'none',
      ...el.style,
    }),
  });
  const doc = eventTarget('document');
  const documentElement = new FakeEl('html');
  documentElement.isConnected = true;
  const body = new FakeEl('body');
  body.isConnected = true;
  const selection = {
    isCollapsed: true,
    anchorNode: null,
    removed: 0,
    removeAllRanges() {
      this.isCollapsed = true;
      this.removed++;
    },
  };
  Object.assign(doc, {
    defaultView: win,
    documentElement,
    body,
    head: new FakeEl('head'),
    activeElement: body,
    hidden: false,
    _hasFocus: true,
    _selection: selection,
    hasFocus() {
      return this._hasFocus;
    },
    getSelection: () => selection,
    elementFromPoint: () => null,
    createElement: (tag) => {
      const el = new FakeEl(tag);
      el.ownerDocument = doc;
      return el;
    },
    createElementNS: (_namespace, tag) => {
      const el = new FakeEl(tag);
      el.ownerDocument = doc;
      return el;
    },
    createDocumentFragment: () => {
      const fragment = new FakeEl('#document-fragment');
      fragment.isFragment = true;
      fragment.ownerDocument = doc;
      return fragment;
    },
    getElementById: () => null,
  });
  win.document = doc;
  doc.documentElement.ownerDocument = doc;
  body.ownerDocument = doc;
  documentElement.append(body);
  const previous = new Map();
  for (const [name, value] of [
    ['document', doc],
    ['window', win],
    ['requestAnimationFrame', () => 1],
    ['cancelAnimationFrame', () => {}],
  ]) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
  }
  t.after(() => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return {win, doc, selection};
}

function makeDisplay(t, dom) {
  const root = dom.doc.createElement('div');
  root.isConnected = true;
  dom.doc.body.append(root);
  const state = {advance: 0, skip: [], cancels: 0, sounds: []};
  const controller = new AbortController();
  t.after(() => controller.abort());
  const display = new SiglusDisplay(
    root,
    new Map(),
    new Map(),
    1280,
    720,
    controller.signal,
    () => {
      state.advance++;
    },
    {root, changed() {}, report() {}},
    (active) => state.skip.push(active),
    () => {
      state.cancels++;
      return true;
    },
    (seNo, kind) => state.sounds.push([seNo, kind]),
    () => false,
    () => true,
    {compositorMode: 'dom', now: () => 5000},
  );
  return {display, root, state, controller};
}

const pointerFields = (over = {}) => ({
  pointerId: 1,
  button: 0,
  clientX: 10,
  clientY: 10,
  isTrusted: true,
  isPrimary: true,
  pointerType: 'mouse',
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  shiftKey: false,
  ...over,
});
const dispatchPointer = (target, type, over) => dispatch(target, {type, ...pointerFields(over)});

function objectButtonEl(doc, id, group, extra = {}) {
  const button = doc.createElement('button');
  button.dataset.siglusButton = String(id);
  button.dataset.siglusGroup = String(group);
  button.dataset.siglusHoverKey = `obj:stage:${group}:${id}`;
  Object.assign(button.dataset, extra.dataset ?? {});
  if (extra.disabled) button.disabled = true;
  return button;
}

/** Mimics the compositor button's own press arming (display-compositor.ts). */
function armLikeCompositor(display, button, target, {pushKeep = 0, decides, paints}) {
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || button.disabled || button.closest('[inert]')) return;
    display.pressed = target;
    paints?.push('push');
    display.heldButton = {
      pointerId: event.pointerId,
      pushKeep,
      element: button,
      target,
      release: () => decides.push(target),
    };
  });
}

test('GL hover overrides stale DOM targets; GL miss falls back only to non-stage controls', (t) => {
  const dom = installDom(t);
  const {display} = makeDisplay(t, dom);
  const btnA = objectButtonEl(dom.doc, 3, 0);
  const btnB = objectButtonEl(dom.doc, 7, 1);
  display.stage.append(btnA, btnB);
  const paints = [];
  display.objectButtonViews.set(btnA, {seNo: 6, paint: async (s) => paints.push(['A', s])});
  display.objectButtonViews.set(btnB, {seNo: 9, paint: async (s) => paints.push(['B', s])});
  // GL resolver: point x<100 -> A, else B; DOM would say the opposite.
  display.webglHitTest = (x) => (x < 100 ? btnA : btnB);
  dom.doc.elementFromPoint = () => btnB;
  dispatchPointer(display.stage, 'pointermove', {clientX: 50, clientY: 10});
  assert.deepEqual(display.hovered, {id: 3, group: 0});
  assert.deepEqual(paints, [['A', 'hit']]);
  dispatchPointer(display.stage, 'pointermove', {clientX: 60, clientY: 10});
  assert.deepEqual(paints, [['A', 'hit']], 'stationary hover does not repaint or re-sound');
  assert.deepEqual(display.hoveredControlKey, 'obj:stage:0:3');
  dispatchPointer(display.stage, 'pointermove', {clientX: 200, clientY: 10});
  assert.deepEqual(display.hovered, {id: 7, group: 1});
  assert.deepEqual(paints, [
    ['A', 'hit'],
    ['A', 'rest'],
    ['B', 'hit'],
  ]);

  // GL miss + DOM topmost is a stage button GL rejected: filtered out.
  display.webglHitTest = () => null;
  dom.doc.elementFromPoint = () => btnB;
  dispatchPointer(display.stage, 'pointermove', {clientX: 200, clientY: 10});
  assert.equal(display.hovered, undefined);
  assert.equal(display.hoveredObjectButton, undefined);

  // GL miss + DOM topmost is a system-scope object button: kept (DOM-owned).
  const sysBtn = objectButtonEl(dom.doc, 5, 2, {dataset: {siglusHoverKey: 'obj:system:2:5'}});
  display.stage.append(sysBtn);
  dom.doc.elementFromPoint = () => sysBtn;
  dispatchPointer(display.stage, 'pointermove', {clientX: 200, clientY: 10});
  assert.deepEqual(display.hovered, {id: 5, group: 2});

  // syncHoverAfterDomUpdate follows GL after a layer rebuild.
  display.webglHitTest = () => btnA;
  display.pointer = [40, 10];
  display.syncHoverAfterDomUpdate();
  assert.deepEqual(display.hovered, {id: 3, group: 0});
  display.movePointer(300, 10);
  assert.deepEqual(display.hovered, {id: 3, group: 0}, 'movePointer is GL-authoritative');
});

test('SELBTN/MSGBK/title DOM controls pass through GL picking untouched', (t) => {
  const dom = installDom(t);
  const {display} = makeDisplay(t, dom);
  const objBtn = objectButtonEl(dom.doc, 3, 0);
  display.stage.append(objBtn);
  display.webglHitTest = () => objBtn;
  // SELBTN choice button (flag 1 enabled in selbtn.ts; flag 2 disabled draws only).
  assert.equal(selbtnPresentation(1), 'enabled');
  assert.equal(selbtnPresentation(2), 'disabled');
  assert.equal(selbtnPresentation(0), 'hidden');
  const selbtn = dom.doc.createElement('button');
  selbtn.dataset.siglusChoice = '1';
  display.stage.append(selbtn);
  dispatchPointer(selbtn, 'pointermove', {clientX: 50, clientY: 10});
  assert.equal(display.hovered, undefined, 'GL pick must not steal a SELBTN point');
  // MSGBK history button: plain button, same rule.
  const msgbk = dom.doc.createElement('button');
  msgbk.setAttribute('aria-label', 'Close');
  display.message.append(msgbk);
  dispatchPointer(msgbk, 'pointermove', {clientX: 50, clientY: 10});
  assert.equal(display.hovered, undefined);
  // Message-layer object buttons share the stage hover-key scope but
  // are DOM-owned (the presenter does not draw the message layer).
  const msgObjBtn = objectButtonEl(dom.doc, 8, 4);
  display.message.append(msgObjBtn);
  dispatchPointer(msgObjBtn, 'pointermove', {clientX: 50, clientY: 10});
  assert.deepEqual(display.hovered, {id: 8, group: 4});
  display.webglHitTest = () => null;
  dom.doc.elementFromPoint = () => msgObjBtn;
  dispatchPointer(display.stage, 'pointermove', {clientX: 50, clientY: 10});
  assert.deepEqual(display.hovered, {id: 8, group: 4}, 'GL miss must not filter message buttons');
  // Message text itself never hovers the stage button beneath it.
  display.webglHitTest = () => objBtn;
  const textEl = dom.doc.createElement('div');
  display.message.append(textEl);
  dispatchPointer(textEl, 'pointermove', {clientX: 50, clientY: 10});
  assert.equal(display.hovered, undefined);
  // Title/syscom control button inside the controls layer.
  const title = dom.doc.createElement('button');
  title.setAttribute('aria-label', 'New Game');
  display.controls.append(title);
  dispatchPointer(title, 'pointermove', {clientX: 50, clientY: 10});
  assert.equal(display.hovered, undefined);
  // Edit input likewise.
  const input = dom.doc.createElement('input');
  display.editLayer.append(input);
  dispatchPointer(input, 'pointermove', {clientX: 50, clientY: 10});
  assert.equal(display.hovered, undefined);
  // Weather overlay (pointer-events:none subtree) over the stage: GL button still wins.
  const weather = dom.doc.createElement('div');
  weather.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  display.stage.append(weather);
  dispatchPointer(display.stage, 'pointermove', {clientX: 50, clientY: 10});
  assert.deepEqual(display.hovered, {id: 3, group: 0});
  // Cast-layer buttons are DOM-owned (not in the presented object
  // layer): with an object layer recorded, their hits pass through.
  const layer = dom.doc.createElement('div');
  display.stage.append(layer);
  layer.append(objBtn);
  display.objectLayer = layer;
  const castBtn = objectButtonEl(dom.doc, 11, 5);
  display.cast.append(castBtn);
  dispatchPointer(castBtn, 'pointermove', {clientX: 50, clientY: 10});
  assert.deepEqual(display.hovered, {id: 11, group: 5});
  display.webglHitTest = () => null;
  dom.doc.elementFromPoint = () => castBtn;
  dispatchPointer(display.stage, 'pointermove', {clientX: 50, clientY: 10});
  assert.deepEqual(display.hovered, {id: 11, group: 5}, 'GL miss must not filter cast buttons');
});

test('synthesized GL press arms push once, decides once, consumes trailing click', (t) => {
  const dom = installDom(t);
  const {display, state} = makeDisplay(t, dom);
  const button = objectButtonEl(dom.doc, 3, 0);
  display.stage.append(button);
  const decides = [];
  const paints = [];
  armLikeCompositor(display, button, {id: 3, group: 0}, {decides, paints});
  display.webglHitTest = (x, y) => (x >= 40 && x < 140 && y >= 10 && y < 60 ? button : null);
  dom.doc.elementFromPoint = () => null; // browser missed the GL-drawn button

  dispatchPointer(display.stage, 'pointerdown', {pointerId: 21, clientX: 90, clientY: 30});
  assert.deepEqual(display.pressed, {id: 3, group: 0});
  assert.deepEqual(paints, ['push']);
  assert.equal(display.heldButton?.webglSyntheticHit, true);
  assert.equal(state.advance, 0, 'button press never advances dialogue');
  assert.deepEqual(display.keys[0].pending, [true], 'exactly one mouse edge (no synthetic double)');

  dispatchPointer(display.stage, 'pointerup', {pointerId: 21, clientX: 90, clientY: 30});
  assert.deepEqual(decides, [{id: 3, group: 0}]);
  assert.equal(display.pressed, undefined);
  assert.equal(display.heldButton, undefined);
  assert.deepEqual(display.keys[0].pending, [true, false]);

  dispatch(display.stage, {type: 'click', button: 0, detail: 1, isTrusted: true, pointerId: 21});
  assert.equal(state.advance, 0, 'trailing click consumed once');
  assert.deepEqual(decides, [{id: 3, group: 0}]);
  dispatch(display.stage, {type: 'click', button: 0, detail: 1, isTrusted: true, pointerId: 21});
  assert.equal(state.advance, 1, 'next physical click counts');
});

test('pushKeep GL press decides on release outside; DOM-targeted press is not synthesized', (t) => {
  const dom = installDom(t);
  const {display, state} = makeDisplay(t, dom);
  const button = objectButtonEl(dom.doc, 4, 0);
  display.stage.append(button);
  const decides = [];
  armLikeCompositor(display, button, {id: 4, group: 0}, {pushKeep: 1, decides});
  display.webglHitTest = () => button;
  // Real browser target already the button: single arming, no synthesis flag.
  dispatchPointer(button, 'pointerdown', {pointerId: 31, clientX: 90, clientY: 30});
  assert.equal(display.heldButton?.webglSyntheticHit, undefined);
  assert.deepEqual(display.keys[0].pending, [true]);
  dispatchPointer(display.stage, 'pointerup', {pointerId: 31, clientX: 90, clientY: 30});
  assert.deepEqual(decides, [{id: 4, group: 0}], 'pushKeep release decides');
  assert.deepEqual(display.keys[0].pending, [true, false]);

  // Synthesized pushKeep press released over empty stage still decides.
  const second = makeDisplay(t, dom);
  const button2 = objectButtonEl(dom.doc, 5, 0);
  second.display.stage.append(button2);
  const decides2 = [];
  armLikeCompositor(second.display, button2, {id: 5, group: 0}, {pushKeep: 1, decides: decides2});
  second.display.webglHitTest = (x) => (x < 100 ? button2 : null);
  dispatchPointer(second.display.stage, 'pointerdown', {pointerId: 32, clientX: 50, clientY: 30});
  assert.equal(second.display.heldButton?.webglSyntheticHit, true);
  dispatchPointer(second.display.stage, 'pointerup', {pointerId: 32, clientX: 500, clientY: 30});
  assert.deepEqual(decides2, [{id: 5, group: 0}]);
  assert.equal(second.state.advance, 0);
});

test('rebuilt replacement decides under GL hover; focus stays on the stage', (t) => {
  const dom = installDom(t);
  const {display, state} = makeDisplay(t, dom);
  const layer = dom.doc.createElement('div');
  display.stage.append(layer);
  const original = objectButtonEl(dom.doc, 2, 0);
  layer.append(original);
  const decides = [];
  armLikeCompositor(display, original, {id: 2, group: 0}, {decides});
  let replacementHit = original;
  display.webglHitTest = () => replacementHit;
  dispatchPointer(original, 'pointerdown', {pointerId: 41, clientX: 50, clientY: 20});
  assert.equal(display.heldButton?.webglSyntheticHit, undefined, 'direct DOM press');

  // Layer rebuild: original removed, replacement mounted under the same point.
  const replacement = objectButtonEl(dom.doc, 2, 0);
  display.preserveStageFocus(() => {
    original.remove();
    layer.append(replacement);
    replacementHit = replacement;
  });
  assert.equal(dom.doc.activeElement, display.stage, 'focus preserved on the stage, not stolen');
  dispatchPointer(layer, 'pointerup', {pointerId: 41, clientX: 50, clientY: 20});
  assert.deepEqual(decides, [{id: 2, group: 0}], 'replacement under GL point decides');
  assert.deepEqual(display.hovered, {id: 2, group: 0});
  assert.equal(state.advance, 0);
});

test('objbtngroup sync gates GL hover and sticky hit/push parity', (t) => {
  const dom = installDom(t);
  const {display} = makeDisplay(t, dom);
  const button = objectButtonEl(dom.doc, 3, 0);
  display.stage.append(button);
  const groupState = {
    activeGroups: new Set([0]),
    cancelGroups: new Set(),
    decisions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
  };
  display.webglHitTest = (x, y) => (x < 100 && groupState.activeGroups.has(0) ? button : null);
  dispatchPointer(display.stage, 'pointermove', {clientX: 50, clientY: 10});
  assert.equal(display.buttonState(0, false), 3);
  assert.equal(stickySiglusGroupHitNo(groupState, 0, display.buttonState(0, false)), 3);

  // Deactivate the group: DOM sync inerts the button, GL hover clears,
  // sticky hit_no is retained until init/start/decide/cancel (native).
  groupState.activeGroups.delete(0);
  display.syncObjectButtonGroups(new Set());
  assert.equal(button.inert, true);
  assert.equal(display.hovered, undefined);
  assert.equal(stickySiglusGroupHitNo(groupState, 0, display.buttonState(0, false)), 3);

  // Re-activate: hover returns without a pointermove (stationary sync).
  groupState.activeGroups.add(0);
  display.syncObjectButtonGroups(new Set([0]));
  display.pointer = [50, 10];
  display.syncHoverAfterDomUpdate();
  assert.deepEqual(display.hovered, {id: 3, group: 0});
  assert.equal(display.buttonState(0, true), -1);
  display.pressed = {id: 3, group: 0};
  assert.equal(stickySiglusGroupPushedNo(groupState, 0, display.buttonState(0, true)), 3);
});

test('display.webglHitAt resolves the presented objects to their DOM buttons', (t) => {
  const dom = installDom(t);
  const {display} = makeDisplay(t, dom);
  assert.equal(display.webglHitAt(50, 40), null, 'DOM mode: no GL pick');
  assert.equal(display.webglHitTest(50, 40), undefined, 'DOM mode: not authoritative');

  const pixels = makePixels(100, 50, (x) => (x < 10 ? 0 : 255));
  const graphic = makeGraphic(100, 50, pixels);
  const object = makeObject({
    x: 10,
    y: 20,
    alphaTest: 1,
    frames: [graphic],
    button: {id: 3, group: 0},
  });
  const button = objectButtonEl(dom.doc, 3, 0);
  display.stage.append(button);
  // Stub the live presenter (private fields are plain properties at runtime).
  display.webglPresenter = {
    canvas: undefined,
    gl: {},
    compositor: {renderScene() {}},
    textureCache: {},
    dispose() {},
  };
  display.webglPresented = true;
  display.webglObjects = [object];
  display.syncObjectButtonGroups(new Set([0]));

  const hit = display.webglHitAt(50, 40);
  assert.equal(hit?.button.id, 3);
  assert.equal(hit?.button.element, button);
  assert.equal(hit?.pixelX, 40);
  assert.equal(display.webglHitAt(12, 40), null, 'transparent cut edge misses (alpha)');
  assert.equal(display.webglHitTest(50, 40), button);
  assert.equal(display.webglHitTest(500, 40), null, 'GL authoritative miss');

  display.movePointer(50, 40);
  assert.deepEqual(display.hovered, {id: 3, group: 0});

  // Group deactivation removes the pick through the real adapter.
  display.syncObjectButtonGroups(new Set());
  assert.equal(display.webglHitAt(50, 40), null);
  assert.equal(display.hovered, undefined);
  display.syncObjectButtonGroups(new Set([0]));

  // During a wipe (or quake) the DOM owns hit geometry: not authoritative.
  display.wipe = {playState: 'running'};
  assert.equal(display.webglHitTest(50, 40), undefined);
  display.wipe = undefined;
  display.quakes.set('q', {});
  assert.equal(display.webglHitTest(50, 40), undefined);
  display.quakes.delete('q');
  assert.equal(display.webglHitTest(50, 40), button);
});

test('display-webgl-hit leaf: display.ts re-exports, prototype delegates, gates, and stub seam', () => {
  // P10 slice 04 extracted webglHitAt / siglusWebGlHitElementAt from
  // display.ts into display-webgl-hit.ts; the public surface is unchanged.
  assert.equal(siglusDisplayWebglHitAt, displayWebglHitLeaf.siglusDisplayWebglHitAt);
  assert.equal(siglusDisplayWebglHitElementAt, displayWebglHitLeaf.siglusDisplayWebglHitElementAt);
  assert.equal(typeof SiglusDisplay.prototype.webglHitAt, 'function');
  assert.equal(typeof SiglusDisplay.prototype.siglusWebGlHitElementAt, 'function');

  const bare = {width: 1280, height: 720, webglPresented: false, webglDisposed: false};
  assert.equal(siglusDisplayWebglHitAt(bare, 10, 10), null, 'no presenter: no GL pick');
  assert.equal(
    siglusDisplayWebglHitElementAt(bare, 10, 10),
    undefined,
    'no presenter: DOM owns hit',
  );

  const presented = {...bare, webglPresenter: {}, webglPresented: true};
  assert.equal(
    siglusDisplayWebglHitElementAt(presented, 10, 10),
    null,
    'presented, no objects: GL miss',
  );
  assert.equal(
    siglusDisplayWebglHitElementAt({...presented, wipe: {playState: 'running'}}, 10, 10),
    undefined,
    'wipe live: DOM owns hit geometry',
  );

  // Own-property webglHitAt stubs on plain receivers win over the leaf.
  const element = {
    closest() {
      return this;
    },
  };
  const stubbed = {
    ...presented,
    webglHitAt: () => ({button: {element}}),
  };
  assert.equal(siglusDisplayWebglHitElementAt(stubbed, 10, 10), element);

  // A throwing pick never breaks the pointer stream.
  const throwing = {
    ...presented,
    webglHitAt: () => {
      throw new Error('malformed live object');
    },
  };
  assert.equal(siglusDisplayWebglHitElementAt(throwing, 10, 10), undefined);
});
