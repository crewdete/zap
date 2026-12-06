import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { Icon } from '../components/Icon';
import {
  LEISURE_NAME_MAX,
  addLevel,
  crossSectionProblem,
  levelCounts,
  levelLabel,
  moveInSection,
  removeLevel,
  renameLeisure,
  sectionNumber,
  type LevelKind,
  type Section,
  type Structure,
  type StructureLevel,
} from '../lib/structure';

/** A child environment shown nested under its parent level. */
export interface ChildEnvironment {
  id: string;
  name: string;
  is_active: boolean;
}

interface DragState {
  section: Section;
  from: number;
  key: string;
  pointerId: number;
  /** Pointer Y at start, relative to the section list (scroll-safe). */
  startY: number;
  dy: number;
  /** Item centres and edges at start (list-relative), in display order. */
  centres: number[];
  edges: { top: number; bottom: number }[];
  to: number;
  /** The card left its section: the drop will be refused. */
  outside: boolean;
}

const EDGE = 56; // px from the viewport edge that scrolls the page while dragging

/** Direction (in screen terms) in which leaving a section would cross into another one. */
const CROSSING: Record<Section, { up: boolean; down: boolean }> = {
  garages: { up: false, down: true }, // below GARAGEM -1 on screen is TÉRREO
  floors: { up: true, down: false }, // above 1º ANDAR on screen is TÉRREO
  leisure: { up: true, down: false }, // above the first leisure area are the floors
};

const SECTION_TITLE: Record<Section, MessageKey> = {
  garages: 'admin.structure.sectionGarages',
  floors: 'admin.structure.sectionFloors',
  leisure: 'admin.structure.sectionLeisure',
};
const SECTION_EMPTY: Record<Section, MessageKey> = {
  garages: 'admin.structure.emptyGarages',
  floors: 'admin.structure.emptyFloors',
  leisure: 'admin.structure.emptyLeisure',
};

/**
 * Building-structure editor (docs/CONDOMINIUM_MANAGEMENT.md § 2). Four sections, shown in the
 * owner's order: garages (GARAGEM -N … -1, always below TÉRREO), the fixed TÉRREO, floors
 * (1º … nº, always above TÉRREO) and the independent leisure areas. A card is reordered by
 * dragging its grip (mouse, pen or touch), with the arrow buttons or with ↑/↓ on the grip,
 * but only inside its own section: leaving it is shown as invalid and refused on drop.
 * Numbers always follow the position. Optional child environments are listed under each
 * saved level. The database re-checks every rule on save.
 */
export function StructureEditor({
  structure,
  onChange,
  envCounts,
  childrenByLevel,
  childrenLocked = false,
  onAddChild,
  onEditChild,
  disabled = false,
}: {
  structure: Structure;
  onChange: (structure: Structure) => void;
  /** Active environments per saved level id (a level in use cannot be removed). */
  envCounts?: Map<string, number>;
  /** Children per saved level id; when given, children are shown nested. */
  childrenByLevel?: Map<string, ChildEnvironment[]>;
  /** Unsaved structure: child actions wait for the save. */
  childrenLocked?: boolean;
  onAddChild?: (levelId: string, levelName: string) => void;
  onEditChild?: (child: ChildEnvironment) => void;
  disabled?: boolean;
}) {
  const { t, formatNumber } = useI18n();
  const listRefs = useRef(new Map<Section, HTMLOListElement>());
  const itemRefs = useRef(new Map<string, HTMLLIElement>());
  const [drag, setDrag] = useState<DragState | null>(null);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [announcement, setAnnouncement] = useState('');

  const label = (s: Structure, section: Section, i: number) => {
    const l = s[section][i]!;
    return levelLabel(t, l.kind, sectionNumber(s, section, i), l.name || null);
  };

  const commitMove = (section: Section, from: number, to: number) => {
    if (from === to) return true;
    const moved = moveInSection(structure, section, from, to);
    if (!moved) {
      setProblem(crossSectionProblem(structure[section][from]!.kind));
      return false;
    }
    setProblem(null);
    setAnnouncement(t('admin.structure.moved', { name: label(moved, section, to) }));
    onChange(moved);
    return true;
  };

  const listTop = (section: Section) =>
    listRefs.current.get(section)?.getBoundingClientRect().top ?? 0;

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>, section: Section, from: number) => {
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* capture unavailable: moves still arrive while the pointer stays on the grip */
    }
    const top = listTop(section);
    const edges = structure[section].map((l) => {
      const r = itemRefs.current.get(l.key)?.getBoundingClientRect();
      return { top: (r?.top ?? 0) - top, bottom: (r?.bottom ?? 0) - top };
    });
    setProblem(null);
    setDrag({
      section,
      from,
      key: structure[section][from]!.key,
      pointerId: e.pointerId,
      startY: e.clientY - top,
      dy: 0,
      centres: edges.map((r) => (r.top + r.bottom) / 2),
      edges,
      to: from,
      outside: false,
    });
  };

  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (e.clientY < EDGE) window.scrollBy(0, -12);
    else if (e.clientY > window.innerHeight - EDGE) window.scrollBy(0, 12);
    const dy = e.clientY - listTop(drag.section) - drag.startY;
    const centre = drag.centres[drag.from]! + dy;
    const own = drag.edges[drag.from]!;
    const half = (own.bottom - own.top) / 2;
    const first = drag.edges[0]!;
    const last = drag.edges[drag.edges.length - 1]!;
    const crossing = CROSSING[drag.section];
    const outside =
      (crossing.up && centre < first.top - half) || (crossing.down && centre > last.bottom + half);
    // Final index = how many OTHER cards have their centre above the dragged card's centre.
    let to = 0;
    drag.centres.forEach((c, i) => {
      if (i !== drag.from && c < centre) to += 1;
    });
    setDrag({ ...drag, dy, to, outside });
  };

  const endDrag = (e: PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const { section, from, to, outside } = drag;
    setDrag(null);
    if (cancelled) return;
    if (outside) {
      setProblem(crossSectionProblem(structure[section][from]!.kind));
      return;
    }
    commitMove(section, from, to);
  };

  const onGripKey = (e: KeyboardEvent<HTMLButtonElement>, section: Section, from: number) => {
    if (e.key === 'Escape' && drag) {
      setDrag(null);
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const up = e.key === 'ArrowUp';
    const to = from + (up ? -1 : 1);
    const list = structure[section];
    if (to < 0 || to >= list.length) {
      const crossing = CROSSING[section];
      if ((up && to < 0 && crossing.up) || (!up && to >= list.length && crossing.down)) {
        setProblem(crossSectionProblem(list[from]!.kind));
      }
      return;
    }
    if (commitMove(section, from, to)) {
      const key = list[from]!.key;
      requestAnimationFrame(() =>
        itemRefs.current.get(key)?.querySelector<HTMLButtonElement>('.structure__grip')?.focus(),
      );
    }
  };

  const add = (kind: Exclude<LevelKind, 'ground'>) => {
    setProblem(null);
    onChange(addLevel(structure, kind, t('structure.leisureDefault')));
  };

  const counts = levelCounts(structure);
  const showChildren = Boolean(childrenByLevel);

  const children = (level: StructureLevel, name: string) => {
    if (!showChildren) return null;
    const list = (level.id && childrenByLevel?.get(level.id)) || [];
    const canAdd = Boolean(level.id) && !childrenLocked && !disabled;
    return (
      <div className="structure__children" data-testid="structure-children">
        {list.length > 0 ? (
          <ul aria-label={t('admin.structure.children', { name })}>
            {list.map((c) => (
              <li
                key={c.id}
                className={c.is_active ? 'structure__child' : 'structure__child is-inactive'}
                data-testid="structure-child"
                data-name={c.name}
              >
                <span className="structure__child-mark" aria-hidden="true">
                  └
                </span>
                <span className="structure__child-name">{c.name}</span>
                {!c.is_active && (
                  <span className="structure__kind">{t('admin.structure.childInactive')}</span>
                )}
                {onEditChild && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm structure__child-edit"
                    disabled={childrenLocked || disabled}
                    aria-label={t('admin.structure.editChild', { name: `${name} → ${c.name}` })}
                    onClick={() => onEditChild(c)}
                  >
                    {t('admin.common.edit')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          level.id && (
            <span className="structure__child-empty text-xs text-tertiary">
              {t('admin.structure.noChildren')}
            </span>
          )
        )}
        {onAddChild && level.id && (
          <button
            type="button"
            className="btn btn--ghost btn--sm structure__child-add"
            disabled={!canAdd}
            aria-label={t('admin.structure.addChildTo', { name })}
            onClick={() => onAddChild(level.id!, name)}
            data-testid="structure-add-child"
          >
            <Icon name="plus" className="icon icon--sm" />
            {t('admin.structure.addChild')}
          </button>
        )}
      </div>
    );
  };

  const card = (section: Section | null, level: StructureLevel, i: number) => {
    const ground = section === null;
    const name = ground ? t('structure.ground') : label(structure, section, i);
    const dragging = drag?.key === level.key;
    const inUse = (level.id && envCounts?.get(level.id)) || 0;
    const list = section ? structure[section] : [];
    return (
      <li
        key={level.key}
        ref={(el) => {
          if (el) itemRefs.current.set(level.key, el);
          else itemRefs.current.delete(level.key);
        }}
        className={`structure__item${dragging ? ' is-dragging' : ''}`}
        style={dragging ? { transform: `translateY(${drag.dy}px)` } : undefined}
        data-testid="structure-item"
        data-kind={level.kind}
        data-label={name}
      >
        <div
          className={`structure__card structure__card--${level.kind}`}
          data-testid="structure-card"
          data-kind={level.kind}
          data-label={name}
          data-key={level.key}
        >
          {ground ? (
            <span
              className="structure__grip structure__grip--locked"
              title={t('admin.structure.groundLocked')}
            >
              <Icon name="lock" className="icon icon--sm" />
            </span>
          ) : (
            <button
              type="button"
              className="structure__grip"
              aria-label={t('admin.structure.drag', { name })}
              disabled={disabled}
              onPointerDown={(e) => onPointerDown(e, section, i)}
              onPointerMove={onPointerMove}
              onPointerUp={(e) => endDrag(e, false)}
              onPointerCancel={(e) => endDrag(e, true)}
              onKeyDown={(e) => onGripKey(e, section, i)}
              data-testid="structure-grip"
            >
              <Icon name="grip" className="icon icon--grip" />
            </button>
          )}

          <span className="structure__body">
            {level.kind === 'leisure' ? (
              <input
                className="input structure__name"
                value={level.name}
                maxLength={LEISURE_NAME_MAX}
                disabled={disabled}
                aria-label={t('admin.structure.leisureName')}
                title={t('admin.structure.leisureHint')}
                onChange={(e) => onChange(renameLeisure(structure, i, e.target.value))}
                data-testid="leisure-name"
              />
            ) : (
              <span className="structure__label">{name}</span>
            )}
            <span className="structure__kind">
              {ground ? t('admin.structure.groundLocked') : t(`admin.structure.kind.${level.kind}`)}
              {inUse > 0 && <> · {t('admin.structure.envCount', { count: formatNumber(inUse) })}</>}
            </span>
          </span>

          {section && (
            <span className="structure__actions">
              <button
                type="button"
                className="icon-btn"
                aria-label={t('admin.structure.moveUp', { name })}
                disabled={disabled || i === 0}
                onClick={() => commitMove(section, i, i - 1)}
              >
                <Icon name="arrowUp" className="icon icon--sm" />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={t('admin.structure.moveDown', { name })}
                disabled={disabled || i === list.length - 1}
                onClick={() => commitMove(section, i, i + 1)}
              >
                <Icon name="arrowDown" className="icon icon--sm" />
              </button>
              <button
                type="button"
                className="icon-btn icon-btn--danger"
                aria-label={t('admin.structure.remove', { name })}
                title={inUse > 0 ? t('admin.structure.errorLevelInUse') : undefined}
                disabled={disabled || inUse > 0}
                onClick={() => {
                  setProblem(null);
                  onChange(removeLevel(structure, section, i));
                }}
                data-testid="structure-remove"
              >
                <Icon name="trash" className="icon icon--sm" />
              </button>
            </span>
          )}
        </div>
        {children(level, name)}
      </li>
    );
  };

  // Insertion indicator, list-relative, between the items that remain once the dragged one is
  // lifted out.
  const indicatorFor = (section: Section) => {
    if (!drag || drag.section !== section) return null;
    if (drag.outside) return null;
    if (drag.to === drag.from) return null;
    const others = drag.edges.filter((_, i) => i !== drag.from);
    if (!others.length) return null;
    const y =
      drag.to === 0
        ? others[0]!.top - 4
        : drag.to >= others.length
          ? others[others.length - 1]!.bottom + 4
          : (others[drag.to - 1]!.bottom + others[drag.to]!.top) / 2;
    return y;
  };

  const sectionList = (section: Section) => {
    const list = structure[section];
    const y = indicatorFor(section);
    const outside = drag?.section === section && drag.outside;
    return (
      <section
        className={`structure__section structure__section--${section}${outside ? ' is-invalid' : ''}`}
        aria-labelledby={`structure-${section}`}
        data-testid={`structure-section-${section}`}
      >
        <h3 id={`structure-${section}`} className="structure__section-title">
          {t(SECTION_TITLE[section])}
        </h3>
        {list.length === 0 ? (
          <p className="structure__section-empty text-sm text-tertiary">
            {t(SECTION_EMPTY[section])}
          </p>
        ) : (
          <ol
            className="structure__list"
            ref={(el) => {
              if (el) listRefs.current.set(section, el);
              else listRefs.current.delete(section);
            }}
            aria-label={t(SECTION_TITLE[section])}
          >
            {y !== null && (
              <li
                aria-hidden="true"
                className="structure__indicator"
                style={{ top: `${y}px` }}
                data-testid="structure-indicator"
                data-valid="true"
              />
            )}
            {list.map((level, i) => card(section, level, i))}
          </ol>
        )}
        {outside && (
          <div
            className="structure__indicator-out"
            data-testid="structure-indicator"
            data-valid="false"
            aria-hidden="true"
          />
        )}
      </section>
    );
  };

  const dragProblem = drag?.outside
    ? crossSectionProblem(
        drag.section === 'garages' ? 'garage' : drag.section === 'floors' ? 'floor' : 'leisure',
      )
    : null;
  const shownProblem = dragProblem ?? problem;

  return (
    <div
      className="structure"
      data-testid="structure-editor"
      data-dragging={drag ? 'true' : undefined}
    >
      <div className="structure__toolbar">
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={disabled}
          onClick={() => add('garage')}
          data-testid="add-garage"
        >
          <Icon name="plus" className="icon icon--sm" />
          {t('admin.structure.addGarage')}
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={disabled}
          onClick={() => add('floor')}
          data-testid="add-floor"
        >
          <Icon name="plus" className="icon icon--sm" />
          {t('admin.structure.addFloor')}
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={disabled}
          onClick={() => add('leisure')}
          data-testid="add-leisure"
        >
          <Icon name="plus" className="icon icon--sm" />
          {t('admin.structure.addLeisure')}
        </button>
        <span className="structure__summary text-sm text-secondary">
          {t('admin.structure.summary', {
            floors: formatNumber(counts.floors),
            garages: formatNumber(counts.garages),
            leisure: formatNumber(counts.leisure),
          })}
        </span>
      </div>

      {showChildren && childrenLocked && (
        <p className="text-sm text-secondary" data-testid="structure-children-locked">
          {t('admin.structure.childrenNeedSave')}
        </p>
      )}

      {sectionList('garages')}

      <section
        className="structure__section structure__section--ground"
        aria-labelledby="structure-ground"
        data-testid="structure-section-ground"
      >
        <h3 id="structure-ground" className="structure__section-title">
          {t('admin.structure.sectionGround')}
        </h3>
        <ol className="structure__list">{card(null, structure.ground, 0)}</ol>
      </section>

      {sectionList('floors')}
      {sectionList('leisure')}

      {/* Below the lists (sticky to the viewport bottom), so showing or hiding the message
          never shifts the cards under the pointer while dragging. */}
      <p
        className={`structure__problem${shownProblem ? ' is-visible' : ''}`}
        role="alert"
        data-testid="structure-problem"
      >
        {shownProblem ? t(shownProblem) : ''}
      </p>
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
