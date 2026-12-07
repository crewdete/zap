import { describe, expect, it } from 'vitest';
import { generatePassword } from '../../../supabase/functions/_shared/password';

describe('account password generator (admin-users)', () => {
  it('always returns exactly 8 decimal digits', () => {
    for (let i = 0; i < 2000; i++) expect(generatePassword()).toMatch(/^\d{8}$/);
  });

  it('keeps leading zeros (it is a digit string, not a number)', () => {
    expect(generatePassword((b) => b.fill(0))).toBe('00000000');
  });

  it('discards bytes 250-255 so every digit is equally likely', () => {
    let call = 0;
    const pw = generatePassword((b) => {
      // first buffer: only biased bytes (all rejected); second: 0..15
      b.forEach((_, i) => (b[i] = call === 0 ? 250 + (i % 6) : i));
      call++;
    });
    expect(call).toBe(2);
    expect(pw).toBe('01234567');
  });

  it('is roughly uniform over many draws', () => {
    const counts = new Array(10).fill(0);
    for (let i = 0; i < 5000; i++) for (const c of generatePassword()) counts[Number(c)]++;
    const expected = 40000 / 10;
    for (const n of counts) expect(Math.abs(n - expected)).toBeLessThan(expected * 0.08);
  });

  it('does not repeat in practice', () => {
    const seen = new Set(Array.from({ length: 1000 }, () => generatePassword()));
    expect(seen.size).toBeGreaterThan(990);
  });
});
