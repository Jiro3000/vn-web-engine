/**
 * Immutable per-frame snapshot types for the Siglus WebGL2 compositor.
 *
 * A snapshot is the deterministic result of evaluating every live
 * animation channel of a stage object (or a whole stage) at one unified
 * frame timestamp — the job `frame-clock.ts` performs. Snapshots carry
 * only copied numbers/strings (never references into the live
 * `DrawObject` graph, WAAPI `Animation` objects, or DOM nodes), are
 * deeply frozen by the evaluator, and are expressed in the native
 * integer domains (permille scales, tenths-of-a-degree rotations,
 * 0..255 transparency/color bytes) so a WebGL2 presenter can upload
 * them verbatim.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - The compose tick 0x5fe5b0 snapshots evaluated channel currents into
 *   the draw record: position floats with every rep channel summed,
 *   scale permille divided by 1000.0 (`divss` at 0x5fe6f8), rotations
 *   divided by 10.0 then deg2rad (`divss` at 0x5fe745), and the
 *   transparency chain multiplied with truncating division by 255
 *   (imul magic 0x80808081, `sar` 7 at 0x5feb5a), keeping only the low
 *   byte in the sprite parameters (0x6388e6).
 * - Stage-effect composition 0x637ef0 folds screen-blend bytes
 *   (0x6380b1..), rate-weighted tint via signed `idiv` (0x6381a6),
 *   saturating adds (`cmova` at 0x63827b), and clip intersection
 *   (max-of-left/top, min-of-right/bottom at 0x6382c6..0x6382fa).
 * - The quake calculator 0x60a3a0 writes per-struct outputs x/y/zoom
 *   permille; the zoom stage at 0x60a6c3 clamps power to [0, 255]
 *   (`cmovg` at 0x60a6e1) and derives peak = trunc(0x3e800 /
 *   (256 - power)) (`idiv` at 0x60a6f1) before the decay stage at
 *   0x60a784.
 * - The GAN tick 0x69243c reduces the looping clock modulo the total
 *   (`idiv` at 0x6924a7) and selects the first frame whose cumulative
 *   end is >= the phase (`jge` at 0x6924b9); a nonpositive total still
 *   selects a frame (signed `jle` at 0x692440).
 * - Blend modes use the native record blend dword (+0x98) copied by the
 *   sprite-copy jump table at 0x63898e and programmed by the render-state
 *   setter 0x70e010; the snapshot carries the native blend index verbatim.
 *   (0x6fa244 is a separate 16-bit pixel/format case jump inside the
 *   routine at 0x6fa110, not a blend-mode setter.)
 * - Fog (g_fog_param 0xa82834 / g_fog_range 0xa82828 / my_sampler_fog
 *   0x4e44510) belongs to the 3D `tec_v_d3_fog_p_v1` technique family and
 *   the 3D draw leaf 0x70f620; the 2D `tec_v_p_v0` sprite shader has no
 *   fog stage.
 */
import type {GanFrame} from '../../../formats/siglus/gan.js';
import type {DrawObject, ObjectIntEvent} from '../object-events.js';
import type {SiglusStageEffectSlot} from '../screen-effects.js';

/** Integer color-effect properties of one quad, in native channel units. */
export interface SiglusRenderColorProps {
  readonly mono: number;
  readonly reverse: number;
  readonly bright: number;
  readonly dark: number;
  readonly colorR: number;
  readonly colorG: number;
  readonly colorB: number;
  readonly colorRate: number;
  readonly addR: number;
  readonly addG: number;
  readonly addB: number;
}

/**
 * One clip rectangle. Destination clips are stage-space edges;
 * source clips are texture-space edges inset from the graphic, matching
 * the snapshot split copied at 0x638800 (dst edges at sprite +0x58,
 * src edges at +0x68).
 */
export interface SiglusRenderClip {
  readonly enabled: boolean;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Composed stage/screen effect for one draw record (native 0x637ef0). */
export interface SiglusRenderEffect {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly mono: number;
  readonly reverse: number;
  readonly bright: number;
  readonly dark: number;
  readonly colorR: number;
  readonly colorG: number;
  readonly colorB: number;
  readonly colorRate: number;
  readonly addR: number;
  readonly addG: number;
  readonly addB: number;
  /** True for screen (70.*) effects, or a ranged effect covering the message window. */
  readonly affectAll: boolean;
  /** 20-element feColorMatrix row-major values, when the color props are non-neutral. */
  readonly colorMatrix?: readonly number[];
}

/** Evaluated object-mask placement for one quad. */
export interface SiglusRenderMask {
  readonly slot: number;
  readonly name?: string;
  readonly x: number;
  readonly y: number;
}

/** Live mask input carried by the frame-clock context (display-masks entry shape). */
export interface SiglusMaskSource {
  readonly name?: string;
  readonly x: number;
  readonly y: number;
  readonly xEvent?: ObjectIntEvent;
  readonly yEvent?: ObjectIntEvent;
}

/** Evaluated GAN frame selection at the frame timestamp. */
export interface SiglusRenderGan {
  readonly file: string;
  readonly sequence?: number;
  readonly loop: boolean;
  /** Elapsed milliseconds on the GAN clock (integer milliseconds). */
  readonly elapsed: number;
  /** Phase inside the sequence total; the raw clock when no frames are known. */
  readonly phase: number;
  /** Total sequence duration in milliseconds; 0 when no frames are known. */
  readonly duration: number;
  /** Selected frame index, or -1 when no frame table was supplied. */
  readonly frameIndex: number;
  readonly pattern: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
}

/** One deterministic weather particle at the frame timestamp. */
export interface SiglusRenderWeatherParticle {
  readonly x: number;
  readonly y: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly opacity: number;
  readonly cut: number;
}

/** Evaluated weather layer at the frame timestamp. */
export interface SiglusRenderWeather {
  readonly mode: number;
  readonly elapsed: number;
  readonly particles: readonly SiglusRenderWeatherParticle[];
}

/** Evaluated pattern-cycle state at the frame timestamp. */
export interface SiglusRenderPatternCycle {
  readonly count: number;
  readonly duration: number;
  readonly elapsed: number;
  readonly index: number;
}

/** Evaluated stage quake: integer translation plus zoom permille (1000 = identity). */
export interface SiglusRenderQuake {
  readonly dx: number;
  readonly dy: number;
  readonly zoomPermille: number;
  readonly active: boolean;
}

/**
 * Quake input for the frame clock. `started` is the same clock domain as
 * the frame timestamp; `savedElapsed` freezes the clock for staged
 * (unanchored) quakes restored from a save that have not been reanchored
 * by a wipe yet.
 */
export interface SiglusFrameQuakeSpec {
  readonly started: number;
  readonly savedElapsed?: number;
  /** 0 = one-sided vector, 1 = centered vector, 2 = zoom, 'steps' = SHAKE step pattern. */
  readonly type: 0 | 1 | 2 | 'steps';
  readonly centered?: boolean;
  readonly period: number;
  readonly cycles: number;
  readonly decayCycles: number;
  readonly power: number;
  readonly direction?: readonly [number, number];
  /** Zoom centre offsets from the stage centre, in game pixels. */
  readonly centerX?: number;
  readonly centerY?: number;
  /** `(dx, dy, ms)` steps for type 'steps'. */
  readonly steps?: readonly (readonly [number, number, number])[];
  /**
   * Ending fade (native end leaf 0x60a2a0): the raw waveform keeps
   * running from `endBaseElapsed` while the output is scaled by
   * `1 - clamp(endElapsed / endDuration)`.
   */
  readonly endDuration?: number;
  readonly endStarted?: number;
  readonly endBaseElapsed?: number;
}

/**
 * Immutable evaluated snapshot of one stage object at one timestamp.
 * Positions exclude the stage quake (carried separately in `quake` and
 * folded into `corners`); rotations are tenths of a degree; scales are
 * permille; `transparency` is the unclamped integer chain result and
 * `alphaByte`/`alpha` are its native low-byte form.
 */
export interface SiglusRenderQuad {
  readonly name: string;
  readonly type?: number;
  readonly slotId?: number;
  /**
   * Native draw-record order/layer (+0x120/+0x124, read by the ranged
   * stage-effect gate at 0x61fe68/0x61fe78), carried so a presenter can
   * gate `SiglusComposerRangedEffect` entries per quad after evaluation.
   */
  readonly order?: number;
  readonly layer?: number;
  readonly visible: boolean;
  readonly pattern: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Effective x_rep/y_rep sums folded into x/y. */
  readonly offsetX: number;
  readonly offsetY: number;
  /** Horizontal-motion delta folded into x (0 when no motion is live). */
  readonly horizontalOffset: number;
  /** Movement-tuple translateY folded into y (0 once the movement finishes). */
  readonly movementOffset: number;
  readonly scale: readonly [number, number];
  readonly scaleZ: number;
  readonly rotateX: number;
  readonly rotateY: number;
  readonly rotateZ: number;
  readonly center: readonly [number, number];
  readonly centerZ: number;
  readonly centerRep: readonly [number, number];
  readonly centerRepZ: number;
  readonly transparency: number;
  readonly alphaByte: number;
  readonly alpha: number;
  readonly color: SiglusRenderColorProps;
  readonly colorMatrix?: readonly number[];
  readonly blend?: number;
  readonly tonecurveNo?: number;
  readonly mask?: SiglusRenderMask;
  readonly clip: SiglusRenderClip;
  readonly sourceClip: SiglusRenderClip;
  readonly rect?: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly r: number;
    readonly g: number;
    readonly b: number;
    readonly a: number;
  };
  readonly gan?: SiglusRenderGan;
  readonly weather?: SiglusRenderWeather;
  readonly patternCycle?: SiglusRenderPatternCycle;
  readonly effect?: SiglusRenderEffect;
  readonly quake: SiglusRenderQuake;
  /** Graphic size in pixels when the evaluated pattern has a known frame. */
  readonly width?: number;
  readonly height?: number;
  /** Stage-space top-left before scale/rotate (post-quake pivot is in `pivot`). */
  readonly placedX?: number;
  readonly placedY?: number;
  /** Stage-space scale/rotate pivot after the quake transform. */
  readonly pivot?: readonly [number, number];
  /** TL, TR, BR, BL stage-space corners after scale/rotateZ and quake. */
  readonly corners?: readonly (readonly [number, number])[];
  /** Normalized uvs matching `corners`, v measured from the top of the graphic. */
  readonly uvs?: readonly (readonly [number, number])[];
  /**
   * Evaluated current of every live intEvent channel present on the
   * object at the timestamp (finished one-shots are omitted; their
   * property already holds the base/target value).
   */
  readonly events: Readonly<Record<string, number>>;
  readonly children: readonly SiglusRenderQuad[];
}

/**
 * Immutable evaluated snapshot of a whole stage at one timestamp.
 * `quads` are in native draw order (order, layer, slot — comparator
 * 0x6143c0); `effect` is the composed screen (70.*) effect;
 * `stageEffects` holds each front slot composed individually.
 */
export interface SiglusRenderScene {
  readonly now: number;
  readonly width?: number;
  readonly height?: number;
  readonly quads: readonly SiglusRenderQuad[];
  readonly effect?: SiglusRenderEffect;
  readonly stageEffects: readonly SiglusRenderEffect[];
  readonly quake: SiglusRenderQuake;
}

/** Optional frame-clock inputs shared by one evaluation pass. */
export interface SiglusFrameClockContext {
  readonly width?: number;
  readonly height?: number;
  /** Slot id recorded on a single-object snapshot. */
  readonly slotId?: number;
  /** Parent origin accumulated for nested children (scene builder sets this). */
  readonly parentOrigin?: readonly [number, number];
  readonly masks?: ReadonlyMap<number, SiglusMaskSource>;
  /** GAN frame tables keyed by `siglusGanSequenceKey(file, sequence)`. */
  readonly ganSequences?: ReadonlyMap<string, readonly GanFrame[]>;
  /** Live stage-effect slots (38.* front, 65.* EXCALL, 70.* screen). */
  readonly stageEffects?: ReadonlyMap<string, SiglusStageEffectSlot>;
  /** Only an explicit false suppresses 65.1.* EXCALL front slots. */
  readonly excallAllocated?: boolean;
  /** (order, layer) of the message window, for effect `affectAll`. */
  readonly messageOrderLayer?: readonly [number, number];
  readonly quakes?: readonly SiglusFrameQuakeSpec[];
}

/** Live stage objects accepted by the scene evaluator. */
export type SiglusFrameClockObjects = ReadonlyMap<number, DrawObject>;
