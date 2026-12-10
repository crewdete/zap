/**
 * Texts of browser push notifications (docs/NOTIFICATION_SYSTEM.md § 3). Lock-screen safe:
 * only the kind of event and the protocol, never the condominium, environment, the resident's
 * observation or any attachment. Details load after opening, under RLS.
 * Pure TypeScript (no Deno APIs) so the web unit tests check it too.
 */

export const PUSH_TYPES = [
  'created',
  'assumed',
  'in_execution',
  'completed',
  'acknowledged',
  'closed',
  'reopened',
  'feedback',
] as const;
export type PushType = (typeof PUSH_TYPES)[number];
export type PushLocale = 'pt-BR' | 'en' | 'es';

const TITLES: Record<PushLocale, Record<PushType, string>> = {
  'pt-BR': {
    created: 'Nova manifestação',
    assumed: 'Ocorrência assumida',
    in_execution: 'Ocorrência em execução',
    completed: 'Ocorrência concluída',
    acknowledged: 'Coordenação ciente',
    closed: 'OCORRÊNCIA ENCERRADA!',
    reopened: 'Ocorrência reaberta',
    feedback: 'Novo elogio ou sugestão',
  },
  en: {
    created: 'New manifestation',
    assumed: 'Occurrence assumed',
    in_execution: 'Occurrence in execution',
    completed: 'Occurrence completed',
    acknowledged: 'Coordinator acknowledged',
    closed: 'OCCURRENCE CLOSED!',
    reopened: 'Occurrence reopened',
    feedback: 'New compliment or suggestion',
  },
  es: {
    created: 'Nueva manifestación',
    assumed: 'Ocurrencia asumida',
    in_execution: 'Ocurrencia en ejecución',
    completed: 'Ocurrencia concluida',
    acknowledged: 'Coordinación enterada',
    closed: '¡OCURRENCIA CERRADA!',
    reopened: 'Ocurrencia reabierta',
    feedback: 'Nuevo elogio o sugerencia',
  },
};

const BODY: Record<PushLocale, string> = {
  'pt-BR': 'Protocolo {protocol}. Toque para abrir.',
  en: 'Protocol {protocol}. Tap to open.',
  es: 'Protocolo {protocol}. Toque para abrir.',
};

export interface PushPayload {
  title: string;
  body: string;
  /** Deep link inside the app; the app routes it to the right area after login. */
  url: string;
  /** Collapses repeated notifications about the same occurrence (or feedback item) on the device. */
  tag: string;
  notificationId: string;
}

export function pushPayload(input: {
  type: string;
  locale: string;
  protocol: string;
  /** The occurrence id, or for type 'feedback' the manifestation (compliment / suggestion) id. */
  occurrenceId: string;
  notificationId: string;
}): PushPayload {
  const locale: PushLocale = input.locale === 'en' || input.locale === 'es' ? input.locale : 'pt-BR';
  const type = (PUSH_TYPES as readonly string[]).includes(input.type) ? (input.type as PushType) : 'created';
  const protocol = /^ZP-[0-9]{4}-[0-9A-Z]{6}$/.test(input.protocol) ? input.protocol : '';
  return {
    title: TITLES[locale][type],
    body: BODY[locale].replace('{protocol}', protocol),
    url:
      type === 'feedback'
        ? `/feedback/${encodeURIComponent(input.occurrenceId)}`
        : `/occurrences/${encodeURIComponent(input.occurrenceId)}`,
    tag: `${type === 'feedback' ? 'feedback' : 'occurrence'}-${input.occurrenceId}`,
    notificationId: input.notificationId,
  };
}
