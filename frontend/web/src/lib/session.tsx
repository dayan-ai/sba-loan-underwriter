"use client";

/*
 * Client-side session state, hydrated from the same-origin cookie session the
 * API (frontend/index.mjs) owns -- this component holds only what /api/me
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
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [meState, setMeState] = useState<Me | null>(null);

  // Not signed in, session expired, or no organization assigned all land on
  // the same /login screen.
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

  const signIn = useCallback(async (email: string, password: string) => {
    const m = await apiLogin(email, password);
    setMeState(m);
    setStatus("authenticated");
  }, []);

  const signOut = useCallback(async () => {
    try {
      await apiLogout();
    } catch {
      // Best effort -- the cookies are cleared server-side regardless of
      // whether this response is ever seen.
    }
    setMeState(null);
    setStatus("unauthenticated");
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({ status, me: meState, signIn, signOut }),
    [status, meState, signIn, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession() must be called within <SessionProvider>.");
  return ctx;
}
