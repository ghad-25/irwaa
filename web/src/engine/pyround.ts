/**
 * Python's built-in round(x, ndigits) for floats, reproduced exactly.
 * CPython rounds the EXACT binary value of x to `ndigits` decimals, ties to even. A double lies exactly halfway
 * between two d-decimal numbers only when it is an odd multiple of 2^-(d+1) (e.g. 0.125 at d = 2, 0.03125 at d = 4);
 * everything else is rounded correctly by Number.prototype.toFixed, which also works on the exact binary value.
 */
export function pyRound(x: number, ndigits = 0): number {
  if (!Number.isFinite(x)) return x;
  if (ndigits < 0 || ndigits > 15 || !Number.isInteger(ndigits)) throw new Error(`pyRound: unsupported ndigits ${ndigits}`);
  if (Math.abs(x) >= 1e15) return x;
  const scaled = x * 2 ** (ndigits + 1); // exact (power-of-two scaling)
  if (Number.isInteger(scaled) && Math.abs(scaled) % 2 === 1) {
    // exact tie: x * 10^d = k + 0.5 exactly (exactly representable for the magnitudes we use) -> round half to even
    const p = 10 ** ndigits;
    const y = x * p;
    const lo = Math.floor(y);
    const k = lo % 2 === 0 ? lo : lo + 1;
    const r = k / p;
    return r === 0 ? (x < 0 ? -0 : 0) : r;
  }
  const r = Number(x.toFixed(ndigits));
  return r === 0 && (x < 0 || Object.is(x, -0)) ? -0 : r;
}

/** Python's round(x) with no ndigits (returns an int in Python; a number here). */
export const pyRoundInt = (x: number) => pyRound(x, 0);
