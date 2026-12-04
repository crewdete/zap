import type { MessageKey } from '../i18n/translate';

/**
 * QR form template content, schema_version 1. Mirrors
 * private.validate_template_definition() (migration 20261205100200), which is authoritative.
 * The four categories, the optional observation and the optional photo/video are fixed by
 * BR-35..BR-37 and are deliberately not part of a template.
 */
export const TEMPLATE_FIELDS = [
  { key: 'title', max: 120, required: true, multiline: false },
  { key: 'intro', max: 1000, required: false, multiline: true },
  { key: 'instructions', max: 1000, required: false, multiline: true },
  { key: 'contextual_guidance', max: 2000, required: false, multiline: true },
  { key: 'observation_label', max: 80, required: true, multiline: false },
  { key: 'observation_help', max: 300, required: false, multiline: true },
  { key: 'attachment_instructions', max: 500, required: false, multiline: true },
  { key: 'confirmation_message', max: 500, required: true, multiline: true },
] as const;

export type TemplateFieldKey = (typeof TEMPLATE_FIELDS)[number]['key'];
export type TemplateContent = Record<TemplateFieldKey, string>;
export type TemplateDefinition = { schema_version: 1 } & Partial<TemplateContent>;

export const EMPTY_CONTENT: TemplateContent = {
  title: '',
  intro: '',
  instructions: '',
  contextual_guidance: '',
  observation_label: '',
  observation_help: '',
  attachment_instructions: '',
  confirmation_message: '',
};

export function contentFromDefinition(definition: unknown): TemplateContent {
  const d = (definition ?? {}) as Record<string, unknown>;
  const content = { ...EMPTY_CONTENT };
  for (const f of TEMPLATE_FIELDS) {
    const v = d[f.key];
    content[f.key] = typeof v === 'string' ? v : '';
  }
  return content;
}

/** Trimmed definition; empty optional fields are omitted. */
export function definitionFromContent(content: TemplateContent): TemplateDefinition {
  const def: TemplateDefinition = { schema_version: 1 };
  for (const f of TEMPLATE_FIELDS) {
    const v = content[f.key].trim();
    if (v) def[f.key] = v;
  }
  return def;
}

export function validateContent(
  content: TemplateContent,
): Partial<Record<TemplateFieldKey, MessageKey>> {
  const errors: Partial<Record<TemplateFieldKey, MessageKey>> = {};
  for (const f of TEMPLATE_FIELDS) {
    const v = content[f.key].trim();
    if (f.required && !v) errors[f.key] = 'admin.validation.required';
    else if (v.length > f.max) errors[f.key] = 'admin.validation.tooLong';
  }
  return errors;
}

export function sameDefinition(a: TemplateDefinition, b: TemplateDefinition): boolean {
  return TEMPLATE_FIELDS.every((f) => (a[f.key] ?? '') === (b[f.key] ?? ''));
}

/** The four fixed categories (BR-35), in order. Labels are fixed and shown exactly as written. */
export const MANIFESTATION_CATEGORIES = [
  { code: 'cleaning_reinforcement', label: 'SOLICITAR REFORÇO NA LIMPEZA' },
  { code: 'caretaking_attention', label: 'SOLICITAR ATENÇÃO NA ZELADORIA' },
  { code: 'improvement_suggestion', label: 'SUGERIR UMA MELHORIA' },
  { code: 'compliment', label: 'REGISTRAR UM ELOGIO' },
] as const;
