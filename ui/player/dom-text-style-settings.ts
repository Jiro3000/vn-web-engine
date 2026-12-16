import {normalizeDomTextStyle, type DomTextStyle} from '../../src/text/dom-text-style.js';

/** localStorage key holding the normalized reader text style. */
export const domTextStyleStorageKey = 'vn-web-engine.dom-text-style';

/** IndexedDB namespace holding at most one remembered reader font file. */
export const domTextFontNamespace = ['vn-web-engine', 'dom-text-font'] as const;

/** Font weights offered by the style panel. */
export const domTextWeights = [300, 400, 500, 700] as const;

/** Largest font file remembered in browser storage. */
export const domTextFontMaxBytes = 64 * 1024 * 1024;

/**
 * Parse a remembered style. Missing, unreadable (null) and corrupt JSON yield null so the
 * live style stays in charge; parseable values are normalized and bounded.
 */
export function parseStoredDomTextStyle(raw: string | null): DomTextStyle | null {
  if (raw === null) return null;
  try {
    return normalizeDomTextStyle(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function serializeDomTextStyle(style: DomTextStyle): string {
  return JSON.stringify(style);
}

/** Why a chosen font file cannot be loaded, or null when it can be attempted. */
export function fontFileProblem(name: string, size: number): string | null {
  if (!Number.isFinite(size) || size <= 0) return `${name} is empty.`;
  if (size > domTextFontMaxBytes) return `${name} exceeds 64 MiB.`;
  return null;
}

/**
 * The saved font record to restore, or null when storage has none. Empty names, empty
 * bytes and corrupt non-byte values are skipped instead of being handed to the loader.
 */
export function storedFontRecord(
  records: ReadonlyMap<string, Uint8Array>,
): {name: string; bytes: Uint8Array} | null {
  for (const [name, bytes] of records) {
    if (
      typeof name === 'string' &&
      name.length > 0 &&
      bytes instanceof Uint8Array &&
      bytes.length > 0
    )
      return {name, bytes};
  }
  return null;
}

/** A weight outside the select's choices, so the panel can show it instead of hiding it. */
export function customWeightOption(weight: number | null): number | null {
  if (weight === null) return null;
  return (domTextWeights as readonly number[]).includes(weight) ? null : weight;
}
