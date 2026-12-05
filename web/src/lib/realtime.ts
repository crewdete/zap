import { useEffect, useRef, useState } from 'react';
import { getSupabase } from './supabase';

/**
 * Live updates through Supabase Realtime (postgres_changes). Every subscriber only receives
 * rows its RLS policies allow. Changes are not applied from the payload: they trigger a
 * reload of the page's own query (debounced), so what is shown is always what the database
 * returns to this user right now.
 *
 * Reconnection: supabase-js reconnects the socket by itself; when a channel comes back after
 * an error, timeout or close, or the browser goes back online / the tab becomes visible
 * again, the page reloads once to catch up on anything missed while disconnected.
 */

export interface LiveTable {
  table: 'occurrences' | 'occurrence_events' | 'notifications';
  /** PostgREST-style filter, e.g. "condominium_id=eq.<uuid>". */
  filter?: string;
}

export type LiveStatus = 'connecting' | 'live' | 'offline';

const DEBOUNCE_MS = 250;
let channelSeq = 0;

export function useLiveReload(tables: LiveTable[] | null, onChange: () => void): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const callback = useRef(onChange);
  useEffect(() => {
    callback.current = onChange;
  }, [onChange]);
  const key = tables ? JSON.stringify(tables) : null;

  useEffect(() => {
    if (!key) return;
    const specs = JSON.parse(key) as LiveTable[];
    const supabase = getSupabase();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wasDown = false;
    const fire = () => {
      clearTimeout(timer);
      timer = setTimeout(() => callback.current(), DEBOUNCE_MS);
    };
    let channel = supabase.channel(`live-${++channelSeq}`);
    for (const spec of specs) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: spec.table, filter: spec.filter },
        fire,
      );
    }
    channel.subscribe((state) => {
      if (state === 'SUBSCRIBED') {
        setStatus('live');
        if (wasDown) fire();
        wasDown = false;
      } else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT' || state === 'CLOSED') {
        setStatus('offline');
        wasDown = true;
      }
    });
    const onVisible = () => {
      if (document.visibilityState === 'visible') fire();
    };
    window.addEventListener('online', fire);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', fire);
      document.removeEventListener('visibilitychange', onVisible);
      void supabase.removeChannel(channel);
    };
  }, [key]);

  return status;
}
