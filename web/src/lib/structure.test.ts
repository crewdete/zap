import { describe, expect, it } from 'vitest';
import {
  addLevel,
  crossSectionProblem,
  fromRows,
  initialStructure,
  levelDisplayRank,
  levelLabel,
  layoutPayload,
  moveInSection,
  moveSection,
  parseLayout,
  removeLevel,
  sectionNumber,
  structurePayload,
  structureProblem,
  type Section,
  type Structure,
} from './structure';
import { locationLabel, resolveLocation, type OccurrenceLocation } from './location';

const t = ((key: string, vars?: Record<string, string | number>) =>
  ({
    'structure.ground': 'TÉRREO',
    'structure.floor': `${vars?.n}º ANDAR`,
    'structure.garage': `GARAGEM ${vars?.n}`,
    'structure.basement': `${vars?.n}º SUBSOLO`,
    'structure.leisureDefault': 'ÁREA DE LAZER',
    'location.levelRemoved': 'nível removido',
  })[key] ?? key) as Parameters<typeof levelLabel>[0];

function build(garages: number, floors: number, leisure: string[] = []): Structure {
  let s = initialStructure();
  for (let i = 0; i < garages; i += 1) s = addLevel(s, 'garage');
  for (let i = 0; i < floors; i += 1) s = addLevel(s, 'floor');
  for (const name of leisure) s = addLevel(s, 'leisure', name);
  return s;
}

/** Labels of a section in display order. */
const labels = (s: Structure, section: Section) =>
  s[section].map((l, i) => levelLabel(t, l.kind, sectionNumber(s, section, i), l.name || null));

describe('building structure (Phase 08 model)', () => {
  it('starts with exactly one TÉRREO and nothing else', () => {
    const s = initialStructure();
    expect(s.ground.kind).toBe('ground');
    expect(s.garages).toHaveLength(0);
    expect(s.floors).toHaveLength(0);
    expect(s.leisure).toHaveLength(0);
    expect(structureProblem(s)).toBeNull();
  });

  it('lists top to bottom: floors above TÉRREO (positive), garages below it (negative)', () => {
    const s = build(3, 4);
    expect(labels(s, 'floors')).toEqual(['4º ANDAR', '3º ANDAR', '2º ANDAR', '1º ANDAR']);
    expect(labels(s, 'garages')).toEqual(['GARAGEM -1', 'GARAGEM -2', 'GARAGEM -3']);
  });

  it('adds a garage as the new deepest level without renumbering the others', () => {
    const s = build(2, 0);
    const keyOfMinus1 = s.garages[0]!.key;
    const next = addLevel(s, 'garage');
    expect(labels(next, 'garages')).toEqual(['GARAGEM -1', 'GARAGEM -2', 'GARAGEM -3']);
    expect(next.garages[0]!.key).toBe(keyOfMinus1);
  });

  it('renumbers after reordering floors and garages', () => {
    const s = build(2, 3);
    const top = s.floors[0]!.key; // 3º ANDAR, top of the screen
    const moved = moveInSection(s, 'floors', 0, 2)!;
    expect(moved.floors[2]!.key).toBe(top); // the former 3º ANDAR is now 1º ANDAR
    expect(labels(moved, 'floors')).toEqual(['3º ANDAR', '2º ANDAR', '1º ANDAR']);
    const deepest = s.garages[1]!.key;
    const g = moveInSection(s, 'garages', 1, 0)!;
    expect(g.garages[0]!.key).toBe(deepest); // the former GARAGEM -2 is now GARAGEM -1
    expect(labels(g, 'garages')).toEqual(['GARAGEM -1', 'GARAGEM -2']);
  });

  it('renumbers without gaps after removing a floor', () => {
    const s = build(0, 3);
    const third = s.floors[0]!.key;
    const next = removeLevel(s, 'floors', 1);
    expect(labels(next, 'floors')).toEqual(['2º ANDAR', '1º ANDAR']);
    expect(next.floors[0]!.key).toBe(third); // former 3º is now 2º
  });

  it('supports several named leisure areas, reordered without touching numbers', () => {
    const s = build(1, 2, ['ÁREA DE LAZER — COBERTURA', 'ÁREA DE LAZER — EXTERNA']);
    const before = [...labels(s, 'garages'), ...labels(s, 'floors')];
    const moved = moveInSection(s, 'leisure', 0, 1)!;
    expect(labels(moved, 'leisure')).toEqual([
      'ÁREA DE LAZER — EXTERNA',
      'ÁREA DE LAZER — COBERTURA',
    ]);
    expect([...labels(moved, 'garages'), ...labels(moved, 'floors')]).toEqual(before);
    expect(sectionNumber(moved, 'leisure', 0)).toBeNull();
  });

  it('refuses moves outside the section and explains why', () => {
    const s = build(1, 1);
    expect(moveInSection(s, 'garages', 0, 1)).toBeNull();
    expect(moveInSection(s, 'floors', 0, -1)).toBeNull();
    expect(crossSectionProblem('garage')).toBe('admin.structure.errorOwnSection');
    expect(crossSectionProblem('floor')).toBe('admin.structure.errorOwnSection');
    expect(crossSectionProblem('leisure')).toBe('admin.structure.errorOwnSection');
    expect(crossSectionProblem('ground')).toBe('admin.structure.errorGroundFixed');
  });

  it('detects misplaced cards and unnamed leisure areas', () => {
    const s = build(1, 1, ['X']);
    expect(structureProblem({ ...s, floors: [...s.floors, s.garages[0]!] })).toBe(
      'admin.structure.errorGarageAbove',
    );
    expect(structureProblem({ ...s, garages: [...s.garages, s.floors[0]!] })).toBe(
      'admin.structure.errorFloorBelow',
    );
    expect(structureProblem({ ...s, floors: [...s.floors, s.leisure[0]!] })).toBe(
      'admin.structure.errorLeisureSection',
    );
    const blank = build(0, 0, ['   ']);
    expect(structureProblem(blank)).toBe('admin.structure.errorLeisureName');
  });

  it('builds the payload: vertical stack top → bottom, then leisure areas in order', () => {
    const s = build(2, 2, ['A', 'B']);
    expect(structurePayload(s).map((p) => `${p.kind}${'name' in p ? `:${p.name}` : ''}`)).toEqual([
      'floor',
      'floor',
      'ground',
      'garage',
      'garage',
      'leisure:A',
      'leisure:B',
    ]);
    // Exactly the display order: top floor first, deepest garage last.
    const payload = structurePayload(s);
    expect(payload[0]).toMatchObject({ id: s.floors[0]!.id });
    expect(payload[4]).toMatchObject({ id: s.garages[1]!.id });
  });

  it('reads saved rows back into sections', () => {
    const s = fromRows([
      { id: 'g', kind: 'ground', name: null, position: 0, sort_order: null },
      { id: 'f2', kind: 'floor', name: null, position: 2, sort_order: null },
      { id: 'f1', kind: 'floor', name: null, position: 1, sort_order: null },
      { id: 'p1', kind: 'garage', name: null, position: -1, sort_order: null },
      { id: 'p2', kind: 'garage', name: null, position: -2, sort_order: null },
      { id: 'l2', kind: 'leisure', name: 'EXTERNA', position: null, sort_order: 2 },
      { id: 'l1', kind: 'leisure', name: 'COBERTURA', position: null, sort_order: 1 },
    ]);
    expect(s.ground.id).toBe('g');
    expect(s.floors.map((l) => l.id)).toEqual(['f2', 'f1']);
    expect(s.garages.map((l) => l.id)).toEqual(['p1', 'p2']);
    expect(s.leisure.map((l) => l.id)).toEqual(['l1', 'l2']);
  });

  it('orders levels for selects like the editor', () => {
    const rows = [
      { kind: 'leisure' as const, position: null, sort_order: 1 },
      { kind: 'floor' as const, position: 1, sort_order: null },
      { kind: 'ground' as const, position: 0, sort_order: null },
      { kind: 'garage' as const, position: -1, sort_order: null },
    ];
    expect(
      [...rows].sort((a, b) => levelDisplayRank(a) - levelDisplayRank(b)).map((r) => r.kind),
    ).toEqual(['floor', 'ground', 'garage', 'leisure']);
  });
});

describe('location labels', () => {
  it('always shows the parent with the child', () => {
    expect(locationLabel(t, { kind: 'ground', number: null, name: null }, 'HALL')).toBe(
      'TÉRREO → HALL',
    );
    expect(locationLabel(t, { kind: 'garage', number: -1, name: null }, 'CIRCULAÇÃO')).toBe(
      'GARAGEM -1 → CIRCULAÇÃO',
    );
    expect(
      locationLabel(
        t,
        { kind: 'leisure', number: null, name: 'ÁREA DE LAZER — COBERTURA' },
        'PISCINA',
      ),
    ).toBe('ÁREA DE LAZER — COBERTURA → PISCINA');
  });

  it('distinguishes the original and current location of an occurrence', () => {
    const loc: OccurrenceLocation = {
      occurrence_id: 'o',
      original_environment_name: 'HALL',
      original_level_kind: 'floor',
      original_level_number: 7,
      original_level_name: null,
      current_environment_name: 'HALL',
      current_environment_active: true,
      current_level_kind: 'floor',
      current_level_number: 6,
      current_level_name: null,
      location_changed: true,
    };
    expect(resolveLocation(t, loc)).toEqual({
      original: '7º ANDAR → HALL',
      current: '6º ANDAR → HALL',
      changed: true,
      inactive: false,
    });
    expect(
      resolveLocation(t, { ...loc, current_level_kind: null, current_level_number: null }).current,
    ).toBe('HALL (nível removido)');
  });
});

describe('section layout (sections above or below TÉRREO)', () => {
  const labels = (s: Structure) =>
    s.layout.flatMap((id) =>
      id === 'ground'
        ? ['TÉRREO']
        : s[id].map((l, i) => levelLabel(t, l.kind, sectionNumber(s, id, i), l.name || null)),
    );
  const keys = (s: Structure, section: Section) => s[section].map((l) => l.key);
  const vertical = (s: Structure) =>
    structurePayload(s)
      .filter((p) => p.kind !== 'leisure')
      .map((p) => p.kind);

  it('starts with the real building, top to bottom: floors, TÉRREO, garages', () => {
    const s = build(2, 2, ['PISCINA']);
    expect(s.layout).toEqual(['floors', 'ground', 'garages', 'leisure']);
    expect(labels(s)).toEqual([
      '2º ANDAR',
      '1º ANDAR',
      'TÉRREO',
      'GARAGEM -1',
      'GARAGEM -2',
      'PISCINA',
    ]);
    expect(layoutPayload(s)).toEqual(['floor', 'ground', 'garage', 'leisure']);
  });

  it('moves whole sections around TÉRREO; numbers follow the position, categories never change', () => {
    let s = build(2, 3, ['PISCINA']);
    const garageKeys = keys(s, 'garages');
    // Garages moved to the top of the building: same cards, same top-to-bottom order, still
    // garages, now numbered positively among the garages only (BR-108: floors keep 1, 2, 3).
    s = moveSection(s, 'garages', 0)!;
    expect(s.layout).toEqual(['garages', 'floors', 'ground', 'leisure']);
    expect(labels(s)).toEqual([
      'GARAGEM 2',
      'GARAGEM 1',
      '3º ANDAR',
      '2º ANDAR',
      '1º ANDAR',
      'TÉRREO',
      'PISCINA',
    ]);
    expect(keys(s, 'garages')).toEqual(garageKeys);
    expect(s.garages.every((l) => l.kind === 'garage')).toBe(true);
    expect(structureProblem(s)).toBeNull();
    // Back below TÉRREO: negative again.
    s = moveSection(s, 'garages', 2)!;
    expect(labels(s)).toEqual([
      '3º ANDAR',
      '2º ANDAR',
      '1º ANDAR',
      'TÉRREO',
      'GARAGEM -1',
      'GARAGEM -2',
      'PISCINA',
    ]);
    // Floors below TÉRREO: still floors, numbered -1, -2, -3 by position (1º, 2º, 3º SUBSOLO).
    s = moveSection(s, 'floors', 2)!;
    expect(s.layout).toEqual(['ground', 'garages', 'floors', 'leisure']);
    expect(labels(s).slice(0, 6)).toEqual([
      'TÉRREO',
      'GARAGEM -1',
      'GARAGEM -2',
      '1º SUBSOLO',
      '2º SUBSOLO',
      '3º SUBSOLO',
    ]);
    expect(s.floors.every((l) => l.kind === 'floor')).toBe(true);
    // Leisure above everything: never numbered.
    s = moveSection(s, 'leisure', 0)!;
    expect(labels(s)[0]).toBe('PISCINA');
    expect(moveSection(s, 'leisure', 4)).toBeNull();
    expect(moveSection(s, 'leisure', -1)).toBeNull();
  });

  it('keeps numbers sequential on each side of TÉRREO after repeated reorders, in any layout', () => {
    let s = build(3, 4);
    for (const to of [0, 3, 1, 2, 0, 3]) {
      s = moveSection(s, 'floors', to)!;
      s = moveSection(s, 'garages', (to + 2) % 4)!;
      s = moveInSection(s, 'floors', 0, 3)!;
      s = moveInSection(s, 'garages', 2, 0)!;
      // Per kind, in display order: n … 2, 1 above TÉRREO, then -1, -2 … below it (BR-108).
      let total = 0;
      for (const kind of ['floor', 'garage'] as const) {
        const cards = s.layout.flatMap((id) =>
          id === 'ground'
            ? [0]
            : s[id].flatMap((l, i) => (l.kind === kind ? [sectionNumber(s, id, i)] : [])),
        );
        const g = cards.indexOf(0);
        const above = cards.slice(0, g);
        const below = cards.slice(g + 1);
        expect(above).toEqual(above.map((_, i) => above.length - i));
        expect(below).toEqual(below.map((_, i) => -(i + 1)));
        total += above.length + below.length;
      }
      expect(total).toBe(7);
      // The payload is exactly the display order.
      expect(vertical(s)).toEqual(
        s.layout.flatMap((id) =>
          id === 'ground' ? ['ground'] : id === 'leisure' ? [] : s[id].map((l) => l.kind),
        ),
      );
      expect(structureProblem(s)).toBeNull();
    }
  });

  it('numbers floors from 1 above TÉRREO whatever garages lie between (BR-108)', () => {
    // Production case: floors, then a garage section, then TÉRREO.
    let s = build(1, 3);
    s = moveSection(s, 'garages', 1)!; // floors, garages, ground, leisure
    expect(s.layout).toEqual(['floors', 'garages', 'ground', 'leisure']);
    expect(labels(s).slice(0, 5)).toEqual([
      '3º ANDAR',
      '2º ANDAR',
      '1º ANDAR',
      'GARAGEM 1',
      'TÉRREO',
    ]);
    // Several garages below, several floors above.
    let b = build(3, 2);
    expect(labels(b)).toEqual([
      '2º ANDAR',
      '1º ANDAR',
      'TÉRREO',
      'GARAGEM -1',
      'GARAGEM -2',
      'GARAGEM -3',
    ]);
    // Floors moved below TÉRREO and back: SUBSOLO, then ANDAR again.
    b = moveSection(b, 'floors', 2)!;
    expect(labels(b)).toEqual([
      'TÉRREO',
      'GARAGEM -1',
      'GARAGEM -2',
      'GARAGEM -3',
      '1º SUBSOLO',
      '2º SUBSOLO',
    ]);
    b = moveSection(b, 'floors', 0)!;
    expect(labels(b).slice(0, 3)).toEqual(['2º ANDAR', '1º ANDAR', 'TÉRREO']);
  });

  it('reordering inside a section renumbers it; the payload follows the display order', () => {
    let s = build(0, 3); // 3º, 2º, 1º, TÉRREO
    const top = keys(s, 'floors')[0]!;
    s = moveInSection(s, 'floors', 0, 2)!; // the former 3º is now next to TÉRREO
    expect(labels(s).slice(0, 4)).toEqual(['3º ANDAR', '2º ANDAR', '1º ANDAR', 'TÉRREO']);
    expect(s.floors[2]!.key).toBe(top);
    expect(structurePayload(s)[2]!.id).toBe(s.floors[2]!.id);
    expect(structurePayload(s)[3]!.kind).toBe('ground');
  });

  it('adds new floors and garages farthest from TÉRREO on either side', () => {
    let s = build(1, 1);
    s = addLevel(s, 'floor');
    expect(labels(s).slice(0, 2)).toEqual(['2º ANDAR', '1º ANDAR']);
    s = moveSection(s, 'garages', 0)!; // garages, floors, ground, leisure
    s = addLevel(s, 'garage');
    expect(labels(s).slice(0, 2)).toEqual(['GARAGEM 2', 'GARAGEM 1']);
  });

  it('loads saved levels exactly in the saved top-to-bottom order, and refuses an invalid layout', () => {
    const rows = [
      { id: 'g', kind: 'ground' as const, name: null, position: 0, sort_order: null },
      { id: 'f1', kind: 'floor' as const, name: null, position: 1, sort_order: null },
      { id: 'f2', kind: 'floor' as const, name: null, position: 2, sort_order: null },
      { id: 'b1', kind: 'garage' as const, name: null, position: -1, sort_order: null },
      { id: 'b2', kind: 'garage' as const, name: null, position: -2, sort_order: null },
    ];
    const s = fromRows(rows, ['floor', 'ground', 'garage', 'leisure']);
    expect(s.floors.map((l) => l.id)).toEqual(['f2', 'f1']);
    expect(s.garages.map((l) => l.id)).toEqual(['b1', 'b2']);
    expect(labels(s)).toEqual(['2º ANDAR', '1º ANDAR', 'TÉRREO', 'GARAGEM -1', 'GARAGEM -2']);
    expect(parseLayout(['floor', 'ground', 'garage'])).toEqual([
      'floors',
      'ground',
      'garages',
      'leisure',
    ]);
    expect(parseLayout(['floor', 'ground', 'floor', 'leisure'])[0]).toBe('floors');
    expect(fromRows(rows, null).layout).toEqual(['floors', 'ground', 'garages', 'leisure']);
    // Lists and selects use the same order as the editor.
    const order = [...rows]
      .sort(
        (a, b) =>
          levelDisplayRank(a, ['floor', 'ground', 'garage', 'leisure']) -
          levelDisplayRank(b, ['floor', 'ground', 'garage', 'leisure']),
      )
      .map((r) => r.id);
    expect(order).toEqual(['f2', 'f1', 'g', 'b1', 'b2']);
  });

  it('round-trips a garage section saved above TÉRREO (save → reload → same order)', () => {
    let s = build(2, 2);
    s = moveSection(s, 'garages', 0)!;
    // Simulate the database: each payload entry gets position = its place relative to TÉRREO.
    const shown = s.layout.flatMap((id) =>
      id === 'ground' ? [s.ground] : id === 'leisure' ? [] : s[id],
    );
    const vertical = structurePayload(s).filter((p) => p.kind !== 'leisure');
    expect(vertical.map((p) => p.kind)).toEqual(shown.map((c) => c.kind));
    const g = shown.indexOf(s.ground);
    const rows = shown.map((c, i) => ({
      id: c.key,
      kind: c.kind,
      name: null,
      position: g - i,
      sort_order: null,
    }));
    const reloaded = fromRows(rows, layoutPayload(s));
    expect(labels(reloaded)).toEqual(labels(s));
    expect(labels(reloaded)).toEqual(['GARAGEM 2', 'GARAGEM 1', '2º ANDAR', '1º ANDAR', 'TÉRREO']);
    expect(reloaded.garages.map((l) => l.id)).toEqual(s.garages.map((l) => l.key));
    const order = [...rows]
      .sort((a, b) => levelDisplayRank(a, layoutPayload(s)) - levelDisplayRank(b, layoutPayload(s)))
      .map((r) => r.id);
    expect(order).toEqual(
      reloaded.layout.flatMap((id) =>
        id === 'ground'
          ? [reloaded.ground.id]
          : id === 'leisure'
            ? []
            : reloaded[id].map((l) => l.id),
      ),
    );
  });
});
