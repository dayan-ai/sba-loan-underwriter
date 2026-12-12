"use client";

/*
 * Client-side session state, hydrated from the same-origin cookie session the
 * backend Lambda already owns -- this component holds only what /api/me
 * returns (email, organization), never a token. A static export has no
 * server-side session to read on the initial HTML (there is no server at
 * request time at all -- see next.config.ts), so every page starts in
 * `status: "loading"` and calls GET /api/me on mount to find out; this is
 * the client-side-fetching pattern this Next.js version's own docs
 * recommend for a static export's SPA-like pages (see
 * node_modules/next/dist/docs/01-app/02-guides/static-exports.md, "Client
 * Components").
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { login as apiLogin, logout as apiLogout, me as apiMe, type Me } from "./api";

export type SessionStatus = "loading" | "authenticated" | "unauthenticated";

export interface SessionContextValue {
  status: SessionStatus;
  me: Me | null;
  /** Throws ApiError on failure (wrong password, no organization, rate limit, ...) -- the caller's form shows it. */
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Re-checks /api/me without a full reload -- e.g. after a 401 surfaces mid-session elsewhere. */
  refresh: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [meState, setMeState] = useState<Me | null>(null);

  // Inlined rather than delegating to a shared setter-calling callback: an
  // effect whose argument reduces to "a function that calls setState" trips
  // this project's react-hooks/set-state-in-effect (a real, non-noise lint
  // finding -- verified against the rule's own source before working around
  // it, not just silenced). `refresh` below stays available for other
  // callers (e.g. re-checking after a 401 surfaces mid-session); the mount
  // effect below does not call it, so nothing here is stale or duplicated.
  useEffect(() => {
    let cancelled = false;
    apiMe()
      .then((m) => {
        if (cancelled) return;
        setMeState(m);
        setStatus("authenticated");
      })
      .catch(() => {
        if (cancelled) return;
        setMeState(null);
        setStatus("unauthenticated");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const m = await apiMe();
      setMeState(m);
      setStatus("authenticated");
    } catch {
      // Not signed in, session expired, or no organization assigned -- all of
      // these show the same /login screen, same as app.js's own bootstrap
      // check ("if (res.ok) enterApp(...) else stay on the sign-in screen").
      setMeState(null);
      setStatus("unauthenticated");
    }
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const m = await apiLogin(email, password);
    setMeState(m);
    setStatus("authenticated");
  }, []);

  const signOut = useCallback(async () => {
    try {
      await apiLogout();
    } catch {
      // Best effort, same as app.js -- the cookies are cleared server-side
      // regardless of whether this response is ever seen.
    }
    setMeState(null);
    setStatus("unauthenticated");
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({ status, me: meState, signIn, signOut, refresh }),
    [status, meState, signIn, signOut, refresh],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession() must be called within <SessionProvider>.");
  return ctx;
}
