"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { API_URL, ApiError, DEMO_ONLY, HttpApi, type Api } from "./api";
import { DemoApi } from "./demo";
import type { LiveEvent, Session } from "./types";

export type Mode = "demo" | "live";
type Theme = "dark" | "light";
interface Toast { id: number; kind: "ok" | "bad" | "warn" | "info"; text: string }

interface AppState {
  ready: boolean;
  mode: Mode;
  api: Api;
  session: Session | null;
  theme: Theme;
  liveConnected: boolean;
  setSession(s: Session | null): void;
  setMode(m: Mode): void;
  toggleTheme(): void;
  logout(): void;
  toast(text: string, kind?: Toast["kind"]): void;
  fail(e: unknown): void;
  toasts: Toast[];
  dismiss(id: number): void;
}

const Ctx = createContext<AppState | null>(null);
const MODE_KEY = "netpulse-mode";
const SESSION_KEY = (m: Mode) => `netpulse-session-${m}`;

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [mode, setModeState] = useState<Mode>("demo");
  const [session, setSessionState] = useState<Session | null>(null);
  const [theme, setTheme] = useState<Theme>("dark");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [liveConnected, setLiveConnected] = useState(false);
  const toastSeq = useRef(0);

  useEffect(() => {
    const m = DEMO_ONLY ? "demo" : (localStorage.getItem(MODE_KEY) as Mode) || (API_URL ? "live" : "demo");
    setModeState(m);
    const raw = localStorage.getItem(SESSION_KEY(m));
    if (raw) {
      try {
        setSessionState(JSON.parse(raw));
      } catch {
        /* ignore */
      }
    }
    setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
    setReady(true);
  }, []);

  const setSession = useCallback((s: Session | null) => {
    setSessionState(s);
    const key = SESSION_KEY(mode);
    if (s) localStorage.setItem(key, JSON.stringify(s));
    else localStorage.removeItem(key);
  }, [mode]);

  const logout = useCallback(() => setSession(null), [setSession]);

  const api = useMemo<Api>(() => {
    if (mode === "demo") {
      const d = new DemoApi();
      if (session) d.setSession(session.token);
      return d;
    }
    return new HttpApi(session?.token ?? null, () => {
      localStorage.removeItem(SESSION_KEY("live"));
      setSessionState(null);
    });
  }, [mode, session?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!session || !api.onConnection) return;
    return api.onConnection(setLiveConnected);
  }, [api, session]);

  useEffect(() => () => { if (api instanceof HttpApi) api.close(); }, [api]);

  const setMode = useCallback((m: Mode) => {
    localStorage.setItem(MODE_KEY, m);
    setModeState(m);
    const raw = localStorage.getItem(SESSION_KEY(m));
    let s: Session | null = raw ? JSON.parse(raw) : null;
    if (!s && m === "demo") {
      s = DemoApi.quickSession("tenant");
      localStorage.setItem(SESSION_KEY("demo"), JSON.stringify(s));
    }
    setSessionState(s);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((t) => {
      const next = t === "dark" ? "light" : "dark";
      document.documentElement.classList.toggle("dark", next === "dark");
      localStorage.setItem("netpulse-theme", next);
      return next;
    });
  }, []);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const toast = useCallback((text: string, kind: Toast["kind"] = "ok") => {
    const id = ++toastSeq.current;
    setToasts((ts) => [...ts.slice(-4), { id, kind, text }]);
    setTimeout(() => dismiss(id), kind === "bad" ? 7000 : 4500);
  }, [dismiss]);
  const fail = useCallback((e: unknown) => {
    toast(e instanceof ApiError || e instanceof Error ? e.message : "حدث خطأ غير متوقع", "bad");
  }, [toast]);

  const value: AppState = { ready, mode, api, session, theme, liveConnected, setSession, setMode, toggleTheme, logout, toast, fail, toasts, dismiss };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppProvider");
  return v;
}

/** Subscribe to live events for the lifetime of the component. */
export function useLive(handler: (e: LiveEvent) => void) {
  const { api, session } = useApp();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!session) return;
    return api.subscribe((e) => ref.current(e));
  }, [api, session]);
}

/** Load data with `fn`, expose reload + loading/error states. */
export function useLoad<T>(fn: (api: Api) => Promise<T>, deps: unknown[] = []) {
  const { api, session, fail } = useApp();
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!session) return;
    try {
      const d = await fn(api);
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر التحميل");
      if (!(e instanceof ApiError && e.status === 401)) fail(e);
    } finally {
      setLoading(false);
    }
  }, [api, session, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setLoading(true);
    reload();
  }, [reload]);
  return { data, setData, loading, error, reload };
}

export function useCan(min: "viewer" | "operator" | "admin" | "owner") {
  const { session } = useApp();
  const rank = { viewer: 0, operator: 1, admin: 2, owner: 3, superadmin: 4 } as const;
  return session ? rank[session.user.role] >= rank[min] : false;
}
