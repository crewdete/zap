import { useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router';

/**
 * Display-only list options (filters and sort order) kept in the URL and in this tab's session,
 * so they survive opening a card and coming back, reloads and the back button. They never
 * change or reorder anything in the database.
 */
export type SortOrder = 'newest' | 'oldest';
export const SORT_ORDERS: readonly SortOrder[] = ['newest', 'oldest'];

export function pickOption<T extends string>(
  value: string | null | undefined,
  allowed: readonly T[],
  fallback: T,
): T {
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function stored(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

/** One option: ?param=value, remembered under `storageKey` for this tab. */
export function useViewOption<T extends string>(
  param: string,
  storageKey: string,
  allowed: readonly T[],
  fallback: T,
): [T, (next: T) => void] {
  const [params, setParams] = useSearchParams();
  const value = pickOption(params.get(param) ?? stored(storageKey), allowed, fallback);

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, value);
    } catch {
      // storage unavailable (private mode): the URL still keeps the choice
    }
  }, [storageKey, value]);

  const set = useCallback(
    (next: T) =>
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.set(param, next);
          return p;
        },
        { replace: true },
      ),
    [param, setParams],
  );
  return [value, set];
}
