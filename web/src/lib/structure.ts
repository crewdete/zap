import type { MessageKey } from '../i18n/translate';

/**
 * Condominium building structure (docs/CONDOMINIUM_MANAGEMENT.md § 2). Mirrors the rules of
 * migration 20261209100000 (the database is authoritative and re-checks everything):
 *   - exactly one TÉRREO, never moved, duplicated or removed;
 *   - every garage BELOW TÉRREO, numbered GARAGEM -1, -2, … downward (never positive);
 *   - every floor ABOVE TÉRREO, numbered 1º, 2º, … upward, gap-free;
 *   - leisure areas are independent levels with their own name and order; they never take a
 *     number and reordering them never changes floor or garage numbers.
 *
 * The editor keeps one list per section, in DISPLAY order (top of the screen first), as the
 * owner specified: garages GARAGEM -N … GARAGEM -1, then TÉRREO, then floors 1º … nº, then
 * the leisure areas. A card can only move inside its own section.
 */

export type LevelKind = 'ground' | 'floor' | 'garage' | 'leisure';
export type Section = 'garages' | 'floors' | 'leisure';

export interface StructureLevel {
  /** Stable key for rendering and dragging (the id for saved levels). */
  key: string;
  id: string | null;
  kind: LevelKind;
  /** Leisure areas only. */
  name: string;
}

export interface Structure {
  ground: StructureLevel;
  /** Display order: deepest first (GARAGEM -N … GARAGEM -1). */
  garages: StructureLevel[];
  /** Display order: 1º ANDAR first, top floor last. */
  floors: StructureLevel[];
  /** Their own order. */
  leisure: StructureLevel[];
}

export const SECTIONS: readonly Section[] = ['garages', 'floors', 'leisure'];
export const SECTION_KIND: Record<Section, Exclude<LevelKind, 'ground'>> = {
  garages: 'garage',
  floors: 'floor',
  leisure: 'leisure',
};

export const LEISURE_NAME_MAX = 60;

let seq = 0;
export function newKey(): string {
  seq += 1;
  return `new-${Date.now().toString(36)}-${seq}`;
}

export function initialStructure(): Structure {
  return {
    ground: { key: newKey(), id: null, kind: 'ground', name: '' },
    garages: [],
    floors: [],
    leisure: [],
  };
}

/** Number of the card at display index `i` of a section (null for leisure areas). */
export function sectionNumber(structure: Structure, section: Section, i: number): number | null {
  if (section === 'floors') return i + 1;
  if (section === 'garages') return -(structure.garages.length - i);
  return null;
}

export type StructureProblem =
  | 'admin.structure.errorGround'
  | 'admin.structure.errorFloorBelow'
  | 'admin.structure.errorGarageAbove'
  | 'admin.structure.errorLeisureSection'
  | 'admin.structure.errorLeisureName';

/** First rule the structure breaks, or null when it is valid. */
export function structureProblem(structure: Structure): StructureProblem | null {
  if (structure.ground.kind !== 'ground') return 'admin.structure.errorGround';
  if (structure.garages.some((l) => l.kind !== 'garage')) {
    return structure.garages.some((l) => l.kind === 'floor')
      ? 'admin.structure.errorFloorBelow'
      : 'admin.structure.errorLeisureSection';
  }
  if (structure.floors.some((l) => l.kind !== 'floor')) {
    return structure.floors.some((l) => l.kind === 'garage')
      ? 'admin.structure.errorGarageAbove'
      : 'admin.structure.errorLeisureSection';
  }
  if (structure.leisure.some((l) => l.kind !== 'leisure'))
    return 'admin.structure.errorLeisureSection';
  if (structure.leisure.some((l) => !l.name.trim() || l.name.trim().length > LEISURE_NAME_MAX)) {
    return 'admin.structure.errorLeisureName';
  }
  return null;
}

/** Why a card of `kind` may not leave its own section (always refused). */
export function crossSectionProblem(
  kind: LevelKind,
): StructureProblem | 'admin.structure.errorGroundFixed' {
  if (kind === 'garage') return 'admin.structure.errorGarageAbove';
  if (kind === 'floor') return 'admin.structure.errorFloorBelow';
  if (kind === 'leisure') return 'admin.structure.errorLeisureSection';
  return 'admin.structure.errorGroundFixed';
}

/** The list with the card at `from` moved to final index `to`. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** The structure with a card moved inside its section. Out-of-range targets are refused. */
export function moveInSection(
  structure: Structure,
  section: Section,
  from: number,
  to: number,
): Structure | null {
  const list = structure[section];
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return null;
  return { ...structure, [section]: moveItem(list, from, to) };
}

/**
 * Adds a card where it is always valid:
 *  - garage: the new deepest garage (GARAGEM -N-1), existing numbers unchanged;
 *  - floor: the new top floor;
 *  - leisure area: last, with a default name the administrator can change.
 */
export function addLevel(
  structure: Structure,
  kind: Exclude<LevelKind, 'ground'>,
  defaultLeisureName = '',
): Structure {
  const card: StructureLevel = {
    key: newKey(),
    id: null,
    kind,
    name: kind === 'leisure' ? defaultLeisureName : '',
  };
  if (kind === 'garage') return { ...structure, garages: [card, ...structure.garages] };
  if (kind === 'floor') return { ...structure, floors: [...structure.floors, card] };
  return { ...structure, leisure: [...structure.leisure, card] };
}

export function removeLevel(structure: Structure, section: Section, i: number): Structure {
  return { ...structure, [section]: structure[section].filter((_, j) => j !== i) };
}

export function renameLeisure(structure: Structure, i: number, name: string): Structure {
  return {
    ...structure,
    leisure: structure.leisure.map((l, j) => (j === i ? { ...l, name } : l)),
  };
}

export function levelCounts(structure: Structure) {
  return {
    floors: structure.floors.length,
    garages: structure.garages.length,
    leisure: structure.leisure.length,
  };
}

/**
 * Payload for admin_save_condominium_structure / admin_create_condominium: the vertical stack
 * from TOP to BOTTOM (top floor … 1º, TÉRREO, GARAGEM -1 … -N), then the leisure areas in
 * their order (their array position only sets the leisure order).
 */
export function structurePayload(structure: Structure) {
  const vertical = [
    ...[...structure.floors].reverse(),
    structure.ground,
    ...[...structure.garages].reverse(),
  ];
  return [
    ...vertical.map((l) => ({ id: l.id, kind: l.kind })),
    ...structure.leisure.map((l) => ({ id: l.id, kind: l.kind, name: l.name.trim() })),
  ];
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

export interface LevelRow {
  id: string;
  kind: LevelKind;
  name: string | null;
  position: number | null;
  sort_order: number | null;
}

/** Saved levels (from condominium_level_labels) as the editor's sections. */
export function fromRows(rows: readonly LevelRow[]): Structure {
  const card = (r: LevelRow): StructureLevel => ({
    key: r.id,
    id: r.id,
    kind: r.kind,
    name: r.name ?? '',
  });
  const ground = rows.find((r) => r.kind === 'ground');
  const by = (kind: LevelKind, key: 'position' | 'sort_order') =>
    rows
      .filter((r) => r.kind === kind)
      .sort((a, b) => (a[key] ?? 0) - (b[key] ?? 0))
      .map(card);
  return {
    ground: ground ? card(ground) : initialStructure().ground,
    garages: by('garage', 'position'),
    floors: by('floor', 'position'),
    leisure: by('leisure', 'sort_order'),
  };
}

/**
 * Display order of saved levels for lists and selects (same as the editor): garages from the
 * deepest, TÉRREO, floors upward, then leisure areas in their order.
 */
export function levelDisplayRank(l: {
  kind: LevelKind;
  position: number | null;
  sort_order: number | null;
}): number {
  if (l.kind === 'leisure') return 1_000_000 + (l.sort_order ?? 0);
  return l.position ?? 0;
}
