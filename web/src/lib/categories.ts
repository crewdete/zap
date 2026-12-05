/**
 * The four fixed manifestation categories (BR-35), in order. Labels are fixed, shown exactly
 * as written in every language, and cannot be changed by anyone. The database checks the
 * same codes (public.manifestations.category).
 */
export const MANIFESTATION_CATEGORIES = [
  { code: 'cleaning_reinforcement', label: 'SOLICITAR REFORÇO NA LIMPEZA' },
  { code: 'caretaking_attention', label: 'SOLICITAR ATENÇÃO NA ZELADORIA' },
  { code: 'improvement_suggestion', label: 'SUGERIR UMA MELHORIA' },
  { code: 'compliment', label: 'REGISTRAR UM ELOGIO' },
] as const;

export type CategoryCode = (typeof MANIFESTATION_CATEGORIES)[number]['code'];

export function isCategoryCode(v: unknown): v is CategoryCode {
  return MANIFESTATION_CATEGORIES.some((c) => c.code === v);
}
