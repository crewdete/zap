import { describe, expect, it } from 'vitest';
import {
  addLevel,
  allowedTargets,
  fromRows,
  initialStructure,
  levelLabel,
  levelNumbers,
  moveLevel,
  moveProblem,
  structurePayload,
  structureProblem,
  type LevelKind,
  type StructureLevel,
} from './structure';

/** Builds a top → bottom structure from kind letters: F floor, G ground, P garage, L leisure. */
function build(spec: string): StructureLevel[] {
  const kinds: Record<string, LevelKind> = { F: 'floor', G: 'ground', P: 'garage', L: 'leisure' };
  return [...spec].map((c, i) => ({
    key: `k${i}`,
    id: null,
    kind: kinds[c]!,
    name: c === 'L' ? 'ÁREA DE LAZER' : '',
  }));
}
const LETTER: Record<LevelKind, string> = { floor: 'F', ground: 'G', garage: 'P', leisure: 'L' };
const kinds = (levels: StructureLevel[]) => levels.map((l) => LETTER[l.kind]).join('');

describe('building structure', () => {
  it('starts with exactly one TÉRREO', () => {
    const s = initialStructure();
    expect(s).toHaveLength(1);
    expect(s[0]!.kind).toBe('ground');
    expect(structureProblem(s)).toBeNull();
  });

  it('numbers floors upward and garages outward from TÉRREO; leisure has no number', () => {
    // L, F3, F2, F1, P2, P1, G, P-1, P-2
    expect(levelNumbers(build('LFFFPPGPP'))).toEqual([null, 3, 2, 1, 2, 1, null, -1, -2]);
    expect(levelNumbers(build('FLFGLP'))).toEqual([2, null, 1, null, null, -1]);
  });

  it('renumbers automatically after a reorder', () => {
    const s = build('FFGPP');
    const moved = moveLevel(s, 0, 1); // swap the two floors
    expect(moved.map((l) => l.key)).toEqual(['k1', 'k0', 'k2', 'k3', 'k4']);
    expect(levelNumbers(moved)).toEqual([2, 1, null, -1, -2]);
  });

  it('enforces every placement rule', () => {
    expect(structureProblem(build('FG'))).toBeNull();
    expect(structureProblem(build('F'))).toBe('admin.structure.errorGround');
    expect(structureProblem(build('GFG'))).toBe('admin.structure.errorGround');
    expect(structureProblem(build('GF'))).toBe('admin.structure.errorFloorBelow');
    expect(structureProblem(build('PFG'))).toBe('admin.structure.errorGarageAbove');
    expect(structureProblem(build('FPG'))).toBeNull();
    expect(structureProblem(build('LFLGLPL'))).toBeNull();
    const blank = build('LG');
    blank[0]!.name = '   ';
    expect(structureProblem(blank)).toBe('admin.structure.errorLeisureName');
    blank[0]!.name = 'x'.repeat(61);
    expect(structureProblem(blank)).toBe('admin.structure.errorLeisureName');
  });

  it('never moves TÉRREO and refuses invalid drops', () => {
    const s = build('FFGP');
    expect(moveProblem(s, 2, 0)).toBe('admin.structure.errorGroundFixed');
    expect(allowedTargets(s, 2)).toEqual([]);
    expect(moveProblem(s, 0, 3)).toBe('admin.structure.errorFloorBelow');
    expect(moveProblem(s, 3, 0)).toBe('admin.structure.errorGarageAbove');
    expect(allowedTargets(s, 0)).toEqual([0, 1]);
    // A garage may go just above TÉRREO (below every floor) or stay below it.
    expect(allowedTargets(s, 3)).toEqual([2, 3]);
    // Leisure areas may go anywhere except TÉRREO's slot is still TÉRREO's.
    const l = build('LFGP');
    expect(allowedTargets(l, 0)).toEqual([0, 1, 2, 3]);
    expect(kinds(moveLevel(l, 0, 3))).toBe('FGPL');
  });

  it('adds cards where they are always valid', () => {
    let s = initialStructure();
    s = addLevel(s, 'garage');
    s = addLevel(s, 'floor');
    s = addLevel(s, 'floor');
    s = addLevel(s, 'leisure', 'ÁREA DE LAZER');
    expect(kinds(s)).toBe('LFFGP');
    expect(structureProblem(s)).toBeNull();
    // With an upper garage and no floors, a new floor goes above the garage.
    const upper = moveLevel(addLevel(initialStructure(), 'garage'), 1, 0);
    expect(kinds(upper)).toBe('PG');
    expect(kinds(addLevel(upper, 'floor'))).toBe('FPG');
    expect(new Set(s.map((l) => l.key)).size).toBe(s.length);
  });

  it('builds the save payload and reads saved rows top → bottom', () => {
    const rows = [
      { id: 'a', kind: 'ground' as const, name: null, position: 0 },
      { id: 'b', kind: 'floor' as const, name: null, position: 1 },
      { id: 'c', kind: 'leisure' as const, name: ' Piscina ', position: 2 },
      { id: 'd', kind: 'garage' as const, name: null, position: -1 },
    ];
    const levels = fromRows(rows);
    expect(levels.map((l) => l.id)).toEqual(['c', 'b', 'a', 'd']);
    expect(structurePayload(levels)).toEqual([
      { id: 'c', kind: 'leisure', name: 'Piscina' },
      { id: 'b', kind: 'floor' },
      { id: 'a', kind: 'ground' },
      { id: 'd', kind: 'garage' },
    ]);
  });

  it('formats labels', () => {
    const t = (key: string, vars?: Record<string, string | number>) =>
      `${key}${vars ? `:${vars.n}` : ''}`;
    expect(levelLabel(t, 'ground', null, null)).toBe('structure.ground');
    expect(levelLabel(t, 'floor', 3, null)).toBe('structure.floor:3');
    expect(levelLabel(t, 'garage', -1, null)).toBe('structure.garage:-1');
    expect(levelLabel(t, 'leisure', null, ' Piscina ')).toBe('Piscina');
    expect(levelLabel(t, 'leisure', null, '')).toBe('structure.leisureDefault');
  });
});
