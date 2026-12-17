import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SIGLUS_BLEND_GL_STATES,
  SIGLUS_FRAGMENT_SHADER_SOURCE,
  SIGLUS_SHADER_UNIFORMS,
  siglusBlendCoveragePixel,
  siglusBlendPixel,
} from '../dist/engines/siglus/webgl/shaders.js';

test('MULTIPLY coverage oracle fades straight-alpha source toward white', () => {
  // Native ZERO/SRCCOLOR factors by themselves ignore source alpha.
  assert.deepEqual(
    siglusBlendPixel([100, 100, 100, 255], [200, 100, 50, 128], 'MULTIPLY'),
    [78, 39, 20, 128],
  );
  // Full-pipeline oracle pre-lerps RGB toward white by coverage alpha.
  assert.deepEqual(
    siglusBlendCoveragePixel([100, 100, 100, 255], [200, 100, 50, 128], 'MULTIPLY'),
    [89, 69, 60, 128],
  );
  assert.deepEqual(
    siglusBlendCoveragePixel([100, 100, 100, 255], [200, 100, 50, 128], 3),
    [89, 69, 60, 128],
  );
  // Opaque source matches raw native factor multiply.
  assert.deepEqual(
    siglusBlendCoveragePixel([100, 100, 100, 255], [200, 100, 50, 255], 'MULTIPLY'),
    siglusBlendPixel([100, 100, 100, 255], [200, 100, 50, 255], 'MULTIPLY'),
  );
  // Transparent RGB is a no-op; alpha=1/255 does not stamp a full mask.
  assert.deepEqual(
    siglusBlendCoveragePixel([10, 20, 30, 255], [200, 100, 50, 0], 'MULTIPLY').slice(0, 3),
    [10, 20, 30],
  );
  assert.deepEqual(
    siglusBlendCoveragePixel([230, 190, 170, 255], [255, 179, 153, 1], 'MULTIPLY'),
    [230, 190, 170, 1],
  );
  assert.deepEqual(
    siglusBlendCoveragePixel([230, 190, 170, 255], [255, 179, 153, 172], 'MULTIPLY'),
    [230, 152, 124, 172],
  );
  // Non-MULTIPLY modes are unchanged by the coverage helper.
  for (const mode of ['NORMAL', 'ADD', 'REVSUBTRACT', 'SCREEN']) {
    assert.deepEqual(
      siglusBlendCoveragePixel([10, 20, 30, 255], [200, 100, 50, 128], mode),
      siglusBlendPixel([10, 20, 30, 255], [200, 100, 50, 128], mode),
    );
  }
  // Native blend factors stay pinned to setter 0x70e010.
  assert.equal(SIGLUS_BLEND_GL_STATES.MULTIPLY.srcBlendName, 'ZERO');
  assert.equal(SIGLUS_BLEND_GL_STATES.MULTIPLY.dstBlendName, 'SRCCOLOR');
});

test('fragment shader pre-lerps MULTIPLY RGB toward white by coverage alpha', () => {
  const src = SIGLUS_FRAGMENT_SHADER_SOURCE;
  assert.ok(src.includes('uniform bool uMultiply;'));
  assert.ok(src.includes('if (uMultiply) color.rgb = mix(vec3(1.0), color.rgb, color.a);'));
  assert.ok(SIGLUS_SHADER_UNIFORMS.some((u) => u.name === 'uMultiply' && u.glslType === 'bool'));
  const unpremultiply = src.indexOf('if (uUnpremultiply && color.a > 0.0) color.rgb /= color.a;');
  const multiply = src.indexOf('if (uMultiply) color.rgb = mix(vec3(1.0), color.rgb, color.a);');
  const alphaTest = src.indexOf('if (uAlphaTest && color.a < uAlphaRef) discard;');
  assert.ok(
    unpremultiply >= 0 && multiply > unpremultiply && alphaTest > multiply,
    'multiply coverage runs after unpremultiply and before alpha test',
  );
});
