import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { Icon } from '../components/Icon';
import {
  LEISURE_NAME_MAX,
  addLevel,
  crossSectionProblem,
  levelLabel,
  moveInSection,
  moveSection,
  removeLevel,
  renameLeisure,
  sectionNumber,
  defaultEnvironmentName,
  type Section,
  type SectionId,
  type Structure,
  type StructureLevel,
} from '../lib/structure';

/** A child environment shown nested under its parent level. */
export interface ChildEnvironment {
  id: string;
  name: string;
  location?: string | null;
  is_active: boolean;
  qrCount?: number;
  /** The level's automatic default environment (BR-98). */
  isDefault?: boolean;
  /** The default still has its automatic name: it follows its level's number. */
  autoName?: boolean;
}

/** Actions on child environments (Structure tab only; the creation wizard has none). */
export interface ChildActions {
  onAdd: (levelId: string, levelName: string) => void;
  onEdit: (child: ChildEnvironment) => void;
  onToggle: (child: ChildEnvironment, levelName: string) => void;
  onMove: (levelId: string, index: number, delta: -1 | 1) => void;
  /** A child action is running: block further ones. */
  busy?: boolean;
}

type DragState =
  | {
      type: 'card';
      section: Section;
      from: number;
      key: string;
      pointerId: number;
      startY: number;
      dy: number;
      centres: number[];
      edges: { top: number; bottom: number }[];
      to: number;
      /** The card left its section: the drop will be refused. */
      outside: boolean;
    }
  | {
      type: 'section';
      section: Section;
      from: number;
      key: string;
      pointerId: number;
      startY: number;
      dy: number;
      centres: number[];
      edges: { top: number; bottom: number }[];
      to: number;
      outside: false;
    };

const EDGE = 56; // px from the viewport edge that scrolls the page while dragging

const SECTION_TITLE: Record<SectionId, MessageKey> = {
  garages: 'admin.structure.sectionGarages',
  ground: 'admin.structure.sectionGround',
  floors: 'admin.structure.sectionFloors',
  leisure: 'admin.structure.sectionLeisure',
};
const SECTION_EMPTY: Record<Section, MessageKey> = {
  garages: 'admin.structure.emptyGarages',
  floors: 'admin.structure.emptyFloors',
  leisure: 'admin.structure.emptyLeisure',
};
const SECTION_ADD: Record<Section, MessageKey> = {
  garages: 'admin.structure.addGarage',
  floors: 'admin.structure.addFloor',
  leisure: 'admin.structure.addLeisure',
};
const SECTION_TEST_ADD: Record<Section, string> = {
  garages: 'add-garage',
  floors: 'add-floor',
  leisure: 'add-leisure',
};
const SECTION_KIND = { garages: 'garage', floors: 'floor', leisure: 'leisure' } as const;

/** Insertion line between the items that remain once the dragged one is lifted out. */
function indicatorY(drag: DragState): number | null {
  if (drag.outside || drag.to === drag.from) return null;
  const others = drag.edges.filter((_, i) => i !== drag.from);
  if (!others.length) return null;
  return drag.to === 0
    ? others[0]!.top - 4
    : drag.to >= others.length
      ? others[others.length - 1]!.bottom + 4
      : (others[drag.to - 1]!.bottom + others[drag.to]!.top) / 2;
}

/**
 * Building-structure editor (docs/CONDOMINIUM_MANAGEMENT.md § 2). Compact sections — ANDARES,
 * the fixed TÉRREO, GARAGENS and ÁREAS DE LAZER by default — rendered top to bottom exactly in
 * the saved order: a whole section is dragged by the grip in its header (or moved with its
 * arrows / ↑↓ on the grip) above or below TÉRREO, which never moves. Cards are reordered the
 * same way inside their own section; numbers follow the actual position (positive above
 * TÉRREO, negative below it) and a card never changes category.
 * Saved levels list their child environments, each level with an "Ambiente" action. The
 * database re-checks every rule on save.
 */
export function StructureEditor({
  structure,
  onChange,
  envCounts,
  childrenByLevel,
  childrenLocked = false,
  childActions,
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
  childActions?: ChildActions;
  disabled?: boolean;
}) {
  const { t, formatNumber } = useI18n();
  const blocksRef = useRef<HTMLOListElement | null>(null);
  const listRefs = useRef(new Map<Section, HTMLOListElement>());
  const itemRefs = useRef(new Map<string, HTMLElement>());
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

  const commitSectionMove = (section: Section, to: number) => {
    if (structure.layout.indexOf(section) === to) return true;
    const moved = moveSection(structure, section, to);
    if (!moved) return false;
    setProblem(null);
    setAnnouncement(t('admin.structure.sectionMoved', { name: t(SECTION_TITLE[section]) }));
    onChange(moved);
    return true;
  };

  const containerTop = (d: { type: DragState['type']; section: Section }) =>
    (d.type === 'section'
      ? blocksRef.current
      : listRefs.current.get(d.section)
    )?.getBoundingClientRect().top ?? 0;

  const startDrag = (
    e: PointerEvent<HTMLButtonElement>,
    type: DragState['type'],
    section: Section,
    from: number,
  ) => {
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* capture unavailable: moves still arrive while the pointer stays on the grip */
    }
    const top = containerTop({ type, section });
    const keys =
      type === 'section'
        ? structure.layout.map((id) => `block-${id}`)
        : structure[section].map((l) => l.key);
    const edges = keys.map((k) => {
      const r = itemRefs.current.get(k)?.getBoundingClientRect();
      return { top: (r?.top ?? 0) - top, bottom: (r?.bottom ?? 0) - top };
    });
    setProblem(null);
    setDrag({
      type,
      section,
      from,
      key: keys[from]!,
      pointerId: e.pointerId,
      startY: e.clientY - top,
      dy: 0,
      centres: edges.map((r) => (r.top + r.bottom) / 2),
      edges,
      to: from,
      outside: false,
    } as DragState);
  };

  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (e.clientY < EDGE) window.scrollBy(0, -12);
    else if (e.clientY > window.innerHeight - EDGE) window.scrollBy(0, 12);
    const dy = e.clientY - containerTop(drag) - drag.startY;
    const centre = drag.centres[drag.from]! + dy;
    // Final index = how many OTHER items have their centre above the dragged item's centre.
    let to = 0;
    drag.centres.forEach((c, i) => {
      if (i !== drag.from && c < centre) to += 1;
    });
    if (drag.type === 'section') {
      setDrag({ ...drag, dy, to });
      return;
    }
    const own = drag.edges[drag.from]!;
    const half = (own.bottom - own.top) / 2;
    const first = drag.edges[0]!;
    const last = drag.edges[drag.edges.length - 1]!;
    const outside = centre < first.top - half || centre > last.bottom + half;
    setDrag({ ...drag, dy, to, outside });
  };

  const endDrag = (e: PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    setDrag(null);
    if (cancelled) return;
    if (d.type === 'section') {
      commitSectionMove(d.section, d.to);
      return;
    }
    if (d.outside) {
      setProblem(crossSectionProblem(structure[d.section][d.from]!.kind));
      return;
    }
    commitMove(d.section, d.from, d.to);
  };

  const focusGrip = (key: string, selector: string) =>
    requestAnimationFrame(() =>
      itemRefs.current.get(key)?.querySelector<HTMLButtonElement>(selector)?.focus(),
    );

  const onGripKey = (e: KeyboardEvent<HTMLButtonElement>, section: Section, from: number) => {
    if (e.key === 'Escape' && drag) {
      setDrag(null);
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const to = from + (e.key === 'ArrowUp' ? -1 : 1);
    const list = structure[section];
    if (to < 0 || to >= list.length) {
      setProblem(crossSectionProblem(list[from]!.kind));
      return;
    }
    if (commitMove(section, from, to)) focusGrip(list[from]!.key, '.structure__grip');
  };

  const onSectionKey = (e: KeyboardEvent<HTMLButtonElement>, section: Section) => {
    if (e.key === 'Escape' && drag) {
      setDrag(null);
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const to = structure.layout.indexOf(section) + (e.key === 'ArrowUp' ? -1 : 1);
    if (commitSectionMove(section, to)) focusGrip(`block-${section}`, '.structure__section-grip');
  };

  const showChildren = Boolean(childrenByLevel);

  const children = (level: StructureLevel, name: string, number: number | null) => {
    if (!showChildren || !level.id) return null;
    const list = childrenByLevel?.get(level.id) ?? [];
    if (!list.length) return null;
    // Live preview: an auto-named default environment of a floor or garage shows the name it
    // will have once the draft is saved (sync_default_environment_names), before saving.
    // Custom names are never touched; like the save, a name already used by an active
    // sibling keeps the current one.
    const shownName = (c: ChildEnvironment) => {
      if (!c.isDefault || !c.autoName || !c.is_active) return c.name;
      const want = defaultEnvironmentName(level.kind, number);
      if (!want) return c.name;
      const key = want.trim().toLowerCase();
      const taken = list.some(
        (o) => o.id !== c.id && o.is_active && o.name.trim().toLowerCase() === key,
      );
      return taken ? c.name : want;
    };
    const locked = childrenLocked || disabled || Boolean(childActions?.busy);
    return (
      <ul
        className="structure__children"
        aria-label={t('admin.structure.children', { name })}
        data-testid="structure-children"
      >
        {list.map((c, ci) => {
          const shown = shownName(c);
          const place = `${name} → ${shown}`;
          return (
            <li
              key={c.id}
              className={c.is_active ? 'structure__child' : 'structure__child is-inactive'}
              data-testid="structure-child"
              data-name={shown}
              data-saved-name={c.name}
              data-inactive={!c.is_active}
              data-default={!!c.isDefault}
            >
              <span className="structure__child-mark" aria-hidden="true">
                └
              </span>
              <span className="structure__child-text">
                <span className="structure__child-name">{shown}</span>
                <span className="structure__child-meta">
                  {[
                    c.location,
                    c.qrCount !== undefined &&
                      t('admin.environments.qrCount', { count: formatNumber(c.qrCount) }),
                    !c.is_active && t('admin.structure.childInactive'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              {childActions && (
                <span className="structure__child-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('admin.common.moveUp', { name: place })}
                    disabled={locked || ci === 0}
                    onClick={() => childActions.onMove(level.id!, ci, -1)}
                  >
                    <Icon name="arrowUp" className="icon icon--sm" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('admin.common.moveDown', { name: place })}
                    disabled={locked || ci === list.length - 1}
                    onClick={() => childActions.onMove(level.id!, ci, 1)}
                  >
                    <Icon name="arrowDown" className="icon icon--sm" />
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    disabled={locked}
                    aria-label={t('admin.structure.editChild', { name: place })}
                    onClick={() => childActions.onEdit(c)}
                  >
                    {t('admin.common.edit')}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    disabled={locked}
                    aria-label={t(
                      c.is_active
                        ? 'admin.structure.deactivateChild'
                        : 'admin.structure.activateChild',
                      { name: place },
                    )}
                    onClick={() => childActions.onToggle(c, name)}
                    data-testid="structure-child-toggle"
                  >
                    {t(c.is_active ? 'admin.common.deactivate' : 'admin.common.activate')}
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  const card = (section: Section | null, level: StructureLevel, i: number) => {
    const ground = section === null;
    const name = ground ? t('structure.ground') : label(structure, section, i);
    const dragging = drag?.type === 'card' && drag.key === level.key;
    const inUse = (level.id && envCounts?.get(level.id)) || 0;
    const list = section ? structure[section] : [];
    const canAddChild = Boolean(level.id) && !childrenLocked && !disabled && !childActions?.busy;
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
        data-level-id={level.id ?? undefined}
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
              aria-label={t('admin.structure.groundLocked')}
              role="img"
            >
              <Icon name="lock" className="icon icon--sm" />
            </span>
          ) : (
            <button
              type="button"
              className="structure__grip"
              aria-label={t('admin.structure.drag', { name })}
              disabled={disabled}
              onPointerDown={(e) => startDrag(e, 'card', section, i)}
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
            {inUse > 0 && (
              <span className="structure__kind">
                {t('admin.structure.envCount', { count: formatNumber(inUse) })}
              </span>
            )}
          </span>

          <span className="structure__actions">
            {childActions && level.id && (
              <button
                type="button"
                className="btn btn--ghost btn--sm structure__child-add"
                disabled={!canAddChild}
                title={childrenLocked ? t('admin.structure.childrenNeedSave') : undefined}
                aria-label={t('admin.structure.addChildTo', { name })}
                onClick={() => childActions.onAdd(level.id!, name)}
                data-testid="structure-add-child"
              >
                <Icon name="plus" className="icon icon--sm" />
                <span className="structure__child-add-text">{t('admin.structure.addChild')}</span>
              </button>
            )}
            {section && (
              <>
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
              </>
            )}
          </span>
        </div>
        {children(level, name, section ? sectionNumber(structure, section, i) : null)}
      </li>
    );
  };

  const sectionBlock = (section: Section, index: number) => {
    const list = structure[section];
    const dragging = drag?.type === 'section' && drag.section === section;
    const cardDrag = drag?.type === 'card' && drag.section === section ? drag : null;
    const y = cardDrag ? indicatorY(cardDrag) : null;
    const outside = Boolean(cardDrag?.outside);
    const title = t(SECTION_TITLE[section]);
    const last = structure.layout.length - 1;
    return (
      <li
        key={section}
        ref={(el) => {
          if (el) itemRefs.current.set(`block-${section}`, el);
          else itemRefs.current.delete(`block-${section}`);
        }}
        className={`structure__section structure__section--${section}${outside ? ' is-invalid' : ''}${dragging ? ' is-dragging' : ''}`}
        style={dragging ? { transform: `translateY(${drag.dy}px)` } : undefined}
        aria-labelledby={`structure-${section}`}
        data-testid={`structure-section-${section}`}
      >
        <div className="structure__section-head">
          <button
            type="button"
            className="structure__section-grip"
            aria-label={t('admin.structure.dragSection', { name: title })}
            disabled={disabled}
            onPointerDown={(e) => startDrag(e, 'section', section, index)}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => endDrag(e, false)}
            onPointerCancel={(e) => endDrag(e, true)}
            onKeyDown={(e) => onSectionKey(e, section)}
            data-testid="section-grip"
          >
            <Icon name="grip" className="icon icon--grip" />
          </button>
          <h3 id={`structure-${section}`} className="structure__section-title">
            {title}
            <span className="structure__count" data-testid="section-count">
              {formatNumber(list.length)}
            </span>
          </h3>
          <span className="structure__section-actions">
            <button
              type="button"
              className="icon-btn"
              aria-label={t('admin.structure.sectionUp', { name: title })}
              disabled={disabled || index === 0}
              onClick={() => commitSectionMove(section, index - 1)}
              data-testid="section-up"
            >
              <Icon name="arrowUp" className="icon icon--sm" />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('admin.structure.sectionDown', { name: title })}
              disabled={disabled || index === last}
              onClick={() => commitSectionMove(section, index + 1)}
              data-testid="section-down"
            >
              <Icon name="arrowDown" className="icon icon--sm" />
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={disabled}
              onClick={() => {
                setProblem(null);
                onChange(addLevel(structure, SECTION_KIND[section], t('structure.leisureDefault')));
              }}
              data-testid={SECTION_TEST_ADD[section]}
            >
              <Icon name="plus" className="icon icon--sm" />
              <span className="structure__add-text">{t(SECTION_ADD[section])}</span>
            </button>
          </span>
        </div>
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
            aria-label={title}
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
      </li>
    );
  };

  const groundBlock = () => (
    <li
      key="ground"
      ref={(el) => {
        if (el) itemRefs.current.set('block-ground', el);
        else itemRefs.current.delete('block-ground');
      }}
      className="structure__section structure__section--ground"
      aria-label={t(SECTION_TITLE.ground)}
      data-testid="structure-section-ground"
    >
      <ol className="structure__list">{card(null, structure.ground, 0)}</ol>
    </li>
  );

  const sectionDrag = drag?.type === 'section' ? drag : null;
  const sectionY = sectionDrag ? indicatorY(sectionDrag) : null;
  // Where the dragged section would land relative to TÉRREO (shown on the drop indicator).
  const dropSide = (() => {
    if (!sectionDrag) return null;
    const others = structure.layout.filter((_, i) => i !== sectionDrag.from);
    return sectionDrag.to <= others.indexOf('ground') ? 'above' : 'below';
  })();
  const shownProblem =
    drag?.type === 'card' && drag.outside
      ? crossSectionProblem(SECTION_KIND[drag.section])
      : problem;

  return (
    <div
      className="structure"
      data-testid="structure-editor"
      data-dragging={drag ? 'true' : undefined}
      data-layout={structure.layout.join(',')}
    >
      {showChildren && childrenLocked && (
        <p className="text-sm text-secondary" data-testid="structure-children-locked">
          {t('admin.structure.childrenNeedSave')}
        </p>
      )}

      <ol className="structure__blocks" ref={blocksRef} aria-label={t('admin.structure.title')}>
        {sectionY !== null && (
          <li
            aria-hidden="true"
            className="structure__indicator structure__indicator--section"
            style={{ top: `${sectionY}px` }}
            data-testid="section-indicator"
            data-side={dropSide ?? undefined}
          >
            <span className="structure__indicator-label" data-testid="section-drop-side">
              {t(
                dropSide === 'above'
                  ? 'admin.structure.dropAboveGround'
                  : 'admin.structure.dropBelowGround',
              )}
            </span>
          </li>
        )}
        {structure.layout.map((id, index) =>
          id === 'ground' ? groundBlock() : sectionBlock(id, index),
        )}
      </ol>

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
