import type { MessageKey } from '../i18n/translate';

/**
 * Condominium building structure (docs/CONDOMINIUM_MANAGEMENT.md § 2). Mirrors the rules of
 * migration 20261206100100 (the database is authoritative and re-checks everything):
 *   - exactly one TÉRREO, never moved, duplicated or removed;
 *   - floors only above TÉRREO; numbers 1º, 2º, … upward from TÉRREO;
 *   - garages below or above TÉRREO but never above a floor; GARAGEM 1, 2, … upward and
 *     GARAGEM -1, -2, … downward, counted outward from TÉRREO;
 *   - leisure areas carry their own name and may sit anywhere (except TÉRREO's slot);
 *     they never take a floor or garage number.
 * Lists are ordered from TOP to BOTTOM, like the building on screen.
 */

export type LevelKind = 'ground' | 'floor' | 'garage' | 'leisure';

export interface StructureLevel {
  /** Stable key for rendering and dragging (the id for saved levels). */
  key: string;
  id: string | null;
  kind: LevelKind;
  /** Leisure areas only. */
  name: string;
}

export const LEISURE_NAME_MAX = 60;

let seq = 0;
export function newKey(): string {
  seq += 1;
  return `new-${Date.now().toString(36)}-${seq}`;
}

export function initialStructure(): StructureLevel[] {
  return [{ key: newKey(), id: null, kind: 'ground', name: '' }];
}

/** Position-derived numbers (null for TÉRREO and leisure areas), aligned with `levels`. */
export function levelNumbers(levels: readonly StructureLevel[]): (number | null)[] {
  const g = levels.findIndex((l) => l.kind === 'ground');
  const numbers: (number | null)[] = levels.map(() => null);
  let floor = 0;
  let up = 0;
  for (let i = levels.length - 1; i >= 0; i -= 1) {
    // bottom → top
    if (levels[i]!.kind === 'floor') numbers[i] = ++floor;
    if (levels[i]!.kind === 'garage' && i < g) numbers[i] = ++up;
  }
  let down = 0;
  for (let i = g + 1; i < levels.length; i += 1) {
    if (levels[i]!.kind === 'garage') numbers[i] = -++down;
  }
  return numbers;
}

export type StructureProblem =
  | 'admin.structure.errorGround'
  | 'admin.structure.errorFloorBelow'
  | 'admin.structure.errorGarageAbove'
  | 'admin.structure.errorLeisureName';

/** First rule the structure breaks, or null when it is valid. */
export function structureProblem(levels: readonly StructureLevel[]): StructureProblem | null {
  const grounds = levels.filter((l) => l.kind === 'ground').length;
  if (grounds !== 1) return 'admin.structure.errorGround';
  const g = levels.findIndex((l) => l.kind === 'ground');
  if (levels.some((l, i) => l.kind === 'floor' && i > g)) return 'admin.structure.errorFloorBelow';
  const lowestFloor = levels.reduce((acc, l, i) => (l.kind === 'floor' ? i : acc), -1);
  if (levels.some((l, i) => l.kind === 'garage' && i < lowestFloor)) {
    return 'admin.structure.errorGarageAbove';
  }
  if (
    levels.some(
      (l) => l.kind === 'leisure' && (!l.name.trim() || l.name.trim().length > LEISURE_NAME_MAX),
    )
  ) {
    return 'admin.structure.errorLeisureName';
  }
  return null;
}

/** The list with the card at `from` moved to final index `to`. */
export function moveLevel(levels: readonly StructureLevel[], from: number, to: number) {
  const next = [...levels];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** Placement rule broken by moving `from` → `to` (TÉRREO itself never moves), or null. */
export function moveProblem(
  levels: readonly StructureLevel[],
  from: number,
  to: number,
): StructureProblem | 'admin.structure.errorGroundFixed' | null {
  if (levels[from]?.kind === 'ground') return 'admin.structure.errorGroundFixed';
  if (from === to) return null;
  return structureProblem(moveLevel(levels, from, to));
}

/** Final indexes the card at `from` may be dropped at. */
export function allowedTargets(levels: readonly StructureLevel[], from: number): number[] {
  if (levels[from]?.kind === 'ground') return [];
  return levels.map((_, to) => to).filter((to) => moveProblem(levels, from, to) === null);
}

/**
 * Adds a card where it is always valid:
 *  - floor: directly above the highest floor (or above TÉRREO and upper garages if none);
 *  - garage: at the bottom of the building (deepest level);
 *  - leisure area: at the top, with a default name the administrator can change.
 */
export function addLevel(
  levels: readonly StructureLevel[],
  kind: Exclude<LevelKind, 'ground'>,
  defaultLeisureName = '',
): StructureLevel[] {
  const card: StructureLevel = {
    key: newKey(),
    id: null,
    kind,
    name: kind === 'leisure' ? defaultLeisureName : '',
  };
  const next = [...levels];
  if (kind === 'floor') {
    const topFloor = next.findIndex((l) => l.kind === 'floor');
    if (topFloor >= 0) {
      next.splice(topFloor, 0, card);
    } else {
      const g = next.findIndex((l) => l.kind === 'ground');
      // Above TÉRREO and above any garage that sits above TÉRREO.
      let at = g;
      while (at > 0 && next[at - 1]!.kind === 'garage') at -= 1;
      next.splice(at, 0, card);
    }
  } else if (kind === 'garage') {
    next.push(card);
  } else {
    next.unshift(card);
  }
  return next;
}

/** Payload for admin_save_condominium_structure / admin_create_condominium (top → bottom). */
export function structurePayload(levels: readonly StructureLevel[]) {
  return levels.map((l) => ({
    id: l.id,
    kind: l.kind,
    ...(l.kind === 'leisure' ? { name: l.name.trim() } : {}),
  }));
}

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Display label: "TÉRREO", "3º ANDAR", "GARAGEM -1", or the leisure area's own name. */
export function levelLabel(
  t: Translate,
  kind: LevelKind,
  number: number | null,
  name: string | null,
): string {
  if (kind === 'ground') return t('structure.ground');
  if (kind === 'floor') return t('structure.floor', { n: number ?? 0 });
  if (kind === 'garage') return t('structure.garage', { n: number ?? 0 });
  return (name ?? '').trim() || t('structure.leisureDefault');
}

/** Saved levels (from condominium_level_labels) as editor cards, top → bottom. */
export function fromRows(
  rows: readonly { id: string; kind: LevelKind; name: string | null; position: number }[],
): StructureLevel[] {
  return [...rows]
    .sort((a, b) => b.position - a.position)
    .map((r) => ({ key: r.id, id: r.id, kind: r.kind, name: r.name ?? '' }));
}
