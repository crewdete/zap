/**
 * Account passwords (docs/AUTHENTICATION.md): exactly 8 decimal digits drawn from the
 * platform CSPRNG (crypto.getRandomValues) without modulo bias (rejection sampling: bytes
 * 250–255 are discarded, 250 = 25 × 10). 10^8 possible values; brute force is bounded by the
 * auth-login lockout. Generated only on the server, returned once, never stored.
 */
export function generatePassword(
  random: (buf: Uint8Array<ArrayBuffer>) => void = (b) => crypto.getRandomValues(b),
): string {
  const out: number[] = [];
  const buf = new Uint8Array(16);
  while (out.length < 8) {
    random(buf);
    for (const b of buf) {
      if (b < 250 && out.length < 8) out.push(b % 10);
    }
  }
  return out.join('');
}
