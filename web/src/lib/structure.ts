import type { MessageKey } from '../i18n/translate';

/**
 * Condominium building structure (docs/CONDOMINIUM_MANAGEMENT.md § 2). Mirrors the rules of
 * migrations 20261209100000 and 20261213100000 (the database is authoritative and re-checks
 * everything):
 *   - exactly one TÉRREO, never moved, duplicated or removed; it is level 0, the reference;
 *   - everything is shown in the building's real vertical order, TOP OF THE SCREEN FIRST:
 *     what is above TÉRREO, then TÉRREO, then what is below it (default: floors, TÉRREO,
 *     garages, then the leisure areas);
 *   - floors and garages are numbered by their ACTUAL position: positive (1, 2, …) counted
 *     upward from TÉRREO, negative (-1, -2, …) counted downward, gap-free and without
 *     duplicates. The category never changes; only the number follows the position, so a
 *     garage section moved above TÉRREO is still garages, numbered 1, 2, …;
 *   - leisure areas are independent levels with their own name and order; they never take a
 *     number and never change floor or garage numbers.
 *
 * The editor shows four sections whose order (`layout`) the administrator chooses freely by
 * dragging whole sections, above or below TÉRREO. Every list is in DISPLAY order (top of the
 * screen first) and is rendered as is: nothing is reversed when loading, moving, saving or
 * rendering. A card never leaves its own section (its category).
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
export const DEFAULT_LAYOUT: readonly SectionId[] = ['floors', 'ground', 'garages', 'leisure'];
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

/** Floors and garages of the blocks `ids`, in display order (top of the screen first). */
function numberedCards(structure: Structure, ids: readonly SectionId[]): StructureLevel[] {
  return ids.flatMap((id) => (id === 'floors' || id === 'garages' ? structure[id] : []));
}

/**
 * Signed number of every floor and garage by its actual place on the screen (BR-108).
 * TÉRREO is 0. Floors and garages are numbered separately: the floors above TÉRREO are 1, 2, …
 * counted upward from it whatever garages lie between (the garages above are GARAGEM 1, 2, …);
 * below TÉRREO each kind is -1, -2, … counted downward (floors: 1º SUBSOLO, 2º SUBSOLO, …;
 * garages: GARAGEM -1, -2, …). Mirrors the database view condominium_level_labels.
 */
export function verticalNumbers(structure: Structure): Map<string, number> {
  const g = structure.layout.indexOf('ground');
  const numbers = new Map<string, number>();
  const above = numberedCards(structure, structure.layout.slice(0, g)).reverse();
  const below = numberedCards(structure, structure.layout.slice(g + 1));
  for (const kind of ['floor', 'garage'] as const) {
    above.filter((l) => l.kind === kind).forEach((l, i) => numbers.set(l.key, i + 1));
    below.filter((l) => l.kind === kind).forEach((l, i) => numbers.set(l.key, -(i + 1)));
  }
  return numbers;
}

/**
 * Automatic name of a floor's or garage's default environment for its signed number
 * ("Andar 2", "Subsolo 1", "Estacionamento G1"). Mirrors private.default_environment_name,
 * which renames auto-named defaults (auto_name) when the structure is saved; null for other
 * kinds (their default keeps its name) or a level without a number.
 */
export function defaultEnvironmentName(kind: LevelKind, number: number | null): string | null {
  if (number === null) return null;
  if (kind === 'floor') return number < 0 ? `Subsolo ${Math.abs(number)}` : `Andar ${number}`;
  if (kind === 'garage') return `Estacionamento G${Math.abs(number)}`;
  return null;
}

/** Number of the card at display index `i` of a section (null for leisure areas). */
export function sectionNumber(structure: Structure, section: Section, i: number): number | null {
  if (section === 'leisure') return null;
  const card = structure[section][i];
  return card ? (verticalNumbers(structure).get(card.key) ?? null) : null;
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
 * never moves; the other sections may go above or below it). The section keeps its cards in
 * the same top-to-bottom order; numbers follow the new position. Out-of-range targets are
 * refused.
 */
export function moveSection(structure: Structure, section: Section, to: number): Structure | null {
  const from = structure.layout.indexOf(section);
  if (from < 0 || to < 0 || to >= structure.layout.length) return null;
  return { ...structure, layout: moveItem(structure.layout, from, to) };
}

/**
 * Adds a card at the far end of its section, away from TÉRREO (on top of a section above
 * TÉRREO, at the bottom of a section below it); a leisure area goes last, with a default name
 * the administrator can change.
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
 * Levels payload for admin_save_condominium_layout / admin_create_condominium: the floors,
 * garages and TÉRREO exactly as shown, TOP TO BOTTOM (the database gives each its signed
 * position from that order), then the leisure areas in their order.
 */
export function structurePayload(structure: Structure) {
  const vertical = structure.layout.flatMap((id) =>
    id === 'ground' ? [structure.ground] : numberedCards(structure, [id]),
  );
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
  if (kind === 'floor' && number !== null && number < 0) {
    return t('structure.basement', { n: Math.abs(number) });
  }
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
  // Top of the screen first: highest position first; leisure areas in their own order.
  const topDown = (kind: LevelKind) =>
    rows
      .filter((r) => r.kind === kind)
      .sort((a, b) => (b.position ?? 0) - (a.position ?? 0))
      .map(card);
  return {
    ground: ground ? card(ground) : initialStructure().ground,
    garages: topDown('garage'),
    floors: topDown('floor'),
    leisure: rows
      .filter((r) => r.kind === 'leisure')
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map(card),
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
  const within = l.kind === 'leisure' ? (l.sort_order ?? 0) : -(l.position ?? 0);
  return layout.indexOf(KIND_SECTION[l.kind]) * 1_000_000 + within;
}
