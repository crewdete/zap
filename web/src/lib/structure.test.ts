import { describe, expect, it } from 'vitest';
import {
  addLevel,
  crossSectionProblem,
  fromRows,
  initialStructure,
  levelDisplayRank,
  levelLabel,
  moveInSection,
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

  it('numbers garages -N … -1 (display order) and floors 1º … nº; never a positive garage', () => {
    const s = build(3, 4);
    expect(labels(s, 'garages')).toEqual(['GARAGEM -3', 'GARAGEM -2', 'GARAGEM -1']);
    expect(labels(s, 'floors')).toEqual(['1º ANDAR', '2º ANDAR', '3º ANDAR', '4º ANDAR']);
    expect(s.garages.every((_, i) => (sectionNumber(s, 'garages', i) ?? 0) < 0)).toBe(true);
  });

  it('adds a garage as the new deepest level without renumbering the others', () => {
    const s = build(2, 0);
    const keyOfMinus1 = s.garages[1]!.key;
    const next = addLevel(s, 'garage');
    expect(labels(next, 'garages')).toEqual(['GARAGEM -3', 'GARAGEM -2', 'GARAGEM -1']);
    expect(next.garages[2]!.key).toBe(keyOfMinus1);
  });

  it('renumbers after reordering floors and garages', () => {
    const s = build(2, 3);
    const top = s.floors[2]!.key;
    const moved = moveInSection(s, 'floors', 2, 0)!;
    expect(moved.floors[0]!.key).toBe(top); // the former 3º ANDAR is now 1º ANDAR
    expect(labels(moved, 'floors')).toEqual(['1º ANDAR', '2º ANDAR', '3º ANDAR']);
    const deepest = s.garages[0]!.key;
    const g = moveInSection(s, 'garages', 0, 1)!;
    expect(g.garages[1]!.key).toBe(deepest); // the former GARAGEM -2 is now GARAGEM -1
  });

  it('renumbers without gaps after removing a floor', () => {
    const s = build(0, 3);
    const third = s.floors[2]!.key;
    const next = removeLevel(s, 'floors', 1);
    expect(labels(next, 'floors')).toEqual(['1º ANDAR', '2º ANDAR']);
    expect(next.floors[1]!.key).toBe(third); // former 3º is now 2º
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
    expect(crossSectionProblem('garage')).toBe('admin.structure.errorGarageAbove');
    expect(crossSectionProblem('floor')).toBe('admin.structure.errorFloorBelow');
    expect(crossSectionProblem('leisure')).toBe('admin.structure.errorLeisureSection');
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
    // Top floor first, deepest garage last.
    const payload = structurePayload(s);
    expect(payload[0]).toMatchObject({ id: s.floors[1]!.id });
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
    expect(s.garages.map((l) => l.id)).toEqual(['p2', 'p1']);
    expect(s.floors.map((l) => l.id)).toEqual(['f1', 'f2']);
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
    ).toEqual(['garage', 'ground', 'floor', 'leisure']);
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
