import { describe, expect, it } from 'vitest';
import { navigationFor } from '../app/navigation';
import { allowedActions, COORDINATOR_STEPS, SUPERVISOR_STEPS } from './occurrences';
import { feedbackView } from './feedback';
import { pickOption, SORT_ORDERS } from './viewState';
import { FEEDBACK_FILTERS } from './feedback';

const rows = [
  { id: '1', kind: 'compliment', submitted_at: '2026-01-02T10:00:00Z', protocol: 'ZP-2026-AAAAA2' },
  { id: '2', kind: 'suggestion', submitted_at: '2026-01-03T10:00:00Z', protocol: 'ZP-2026-AAAAA3' },
  { id: '3', kind: 'compliment', submitted_at: '2026-01-01T10:00:00Z', protocol: 'ZP-2026-AAAAA1' },
  { id: '4', kind: 'suggestion', submitted_at: '2026-01-01T10:00:00Z', protocol: 'ZP-2026-AAAAA0' },
] as const;
const ids = (r: readonly { id: string }[]) => r.map((x) => x.id);

describe('Elogios e Sugestões navigation (BR-109)', () => {
  const labels = (p: Parameters<typeof navigationFor>[0]) =>
    navigationFor(p).flatMap((s) => s.items.map((i) => i.label));

  it('places Elogios e Sugestões between Ocorrências and the dashboard (ADM)', () => {
    const l = labels({ role: 'admin', condominium_scope: 'all' });
    const i = l.indexOf('nav.occurrences');
    expect(l.slice(i, i + 3)).toEqual(['nav.occurrences', 'nav.feedback', 'nav.dashboard']);
  });

  it('places it right after Ocorrências for coordinators', () => {
    const l = labels({ role: 'coordinator', condominium_scope: 'all' });
    const i = l.indexOf('nav.occurrences');
    expect(l.slice(i, i + 3)).toEqual(['nav.occurrences', 'nav.feedback', 'nav.dashboard']);
  });

  it('shows it to encarregados too, on its own page', () => {
    const items =
      navigationFor({ role: 'supervisor', condominium_scope: 'assigned' })[0]?.items ?? [];
    expect(items.find((i) => i.label === 'nav.feedback')?.to).toBe('/app/feedback');
  });

  it('shows Logs to the ADM only (BR-111)', () => {
    expect(labels({ role: 'admin', condominium_scope: 'all' })).toContain('nav.logs');
    expect(labels({ role: 'coordinator', condominium_scope: 'all' })).not.toContain('nav.logs');
    expect(labels({ role: 'supervisor', condominium_scope: 'assigned' })).not.toContain('nav.logs');
  });
});

describe('feedback filters and order (display only)', () => {
  it('newest first by submission date and time', () => {
    expect(ids(feedbackView(rows, 'all', 'newest'))).toEqual(['2', '1', '3', '4']);
  });

  it('oldest first; equal times ordered by protocol', () => {
    expect(ids(feedbackView(rows, 'all', 'oldest'))).toEqual(['4', '3', '1', '2']);
  });

  it('filters compliments and suggestions', () => {
    expect(ids(feedbackView(rows, 'compliment', 'newest'))).toEqual(['1', '3']);
    expect(ids(feedbackView(rows, 'suggestion', 'oldest'))).toEqual(['4', '2']);
  });

  it('never changes the input', () => {
    const copy = ids(rows);
    feedbackView(rows, 'suggestion', 'oldest');
    expect(ids(rows)).toEqual(copy);
  });

  it('accepts only known options from the URL', () => {
    expect(pickOption('oldest', SORT_ORDERS, 'newest')).toBe('oldest');
    expect(pickOption('bogus', SORT_ORDERS, 'newest')).toBe('newest');
    expect(pickOption(null, FEEDBACK_FILTERS, 'all')).toBe('all');
    expect(pickOption('suggestion', FEEDBACK_FILTERS, 'all')).toBe('suggestion');
  });
});

describe('occurrence workflow without compliments or suggestions', () => {
  it('keeps the regular steps', () => {
    expect(SUPERVISOR_STEPS).toEqual(['notified', 'assumed', 'in_execution', 'completed']);
    expect(COORDINATOR_STEPS).toEqual([
      'notified',
      'acknowledged',
      'monitoring',
      'completion_validated',
    ]);
  });

  it('gives an encarregado no CIENTE action', () => {
    const o = {
      supervisor_status: 'notified',
      coordinator_status: 'notified',
      assigned_to: null,
      closed_at: null,
    } as const;
    expect(allowedActions(o, { id: 'u', role: 'supervisor' })).toEqual(['assume']);
    expect(allowedActions(o, { id: 'u', role: 'coordinator' })).toContain('acknowledge');
  });
});
