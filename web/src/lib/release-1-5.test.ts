import { describe, expect, it } from 'vitest';
import { navigationFor } from '../app/navigation';
import {
  addLevel,
  defaultEnvironmentName,
  initialStructure,
  moveInSection,
  moveSection,
  sectionNumber,
  type Structure,
} from './structure';

describe('Ocorrências sidebar indicator (1.5.0)', () => {
  const badges = (p: Parameters<typeof navigationFor>[0]) =>
    Object.fromEntries(
      navigationFor(p).flatMap((s) => s.items.map((i) => [i.label, i.badge ?? null])),
    );

  it('Ocorrências and Elogios e Sugestões carry an unread indicator for every role', () => {
    for (const p of [
      { role: 'admin', condominium_scope: 'all' },
      { role: 'coordinator', condominium_scope: 'all' },
      { role: 'supervisor', condominium_scope: 'assigned' },
    ] as const) {
      const b = badges(p);
      expect(b['nav.occurrences']).toBe('occurrences');
      expect(b['nav.feedback']).toBe('feedback');
      expect(b['nav.home']).toBeNull();
    }
  });
});

describe('default environment names follow the level number (live preview, BR-108)', () => {
  it('mirrors private.default_environment_name', () => {
    expect(defaultEnvironmentName('floor', 3)).toBe('Andar 3');
    expect(defaultEnvironmentName('floor', -2)).toBe('Subsolo 2');
    expect(defaultEnvironmentName('garage', 1)).toBe('Estacionamento G1');
    expect(defaultEnvironmentName('garage', -1)).toBe('Estacionamento G1');
    // TÉRREO and leisure defaults keep their names; no number, no automatic name.
    expect(defaultEnvironmentName('ground', 0)).toBeNull();
    expect(defaultEnvironmentName('leisure', null)).toBeNull();
    expect(defaultEnvironmentName('floor', null)).toBeNull();
  });

  it('a floor moved from 3rd to 2nd position previews "Andar 2"', () => {
    let s: Structure = initialStructure();
    for (let i = 0; i < 3; i += 1) s = addLevel(s, 'floor');
    // Floors above TÉRREO, top of the screen first: 3º, 2º, 1º.
    const third = s.floors[0]!.key;
    const name = (st: Structure, key: string) => {
      const i = st.floors.findIndex((l) => l.key === key);
      return defaultEnvironmentName('floor', sectionNumber(st, 'floors', i));
    };
    expect(name(s, third)).toBe('Andar 3');
    const moved = moveInSection(s, 'floors', 0, 1)!;
    expect(name(moved, third)).toBe('Andar 2');
    // Below TÉRREO the same card (top of the section) becomes the 1º SUBSOLO.
    const below = moveSection(s, 'floors', s.layout.length - 1)!;
    expect(name(below, third)).toBe('Subsolo 1');
  });
});
