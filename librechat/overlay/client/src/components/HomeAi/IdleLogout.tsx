/**
 * Home AI: signs the member out after a stretch without any activity (10 minutes by default,
 * IDLE_LOGOUT_MINUTES on the server; 0 turns it off).
 *
 * The time of the last click, key press, touch, scroll or mouse move is kept in localStorage, so
 * every open tab shares it: working in one tab keeps the others signed in, and when the time is up
 * every tab signs out. Because it is stored, it also covers the cases where no timer is running:
 * a laptop that slept, a tab left in the background, or a browser that brought back its last
 * session (and its cookies) on start. A page that opens with a stale or missing time therefore
 * signs straight out instead of continuing the old session.
 *
 * Activity on the sign-in pages counts too, so a fresh sign-in starts with a fresh time.
 */
import { useCallback, useEffect, useRef } from 'react';
import { request } from 'librechat-data-provider';
import { useQuery } from '@tanstack/react-query';

export const LAST_ACTIVITY_KEY = 'homeai:lastActivity';
const DEFAULT_IDLE_MINUTES = 10;
const CHECK_EVERY_MS = 10_000;
const WRITE_AT_MOST_EVERY_MS = 5_000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll', 'mousemove'];
const AUTH_PAGES = /^\/(login|register|forgot-password|reset-password|verify)(\/|$)/;

function readLastActivity(): number | null {
  try {
    const value = Number(window.localStorage.getItem(LAST_ACTIVITY_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeLastActivity(at: number) {
  try {
    window.localStorage.setItem(LAST_ACTIVITY_KEY, String(at));
  } catch {
    // Storage blocked: the in-tab timer below still works for this tab.
  }
}

function useIdleMinutes(enabled: boolean) {
  return useQuery<{ idleMinutes: number }>(
    ['homeai', 'session'],
    () => request.get('/api/homeai/session'),
    { enabled, staleTime: Infinity, refetchOnWindowFocus: false, retry: 1 },
  );
}

type Props = {
  isAuthenticated: boolean;
  logout: (redirect?: string) => void;
};

export default function IdleLogout({ isAuthenticated, logout }: Props) {
  const settings = useIdleMinutes(isAuthenticated);
  const idleMinutes = settings.isError
    ? DEFAULT_IDLE_MINUTES
    : settings.data?.idleMinutes ?? (settings.isSuccess ? DEFAULT_IDLE_MINUTES : null);

  /** Activity this tab saw, for when localStorage cannot be written. */
  const lastSeen = useRef<number | null>(null);
  const lastWritten = useRef(0);
  /** The last activity as it was stored when the page opened, before this page saw any. */
  const lastAtOpen = useRef<number | null | undefined>(undefined);
  if (lastAtOpen.current === undefined) {
    lastAtOpen.current = readLastActivity();
  }
  /** Whether the page opened on a session that was already idle too long (or never recorded);
   *  null until the first check knows the limit. A stale session is not revived by new activity:
   *  only activity on a sign-in page (that is, a new sign-in) starts a fresh one. */
  const openedStale = useRef<boolean | null>(null);
  const loggingOut = useRef(false);

  const onActivity = useCallback(() => {
    if (AUTH_PAGES.test(window.location.pathname)) {
      openedStale.current = false;
      loggingOut.current = false;
    } else if (openedStale.current !== false) {
      return;
    }
    const now = Date.now();
    lastSeen.current = now;
    if (now - lastWritten.current >= WRITE_AT_MOST_EVERY_MS) {
      lastWritten.current = now;
      writeLastActivity(now);
    }
  }, []);

  useEffect(() => {
    const options = { capture: true, passive: true };
    ACTIVITY_EVENTS.forEach((name) => window.addEventListener(name, onActivity, options));
    return () => ACTIVITY_EVENTS.forEach((name) => window.removeEventListener(name, onActivity, options));
  }, [onActivity]);

  const check = useCallback(() => {
    if (!isAuthenticated || idleMinutes == null || idleMinutes <= 0 || loggingOut.current) {
      return;
    }
    const limit = idleMinutes * 60_000;
    const now = Date.now();
    if (openedStale.current == null) {
      const atOpen = lastAtOpen.current ?? null;
      openedStale.current = atOpen == null || now - atOpen >= limit;
    }
    const last = Math.max(readLastActivity() ?? 0, lastSeen.current ?? 0) || null;
    if (openedStale.current || last == null || now - last >= limit) {
      loggingOut.current = true;
      openedStale.current = true;
      logout('/login');
    }
  }, [isAuthenticated, idleMinutes, logout]);

  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }
    check();
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    const onWake = () => {
      if (document.visibilityState !== 'hidden') {
        check();
      }
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('pageshow', onWake);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('pageshow', onWake);
    };
  }, [isAuthenticated, check]);

  return null;
}
