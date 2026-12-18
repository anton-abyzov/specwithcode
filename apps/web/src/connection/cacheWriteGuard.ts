/**
 * Keeps the cache save off the window's worst allocations (1748).
 *
 * A shell snapshot on a busy machine encodes to more than 11 million
 * characters and one thread to more than 20 million; with one character
 * outside Latin-1 the string takes two bytes per character. The save used to
 * read the stored copy back only to compare it, which put a second string of
 * that size on the heap, and every recorded out-of-memory crash of the main
 * window was inside this save. So the comparison reads a short stored
 * fingerprint instead, and a save is skipped while the heap is close to its
 * limit: a stale cache costs one refresh at the next start, a crash costs the
 * window.
 *
 * @module connection/cacheWriteGuard
 */

/** Skip cache saves once the JavaScript heap is this full. */
export const CACHE_SAVE_HEAP_PRESSURE_RATIO = 0.7;

export interface HeapReading {
  readonly usedJSHeapSize: number;
  readonly jsHeapSizeLimit: number;
}

/** Chromium only; undefined where the browser does not report its heap. */
export function readHeap(): HeapReading | undefined {
  const memory = (globalThis.performance as { memory?: Partial<HeapReading> } | undefined)?.memory;
  if (memory === undefined) return undefined;
  const { usedJSHeapSize, jsHeapSizeLimit } = memory;
  if (typeof usedJSHeapSize !== "number" || typeof jsHeapSizeLimit !== "number") return undefined;
  return { usedJSHeapSize, jsHeapSizeLimit };
}

export function isHeapUnderPressure(
  reading: HeapReading | undefined,
  ratio: number = CACHE_SAVE_HEAP_PRESSURE_RATIO,
): boolean {
  if (reading === undefined) return false;
  if (!(reading.jsHeapSizeLimit > 0) || !(reading.usedJSHeapSize >= 0)) return false;
  return reading.usedJSHeapSize / reading.jsHeapSizeLimit >= ratio;
}

/** Length and two independent 32-bit hashes: equal fingerprints mean equal text for a cache. */
export function fingerprintText(value: string): string {
  const chunks = fingerprintChunks(value);
  let result = chunks.next();
  while (!result.done) result = chunks.next();
  return result.value;
}

/** Carry both hashes across slices, including a split UTF-16 surrogate pair. */
export function* fingerprintChunks(value: string): Generator<void, string> {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  const size = 262_144;
  for (let start = 0; start < value.length; start += size) {
    if (start > 0) yield;
    const end = Math.min(start + size, value.length);
    for (let index = start; index < end; index += 1) {
      const code = value.charCodeAt(index);
      a = Math.imul(a ^ code, 0x01000193);
      b = (Math.imul(b, 31) + code) | 0;
    }
  }
  return `${value.length}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
}
