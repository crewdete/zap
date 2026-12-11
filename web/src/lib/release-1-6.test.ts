import { describe, expect, it } from 'vitest';
import { translate } from '../i18n/translate';
import { resolveLocation, type OccurrenceLocation } from './location';
import type { Translate } from './structure';

const t: Translate = (k, p) => translate('pt-BR', k, p);

const base: OccurrenceLocation = {
  occurrence_id: 'o1',
  original_environment_name: 'Hall',
  original_level_kind: 'ground',
  original_level_number: 0,
  original_level_name: null,
  current_environment_name: 'Hall',
  current_environment_active: true,
  current_level_kind: 'ground',
  current_level_number: 0,
  current_level_name: null,
  location_changed: false,
};

describe('Condominium-level location (Master QR Code, 1.6.0)', () => {
  it('shows only the condominium name, never "level removed" nor a changed location', () => {
    const place = resolveLocation(t, {
      ...base,
      original_environment_name: 'Mallorca',
      original_level_kind: null,
      original_level_number: null,
      current_environment_name: 'Mallorca',
      current_level_kind: null,
      current_level_number: null,
      condominium_level: true,
    });
    expect(place).toEqual({
      current: 'Mallorca',
      original: 'Mallorca',
      changed: false,
      inactive: false,
    });
  });

  it('keeps environment locations exactly as before', () => {
    expect(resolveLocation(t, base).current).toBe('TÉRREO → Hall');
    expect(resolveLocation(t, { ...base, condominium_level: false }).current).toBe('TÉRREO → Hall');
    // A removed level is still flagged for environment rows.
    expect(
      resolveLocation(t, { ...base, current_level_kind: null, current_level_number: null }).current,
    ).toContain('nível removido');
  });
});
