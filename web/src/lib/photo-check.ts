// Instant checks on a product photo, in the browser, before it is uploaded.
// Pure: works on grey pixels, so tests can feed it made-up pictures
// (supabase/functions/tests/product_photo.test.ts).
//
// The two thresholds are our own assumption, not a standard. They only warn:
// the manufacturer can keep the photo. A cut-off pack can't be judged from
// pixels; Claude checks for that when it reads the pack.

export const MIN_SIDE = 800;
export const MAX_BYTES = 8 * 1024 * 1024;
export const MAX_PHOTOS = 6;

const DARK_BELOW = 55; // mean brightness, 0 to 255
const BLURRED_BELOW = 18; // variance of the Laplacian on a picture 512 px wide

/** Brightness and sharpness of a grey picture (one byte per pixel). */
export function measure(grey: Uint8ClampedArray | Uint8Array, width: number, height: number): { brightness: number; sharpness: number } {
  let sum = 0;
  for (const v of grey) sum += v;
  let n = 0, mean = 0, m2 = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const lap = 4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - width] - grey[i + width];
      n++;
      const d = lap - mean;
      mean += d / n;
      m2 += d * (lap - mean);
    }
  }
  return { brightness: sum / Math.max(1, grey.length), sharpness: m2 / Math.max(1, n) };
}

/** What to retake, in plain words, or null when the photo looks fine. */
export function photoWarning(m: { brightness: number; sharpness: number }): string | null {
  // Darkness first: a dark photo also measures as soft.
  if (m.brightness < DARK_BELOW) return "This photo looks too dark. Take it again near a window or under a bright light.";
  if (m.sharpness < BLURRED_BELOW) return "This photo looks blurred. Hold the phone still, tap the pack to focus, and take it again.";
  return null;
}

/** Hard limits: a file that fails these can't be used. */
export function photoError(f: { type: string; size: number }, dims?: { width: number; height: number }): string | null {
  if (!["image/jpeg", "image/png"].includes(f.type)) return "Use a JPG or PNG photo";
  if (f.size > MAX_BYTES) return "The photo is larger than 8 MB";
  if (dims && Math.min(dims.width, dims.height) < MIN_SIDE) {
    return `The photo is ${dims.width} × ${dims.height}. It needs at least ${MIN_SIDE} × ${MIN_SIDE}.`;
  }
  return null;
}
