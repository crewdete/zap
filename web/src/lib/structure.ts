import type { MessageKey } from '../i18n/translate';

/**
 * Condominium building structure (docs/CONDOMINIUM_MANAGEMENT.md § 2). Mirrors the rules of
 * migrations 20261209100000 and 20261213100000 (the database is authoritative and re-checks
 * everything):
 *   - exactly one TÉRREO, never moved, duplicated or removed;
 *   - floors are numbered 1º, 2º, … and garages GARAGEM -1, -2, … counted OUTWARD from TÉRREO
 *     (the reference point), gap-free and without duplicates;
 *   - leisure areas are independent levels with their own name and order; they never take a
 *     number and reordering them never changes floor or garage numbers.
 *
 * The editor shows four sections whose order (`layout`) the administrator chooses freely by
 * dragging whole sections, above or below TÉRREO. Each section keeps its cards in DISPLAY
 * order (top of the screen first): a numbered section placed before TÉRREO lists its cards
 * inward (… 2º, 1º | GARAGEM -2, -1), one placed after TÉRREO lists them outward (1º, 2º … |
 * GARAGEM -1, -2 …). Moving a whole section across TÉRREO therefore never renumbers anything;
 * reordering cards inside a section renumbers them. A card never leaves its own section.
 */

export type LevelKind = 'ground' | 'floor' | 'garage' | 'leisure';
export type Section = 'garages' | 'floors' | 'leisure';
/** A block of the layout: the three sections plus the fixed TÉRREO. */
export type SectionId = Section | 'ground';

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
  /** Display order (top of the screen first). */
  garages: StructureLevel[];
  /** Display order (top of the screen first). */
  floors: StructureLevel[];
  /** Their own order. */
  leisure: StructureLevel[];
  /** Order of the four blocks, top of the screen first. */
  layout: SectionId[];
}

export const SECTIONS: readonly Section[] = ['garages', 'floors', 'leisure'];
export const DEFAULT_LAYOUT: readonly SectionId[] = ['garages', 'ground', 'floors', 'leisure'];
export const SECTION_KIND: Record<SectionId, LevelKind> = {
  garages: 'garage',
  ground: 'ground',
  floors: 'floor',
  leisure: 'leisure',
};
const KIND_SECTION: Record<LevelKind, SectionId> = {
  garage: 'garages',
  ground: 'ground',
  floor: 'floors',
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
    layout: [...DEFAULT_LAYOUT],
  };
}

/** Layout from the database (level kinds); anything invalid falls back to the default. */
export function parseLayout(kinds: readonly string[] | null | undefined): SectionId[] {
  const ids = (kinds ?? []).map((k) => KIND_SECTION[k as LevelKind]);
  const valid =
    ids.length === 4 && DEFAULT_LAYOUT.every((id) => ids.includes(id)) && new Set(ids).size === 4;
  return valid ? ids : [...DEFAULT_LAYOUT];
}

/** Layout for admin_save_condominium_layout / admin_create_condominium (level kinds). */
export function layoutPayload(structure: Structure): LevelKind[] {
  return structure.layout.map((id) => SECTION_KIND[id]);
}

/** True when the section is shown above TÉRREO. */
export function beforeGround(layout: readonly SectionId[], section: SectionId): boolean {
  return layout.indexOf(section) < layout.indexOf('ground');
}

/** Number of the card at display index `i` of a section (null for leisure areas). */
export function sectionNumber(structure: Structure, section: Section, i: number): number | null {
  if (section === 'leisure') return null;
  const n = structure[section].length;
  const distance = beforeGround(structure.layout, section) ? n - i : i + 1;
  return section === 'floors' ? distance : -distance;
}

export type StructureProblem =
  | 'admin.structure.errorGround'
  | 'admin.structure.errorFloorBelow'
  | 'admin.structure.errorGarageAbove'
  | 'admin.structure.errorLeisureSection'
  | 'admin.structure.errorLeisureName'
  | 'admin.structure.errorLayout';

/** First rule the structure breaks, or null when it is valid. */
export function structureProblem(structure: Structure): StructureProblem | null {
  if (structure.ground.kind !== 'ground') return 'admin.structure.errorGround';
  if (parseLayout(layoutPayload(structure)).join() !== structure.layout.join()) {
    return 'admin.structure.errorLayout';
  }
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
): 'admin.structure.errorOwnSection' | 'admin.structure.errorGroundFixed' {
  return kind === 'ground' ? 'admin.structure.errorGroundFixed' : 'admin.structure.errorOwnSection';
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
 * The structure with a whole section moved to block index `to` of the layout (TÉRREO itself
 * never moves; the other sections may go above or below it). A numbered section that crosses
 * TÉRREO is mirrored so that every level keeps its number. Out-of-range targets are refused.
 */
export function moveSection(structure: Structure, section: Section, to: number): Structure | null {
  const from = structure.layout.indexOf(section);
  if (from < 0 || to < 0 || to >= structure.layout.length) return null;
  const layout = moveItem(structure.layout, from, to);
  const next: Structure = { ...structure, layout };
  for (const s of ['garages', 'floors'] as const) {
    if (beforeGround(structure.layout, s) !== beforeGround(layout, s)) {
      next[s] = [...structure[s]].reverse();
    }
  }
  return next;
}

/**
 * Adds a card where it is always valid:
 *  - garage: the new deepest garage (GARAGEM -N-1), existing numbers unchanged;
 *  - floor: the new top floor, existing numbers unchanged;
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
  if (kind === 'garage' || kind === 'floor') {
    const section = kind === 'garage' ? 'garages' : 'floors';
    const list = structure[section];
    return {
      ...structure,
      [section]: beforeGround(structure.layout, section) ? [card, ...list] : [...list, card],
    };
  }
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
 * Levels payload for admin_save_condominium_layout / admin_create_condominium, in the numbering
 * model whatever the layout: top floor … 1º, TÉRREO, GARAGEM -1 … -N, then the leisure areas in
 * their order (their array position only sets the leisure order).
 */
export function structurePayload(structure: Structure) {
  // Farthest from TÉRREO first for floors (top floor … 1º), nearest first for garages (-1 … -N).
  const outward = (section: 'floors' | 'garages') =>
    beforeGround(structure.layout, section)
      ? [...structure[section]].reverse()
      : [...structure[section]];
  const vertical = [...outward('floors').reverse(), structure.ground, ...outward('garages')];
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

/** Saved levels (from condominium_level_labels) and layout as the editor's sections. */
export function fromRows(
  rows: readonly LevelRow[],
  layoutKinds?: readonly string[] | null,
): Structure {
  const layout = parseLayout(layoutKinds);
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
  // Sorted by position: garages -N … -1 (inward), floors 1º … nº (outward).
  const garages = by('garage', 'position');
  const floors = by('floor', 'position');
  return {
    ground: ground ? card(ground) : initialStructure().ground,
    garages: beforeGround(layout, 'garages') ? garages : garages.reverse(),
    floors: beforeGround(layout, 'floors') ? floors.reverse() : floors,
    leisure: by('leisure', 'sort_order'),
    layout,
  };
}

/**
 * Display order of saved levels for lists and selects, the same as the editor for the
 * condominium's layout (database level kinds; the default layout when omitted).
 */
export function levelDisplayRank(
  l: { kind: LevelKind; position: number | null; sort_order: number | null },
  layoutKinds?: readonly string[] | null,
): number {
  const layout = parseLayout(layoutKinds);
  const section = KIND_SECTION[l.kind];
  const before = beforeGround(layout, section);
  const p = l.position ?? 0;
  const within =
    l.kind === 'leisure'
      ? (l.sort_order ?? 0)
      : l.kind === 'floor'
        ? before
          ? -p
          : p
        : l.kind === 'garage'
          ? before
            ? p
            : -p
          : 0;
  return layout.indexOf(section) * 1_000_000 + within;
}
