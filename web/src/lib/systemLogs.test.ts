import { describe, expect, it } from 'vitest';
import { LOG_EVENTS, logEventKey, logPlace, logTransition, type SystemLogRow } from './systemLogs';
import { DICTIONARIES } from '../i18n/translate';

const t = ((key: string, vars?: Record<string, string | number>) =>
  ({
    'structure.ground': 'TÉRREO',
    'structure.floor': `${vars?.n}º ANDAR`,
    'structure.garage': `GARAGEM ${vars?.n}`,
    'structure.basement': `${vars?.n}º SUBSOLO`,
  })[key] ?? key) as Parameters<typeof logPlace>[0];

const row = (over: Partial<SystemLogRow>): SystemLogRow => ({
  id: 1,
  occurred_at: '2026-12-10T10:00:00Z',
  category: 'occurrence',
  event: 'occurrence_status_changed',
  actor_id: null,
  actor_name: null,
  actor_role: null,
  condominium_id: null,
  condominium_name: null,
  occurrence_id: null,
  protocol: null,
  environment_name: null,
  level_kind: null,
  level_number: null,
  level_name: null,
  subject_id: null,
  subject_name: null,
  details: {},
  ...over,
});

describe('system logs (BR-111)', () => {
  it('has a label for every event in every language', () => {
    for (const dict of Object.values(DICTIONARIES)) {
      const events = (dict as unknown as { logs: { events: Record<string, string> } }).logs.events;
      for (const e of LOG_EVENTS) expect(events[e], e).toBeTruthy();
    }
    expect(logEventKey('unknown_event')).toBe('logs.events.other');
    expect(logEventKey('qr_created')).toBe('logs.events.qr_created');
  });

  it('shows the place recorded with the event', () => {
    expect(
      logPlace(t, row({ level_kind: 'floor', level_number: -1, environment_name: 'Hall' })),
    ).toBe('1º SUBSOLO → Hall');
    expect(logPlace(t, row({}))).toBe('');
  });

  it('shows status changes with the official labels', () => {
    expect(
      logTransition(row({ details: { flow: 'supervisor', from: 'assumed', to: 'in_execution' } })),
    ).toBe('ASSUMIDO → EXECUÇÃO');
    expect(
      logTransition(
        row({ details: { flow: 'coordinator', from: 'notified', to: 'acknowledged' } }),
      ),
    ).toBe('NOTIFICADO → CIENTE');
    expect(logTransition(row({ details: { note: 'x' } }))).toBe('');
  });
});
