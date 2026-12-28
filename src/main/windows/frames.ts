/**
 * Checks on captured pictures, shared by every consumer of the capture stream (the planner's look, the observer, SCR-02,
 * action verification). The picture itself never leaves the computer; these look only at its 96 × 54 grey signature.
 */

/** Spread of a signature: how many distinct grey levels and their standard deviation. */
export function signatureStats(sig: number[]): { levels: number; std: number; mean: number } {
  if (!sig.length) return { levels: 0, std: 0, mean: 0 };
  const mean = sig.reduce((a, b) => a + b, 0) / sig.length, std = Math.sqrt(sig.reduce((a, b) => a + (b - mean) ** 2, 0) / sig.length);
  return { levels: new Set(sig.map((v) => v >> 2)).size, std, mean };
}
/**
 * A blank picture: one flat colour (a capture stream that has not delivered its first frame, a protected window drawn
 * black, a minimized window's empty surface). A real screen, even a dark one, has text and edges. Such a picture is never
 * given to the model as "the screen".
 */
export const isBlankSignature = (sig: number[]) => { if (sig.length < 16) return true; const s = signatureStats(sig); return s.levels <= 2 && s.std < 1.5; };
