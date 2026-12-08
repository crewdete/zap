import { describe, expect, it } from 'vitest';
import { navigationFor } from '../app/navigation';
import { allowedActions, COORDINATOR_STEPS, SUPERVISOR_STEPS } from './occurrences';
import { groupByCondominium, type ComplimentRow } from './compliments';

function row(id: string, condo: string, name: string, at: string): ComplimentRow {
  return {
    id,
    protocol: `ZP-${id}`,
    condominium_id: condo,
    condominium_name: name,
    environment_id: 'e',
    submitted_at: at,
    observation: null,
    original_environment_name: 'HALL',
    original_level_kind: null,
    original_level_number: null,
    original_level_name: null,
    current_environment_name: 'HALL',
    current_environment_active: true,
    current_level_kind: null,
    current_level_number: null,
    current_level_name: null,
    location_changed: false,
    attachment_count: 0,
  };
}

describe('Elogios navigation (BR-107)', () => {
  const labels = (p: Parameters<typeof navigationFor>[0]) =>
    navigationFor(p).flatMap((s) => s.items.map((i) => i.label));

  it('places Elogios between Ocorrências and the supervision dashboard (ADM)', () => {
    const l = labels({ role: 'admin', condominium_scope: 'all' });
    const i = l.indexOf('nav.occurrences');
    expect(l.slice(i, i + 3)).toEqual(['nav.occurrences', 'nav.compliments', 'nav.dashboard']);
  });

  it('places Elogios right after Ocorrências for coordinators', () => {
    const l = labels({ role: 'coordinator', condominium_scope: 'all' });
    const i = l.indexOf('nav.occurrences');
    expect(l.slice(i, i + 3)).toEqual(['nav.occurrences', 'nav.compliments', 'nav.dashboard']);
  });

  it('shows Elogios to encarregados too', () => {
    const l = labels({ role: 'supervisor', condominium_scope: 'assigned' });
    expect(l[l.indexOf('nav.occurrences') + 1]).toBe('nav.compliments');
    const items =
      navigationFor({ role: 'supervisor', condominium_scope: 'assigned' })[0]?.items ?? [];
    expect(items.find((i) => i.label === 'nav.compliments')?.to).toBe('/app/compliments');
  });
});

describe('compliment folders', () => {
  it('groups by condominium, folders by name, newest compliment first', () => {
    const f = groupByCondominium([
      row('1', 'b', 'Beta', '2026-01-01T10:00:00Z'),
      row('2', 'a', 'Alfa', '2026-01-02T10:00:00Z'),
      row('3', 'b', 'Beta', '2026-01-03T10:00:00Z'),
    ]);
    expect(f.map((x) => x.name)).toEqual(['Alfa', 'Beta']);
    expect(f[1]?.items.map((x) => x.id)).toEqual(['3', '1']);
    expect(f.reduce((n, x) => n + x.items.length, 0)).toBe(3);
  });

  it('has no folder when there are no compliments', () => {
    expect(groupByCondominium([])).toEqual([]);
  });
});

describe('occurrence workflow without compliments', () => {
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
