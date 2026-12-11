import { describe, expect, it } from 'vitest';
import { groupQrEntries, type QrListEntry } from './qrData';

const qr = (
  id: string,
  condominium: string,
  levelId: string | null,
  rank: number,
): QrListEntry => ({
  id,
  public_token: `${id}`.padEnd(22, 'A'),
  condominium_id: condominium,
  environment_id: `env-${id}`,
  scope: 'environment',
  master: false,
  label: null,
  is_active: true,
  deactivated_at: null,
  deactivation_reason: null,
  created_at: '2026-12-07T00:00:00Z',
  condominiumName: condominium === 'c1' ? 'Bela Vista' : 'Aurora',
  environmentName: `Ambiente ${id}`,
  environmentActive: true,
  level: levelId ? { kind: 'floor', number: rank, name: null } : null,
  levelId,
  levelRank: levelId ? rank : Number.MAX_SAFE_INTEGER,
});

describe('QR Codes grouped by structural parent', () => {
  it('puts every QR Code in exactly one group, in condominium then structure order', () => {
    const rows = [
      qr('a', 'c1', 'l2', 2),
      qr('b', 'c1', 'l1', 1),
      qr('c', 'c1', 'l2', 2),
      qr('d', 'c2', 'l9', 5),
      qr('e', 'c1', null, 0),
    ];
    const groups = groupQrEntries(rows);
    expect(groups.map((g) => [g.condominiumName, g.key, g.items.map((q) => q.id)])).toEqual([
      ['Aurora', 'c2|l9', ['d']],
      ['Bela Vista', 'c1|l1', ['b']],
      ['Bela Vista', 'c1|l2', ['a', 'c']],
      ['Bela Vista', 'c1|removed', ['e']],
    ]);
    const all = groups.flatMap((g) => g.items.map((q) => q.id));
    expect(all.sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(new Set(all).size).toBe(rows.length);
  });

  it('puts the condominium Master QR Code first in its condominium, in its own group', () => {
    const master = (id: string, condominium: string): QrListEntry => ({
      ...qr(id, condominium, null, 0),
      environment_id: null,
      scope: 'condominium',
      master: true,
      environmentName: condominium === 'c1' ? 'Bela Vista' : 'Aurora',
      levelRank: Number.MIN_SAFE_INTEGER,
    });
    const groups = groupQrEntries([
      qr('a', 'c1', 'l2', 2),
      qr('b', 'c1', 'l1', 1),
      master('m1', 'c1'),
      qr('d', 'c2', 'l9', 5),
      master('m2', 'c2'),
      qr('e', 'c1', null, 0),
    ]);
    expect(groups.map((g) => [g.key, g.master, g.items.map((q) => q.id)])).toEqual([
      ['c2|master', true, ['m2']],
      ['c2|l9', false, ['d']],
      ['c1|master', true, ['m1']],
      ['c1|l1', false, ['b']],
      ['c1|l2', false, ['a']],
      ['c1|removed', false, ['e']],
    ]);
  });

  it('keeps two condominiums with the same name apart (each Master first in its own)', () => {
    const rows = [
      { ...qr('x', 'c1', 'l1', 1), condominiumName: 'Igual' },
      {
        ...qr('m', 'c1', null, 0),
        master: true,
        environment_id: null,
        levelRank: Number.MIN_SAFE_INTEGER,
        condominiumName: 'Igual',
      },
      { ...qr('y', 'c3', 'l3', 1), condominiumName: 'Igual' },
      {
        ...qr('n', 'c3', null, 0),
        master: true,
        environment_id: null,
        levelRank: Number.MIN_SAFE_INTEGER,
        condominiumName: 'Igual',
      },
    ];
    expect(groupQrEntries(rows).map((g) => g.key)).toEqual([
      'c1|master',
      'c1|l1',
      'c3|master',
      'c3|l3',
    ]);
  });

  it('returns no groups for no rows', () => {
    expect(groupQrEntries([])).toEqual([]);
  });
});
