import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { OCCURRENCE_LOCATION_COLUMNS, type OccurrenceLocation } from '../lib/location';
import { useAuth } from '../auth/AuthProvider';
import { isDesktopApp } from '../lib/publicUrl';
import { notificationsAllowed } from '../desktop/preferences';
import { getSupabase } from '../lib/supabase';
import { useLiveReload, type LiveStatus } from '../lib/realtime';
import {
  enablePush,
  pushPermission,
  pushSupport,
  registerServiceWorker,
  syncPushSubscription,
  type PushPermission,
  type PushSupport,
} from './push';

/**
 * Internal notifications (always available, BR-45) + the browser push state of this device.
 * The list and the unread counter come from the database under RLS (own rows, accessible
 * condominiums only) and refresh live through Realtime.
 */

export type NotificationType =
  | 'created'
  | 'assumed'
  | 'in_execution'
  | 'completed'
  | 'acknowledged'
  | 'closed'
  | 'reopened'
  /** A compliment or suggestion was received (Elogios e Sugestões, BR-110). */
  | 'feedback';

export interface AppNotification {
  id: string;
  type: NotificationType;
  created_at: string;
  read_at: string | null;
  /** Set for occurrence notifications. */
  occurrence_id: string | null;
  /** Set for feedback notifications (the compliment or suggestion). */
  manifestation_id: string | null;
  condominium_id: string;
  occurrences: { protocol: string } | null;
  manifestations: { protocol: string; category: string } | null;
  condominiums: { name: string } | null;
  /** Original vs current location of the occurrence (Phase 08). */
  location?: OccurrenceLocation;
}

interface NotificationsValue {
  items: AppNotification[];
  unread: number;
  /** Unread compliments and suggestions (Elogios e Sugestões navigation badge). */
  feedbackUnread: number;
  /**
   * Occurrences with at least one unread notification for this user (Ocorrências navigation
   * badge). Read state is per user; opening an occurrence marks all of its notifications read.
   */
  occurrencesUnread: number;
  loaded: boolean;
  /** Increments whenever the user's notifications change (pages reload their counters). */
  version: number;
  live: LiveStatus;
  markRead: (opts: {
    ids?: string[];
    occurrenceId?: string;
    manifestationId?: string;
  }) => Promise<void>;
  markAllRead: () => Promise<void>;
  push: { support: PushSupport; permission: PushPermission; subscribed: boolean };
  enable: () => Promise<PushPermission>;
}

const Ctx = createContext<NotificationsValue | null>(null);
const LIST_LIMIT = 30;
/** Unread occurrence notifications read to count occurrences (the badge shows 99+ beyond). */
const OCCURRENCE_UNREAD_LIMIT = 1000;

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuth();
  const userId = profile?.id ?? null;
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [feedbackUnread, setFeedbackUnread] = useState(0);
  const [occurrencesUnread, setOccurrencesUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [version, setVersion] = useState(0);
  const [permission, setPermission] = useState<PushPermission>(() => pushPermission());
  const [subscribed, setSubscribed] = useState(false);
  const support = useMemo(() => pushSupport(), []);

  const fetchAll = useCallback(async () => {
    if (!userId) return null;
    const supabase = getSupabase();
    const [list, count, feedback, occurrences] = await Promise.all([
      supabase
        .from('notifications')
        .select(
          'id, type, created_at, read_at, occurrence_id, manifestation_id, condominium_id, ' +
            'occurrences(protocol), manifestations(protocol, category), condominiums(name)',
        )
        .eq('recipient_id', userId)
        .order('created_at', { ascending: false })
        .limit(LIST_LIMIT),
      supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_id', userId)
        .is('read_at', null),
      supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_id', userId)
        .not('manifestation_id', 'is', null)
        .is('read_at', null),
      // Unread occurrence notifications (RLS: own, in an accessible condominium), counted
      // per occurrence: several unread updates of one occurrence count once.
      supabase
        .from('notifications')
        .select('occurrence_id')
        .eq('recipient_id', userId)
        .not('occurrence_id', 'is', null)
        .is('read_at', null)
        .limit(OCCURRENCE_UNREAD_LIMIT),
    ]);
    let items = list.error ? null : ((list.data ?? []) as unknown as AppNotification[]);
    if (items?.length) {
      const ids = [
        ...new Set(items.map((n) => n.occurrence_id).filter((id): id is string => !!id)),
      ];
      const locs = await supabase
        .from('occurrence_locations')
        .select(OCCURRENCE_LOCATION_COLUMNS)
        .in('occurrence_id', ids);
      if (!locs.error) {
        const byId = new Map(
          (locs.data as unknown as OccurrenceLocation[]).map((l) => [l.occurrence_id, l]),
        );
        items = items.map((n) => ({
          ...n,
          location: n.occurrence_id ? byId.get(n.occurrence_id) : undefined,
        }));
      }
    }
    return {
      items,
      unread: count.error ? null : (count.count ?? 0),
      feedbackUnread: feedback.error ? null : (feedback.count ?? 0),
      occurrencesUnread: occurrences.error
        ? null
        : new Set((occurrences.data as { occurrence_id: string }[]).map((n) => n.occurrence_id))
            .size,
    };
  }, [userId]);

  const apply = useCallback((r: Awaited<ReturnType<typeof fetchAll>>) => {
    if (!r) return;
    if (r.items) setItems(r.items);
    if (r.unread !== null) setUnread(r.unread);
    if (r.feedbackUnread !== null) setFeedbackUnread(r.feedbackUnread);
    if (r.occurrencesUnread !== null) setOccurrencesUnread(r.occurrencesUnread);
    setLoaded(true);
    setVersion((v) => v + 1);
  }, []);

  const load = useCallback(() => fetchAll().then(apply), [fetchAll, apply]);

  useEffect(() => {
    let active = true;
    void fetchAll().then((r) => active && apply(r));
    return () => {
      active = false;
    };
  }, [fetchAll, apply]);

  // Windows app: a new unread notification flashes the taskbar button (visual only, no sound)
  // while the window is not in front, if "Permitir notificações" is on. Each notification
  // flashes once; the flash stops when the window is focused or nothing is left unread.
  // Notifications already there at start-up are not repeated.
  const newestSeen = useRef<string | null>(null);
  useEffect(() => {
    if (!loaded || !isDesktopApp()) return;
    const newest = items[0]?.created_at ?? '';
    if (newestSeen.current === null) {
      newestSeen.current = newest;
      return;
    }
    const since = newestSeen.current;
    const fresh = items.some((n) => !n.read_at && n.created_at > since);
    if (newest > since) newestSeen.current = newest;
    if (!fresh || !notificationsAllowed()) return;
    void import('../desktop/bridge').then(async (m) => {
      if (!(await m.windowFocused())) await m.attention(true);
    });
  }, [items, loaded]);
  useEffect(() => {
    if (loaded && isDesktopApp() && unread === 0) {
      void import('../desktop/bridge').then((m) => m.attention(false));
    }
  }, [loaded, unread]);

  const live = useLiveReload(
    userId ? [{ table: 'notifications', filter: `recipient_id=eq.${userId}` }] : null,
    () => void load(),
  );

  // Service Worker for push clicks; re-bind an existing permission to this user (no prompt).
  useEffect(() => {
    if (!userId || support !== 'ok') return;
    let active = true;
    void registerServiceWorker();
    void syncPushSubscription().then((ok) => active && setSubscribed(ok));
    const onMessage = (e: MessageEvent) => {
      if ((e.data as { type?: string } | null)?.type === 'push-subscription-change') {
        void syncPushSubscription().then((ok) => active && setSubscribed(ok));
      }
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => {
      active = false;
      navigator.serviceWorker?.removeEventListener('message', onMessage);
    };
  }, [userId, support]);

  const markRead = useCallback(
    async ({
      ids,
      occurrenceId,
      manifestationId,
    }: {
      ids?: string[];
      occurrenceId?: string;
      manifestationId?: string;
    }) => {
      const { data } = await getSupabase().rpc('notifications_mark_read', {
        p_ids: ids ?? null,
        p_occurrence_id: occurrenceId ?? null,
        p_manifestation_id: manifestationId ?? null,
      });
      if (typeof data === 'number' && data > 0) await load();
    },
    [load],
  );

  const markAllRead = useCallback(() => markRead({}), [markRead]);

  const enable = useCallback(async () => {
    try {
      const result = await enablePush();
      setPermission(result);
      setSubscribed(result === 'granted');
      return result;
    } catch {
      setPermission(pushPermission());
      setSubscribed(false);
      return pushPermission();
    }
  }, []);

  const value = useMemo<NotificationsValue>(
    () => ({
      items,
      unread,
      feedbackUnread,
      occurrencesUnread,
      loaded,
      version,
      live,
      markRead,
      markAllRead,
      push: { support, permission, subscribed },
      enable,
    }),
    [
      items,
      unread,
      feedbackUnread,
      occurrencesUnread,
      loaded,
      version,
      live,
      markRead,
      markAllRead,
      support,
      permission,
      subscribed,
      enable,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNotifications(): NotificationsValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useNotifications must be used inside NotificationsProvider');
  return v;
}
