import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n/translate';
import { Icon } from '../components/Icon';
import {
  LEISURE_NAME_MAX,
  addLevel,
  allowedTargets,
  levelLabel,
  levelNumbers,
  moveLevel,
  moveProblem,
  type LevelKind,
  type StructureLevel,
} from '../lib/structure';

interface DragState {
  from: number;
  key: string;
  pointerId: number;
  /** Pointer Y at start, relative to the list (scroll-safe). */
  startY: number;
  dy: number;
  /** Card centres at start (list-relative), top → bottom. */
  centres: number[];
  /** Card top/bottom edges at start (list-relative). */
  edges: { top: number; bottom: number }[];
  to: number;
  allowed: Set<number>;
}

const EDGE = 56; // px from the viewport edge that scrolls the page while dragging

/**
 * Building-structure editor (docs/CONDOMINIUM_MANAGEMENT.md § 2). Thin stacked cards, top →
 * bottom like the building seen from the front. Reorder by dragging the grip (mouse, pen or
 * touch, via Pointer Events), with the arrow buttons, or with ↑/↓ on the focused grip.
 * Invalid placements are shown while dragging and refused on drop. Numbers always follow
 * the visual position. TÉRREO is locked. The database re-checks every rule on save.
 */
export function StructureEditor({
  levels,
  onChange,
  envCounts,
  disabled = false,
}: {
  levels: StructureLevel[];
  onChange: (levels: StructureLevel[]) => void;
  /** Active environments per saved level id (a level in use cannot be removed). */
  envCounts?: Map<string, number>;
  disabled?: boolean;
}) {
  const { t, formatNumber } = useI18n();
  const listRef = useRef<HTMLOListElement>(null);
  const cardRefs = useRef(new Map<string, HTMLLIElement>());
  const [drag, setDrag] = useState<DragState | null>(null);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [announcement, setAnnouncement] = useState('');

  const numbers = levelNumbers(levels);
  const label = (i: number) =>
    levelLabel(t, levels[i]!.kind, numbers[i] ?? null, levels[i]!.name || null);

  const commitMove = (from: number, to: number) => {
    const reason = moveProblem(levels, from, to);
    if (reason) {
      setProblem(reason);
      return false;
    }
    if (from === to) return true;
    const moved = moveLevel(levels, from, to);
    const name = levelLabel(
      t,
      moved[to]!.kind,
      levelNumbers(moved)[to] ?? null,
      moved[to]!.name || null,
    );
    setProblem(null);
    setAnnouncement(t('admin.structure.moved', { name }));
    onChange(moved);
    return true;
  };

  /** Nearest allowed target above (-1) or below (+1), for arrows and the keyboard. */
  const step = (from: number, dir: -1 | 1): number | null => {
    const allowed = allowedTargets(levels, from);
    const candidates = allowed.filter((to) => (dir < 0 ? to < from : to > from));
    if (!candidates.length) return null;
    return dir < 0 ? Math.max(...candidates) : Math.min(...candidates);
  };

  const listTop = () => listRef.current?.getBoundingClientRect().top ?? 0;

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>, from: number) => {
    if (disabled || levels[from]!.kind === 'ground') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* capture unavailable: moves still arrive while the pointer stays on the grip */
    }
    const top = listTop();
    const edges = levels.map((l) => {
      const r = cardRefs.current.get(l.key)?.getBoundingClientRect();
      return { top: (r?.top ?? 0) - top, bottom: (r?.bottom ?? 0) - top };
    });
    setProblem(null);
    setDrag({
      from,
      key: levels[from]!.key,
      pointerId: e.pointerId,
      startY: e.clientY - top,
      dy: 0,
      centres: edges.map((r) => (r.top + r.bottom) / 2),
      edges,
      to: from,
      allowed: new Set(allowedTargets(levels, from)),
    });
  };

  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (e.clientY < EDGE) window.scrollBy(0, -12);
    else if (e.clientY > window.innerHeight - EDGE) window.scrollBy(0, 12);
    const dy = e.clientY - listTop() - drag.startY;
    const centre = drag.centres[drag.from]! + dy;
    // Final index = how many OTHER cards have their centre above the dragged card's centre.
    let to = 0;
    drag.centres.forEach((c, i) => {
      if (i !== drag.from && c < centre) to += 1;
    });
    setDrag({ ...drag, dy, to });
  };

  const endDrag = (e: PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const { from, to } = drag;
    setDrag(null);
    if (!cancelled) commitMove(from, to);
  };

  const onGripKey = (e: KeyboardEvent<HTMLButtonElement>, from: number) => {
    if (e.key === 'Escape' && drag) {
      setDrag(null);
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const to = step(from, e.key === 'ArrowUp' ? -1 : 1);
    if (to === null) {
      setProblem(levels[from]!.kind === 'ground' ? 'admin.structure.errorGroundFixed' : null);
      return;
    }
    if (commitMove(from, to)) {
      // Keep the focus on the moved card's grip.
      const key = levels[from]!.key;
      requestAnimationFrame(() =>
        cardRefs.current.get(key)?.querySelector<HTMLButtonElement>('.structure__grip')?.focus(),
      );
    }
  };

  const add = (kind: Exclude<LevelKind, 'ground'>) => {
    setProblem(null);
    onChange(addLevel(levels, kind, t('structure.leisureDefault')));
  };

  const remove = (i: number) => {
    setProblem(null);
    onChange(levels.filter((_, j) => j !== i));
  };

  const rename = (i: number, name: string) =>
    onChange(levels.map((l, j) => (j === i ? { ...l, name } : l)));

  // Insertion indicator, list-relative, between the cards that remain once the dragged one
  // is lifted out.
  let indicator: { y: number; valid: boolean } | null = null;
  if (drag && drag.to !== drag.from) {
    const others = drag.edges.filter((_, i) => i !== drag.from);
    const y =
      drag.to === 0
        ? others[0]!.top - 4
        : drag.to >= others.length
          ? others[others.length - 1]!.bottom + 4
          : (others[drag.to - 1]!.bottom + others[drag.to]!.top) / 2;
    indicator = { y, valid: drag.allowed.has(drag.to) };
  }
  const dragProblem =
    drag && drag.to !== drag.from && !drag.allowed.has(drag.to)
      ? moveProblem(levels, drag.from, drag.to)
      : null;
  const shownProblem = dragProblem ?? problem;

  const counts = {
    floors: levels.filter((l) => l.kind === 'floor').length,
    garages: levels.filter((l) => l.kind === 'garage').length,
    leisure: levels.filter((l) => l.kind === 'leisure').length,
  };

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

      <ol className="structure__list" ref={listRef} aria-label={t('admin.structure.list')}>
        {indicator && (
          <li
            aria-hidden="true"
            className={`structure__indicator${indicator.valid ? '' : ' is-invalid'}`}
            style={{ top: `${indicator.y}px` }}
            data-testid="structure-indicator"
            data-valid={indicator.valid}
          />
        )}
        {levels.map((level, i) => {
          const name = label(i);
          const ground = level.kind === 'ground';
          const dragging = drag?.key === level.key;
          const inUse = (level.id && envCounts?.get(level.id)) || 0;
          const up = ground ? null : step(i, -1);
          const down = ground ? null : step(i, 1);
          return (
            <li
              key={level.key}
              ref={(el) => {
                if (el) cardRefs.current.set(level.key, el);
                else cardRefs.current.delete(level.key);
              }}
              className={`structure__card structure__card--${level.kind}${dragging ? ' is-dragging' : ''}`}
              style={dragging ? { transform: `translateY(${drag.dy}px)` } : undefined}
              data-testid="structure-card"
              data-kind={level.kind}
              data-label={name}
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
                  onPointerDown={(e) => onPointerDown(e, i)}
                  onPointerMove={onPointerMove}
                  onPointerUp={(e) => endDrag(e, false)}
                  onPointerCancel={(e) => endDrag(e, true)}
                  onKeyDown={(e) => onGripKey(e, i)}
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
                    onChange={(e) => rename(i, e.target.value)}
                    data-testid="leisure-name"
                  />
                ) : (
                  <span className="structure__label">{name}</span>
                )}
                <span className="structure__kind">
                  {ground
                    ? t('admin.structure.groundLocked')
                    : t(`admin.structure.kind.${level.kind}`)}
                  {inUse > 0 && (
                    <> · {t('admin.structure.envCount', { count: formatNumber(inUse) })}</>
                  )}
                </span>
              </span>

              {!ground && (
                <span className="structure__actions">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('admin.structure.moveUp', { name })}
                    disabled={disabled || up === null}
                    onClick={() => up !== null && commitMove(i, up)}
                  >
                    <Icon name="arrowUp" className="icon icon--sm" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('admin.structure.moveDown', { name })}
                    disabled={disabled || down === null}
                    onClick={() => down !== null && commitMove(i, down)}
                  >
                    <Icon name="arrowDown" className="icon icon--sm" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn--danger"
                    aria-label={t('admin.structure.remove', { name })}
                    title={inUse > 0 ? t('admin.structure.errorLevelInUse') : undefined}
                    disabled={disabled || inUse > 0}
                    onClick={() => remove(i)}
                    data-testid="structure-remove"
                  >
                    <Icon name="trash" className="icon icon--sm" />
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ol>

      {/* Below the list (sticky to the viewport bottom), so showing or hiding the message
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
