"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, DEFAULT_STORAGE, HttpApi, type Api, type Storage } from "./api";
import { BrowserApi } from "./local";
import type { LiveEvent, Session } from "./types";

type Theme = "dark" | "light";
interface Toast { id: number; kind: "ok" | "bad" | "warn" | "info"; text: string }

interface AppState {
  ready: boolean;
  api: Api;
  storage: Storage;
  setStorage(s: Storage): void;
  session: Session | null;
  theme: Theme;
  liveConnected: boolean;
  setSession(s: Session | null): void;
  toggleTheme(): void;
  logout(): void;
  toast(text: string, kind?: Toast["kind"]): void;
  fail(e: unknown): void;
  toasts: Toast[];
  dismiss(id: number): void;
}

const Ctx = createContext<AppState | null>(null);
const STORAGE_KEY = "netpulse-storage";
const SESSION_KEY = (s: Storage) => `netpulse-session-${s}`;

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [storage, setStorageState] = useState<Storage>(DEFAULT_STORAGE);
  const [session, setSessionState] = useState<Session | null>(null);
  const [theme, setTheme] = useState<Theme>("dark");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [liveConnected, setLiveConnected] = useState(false);
  const toastSeq = useRef(0);

  useEffect(() => {
    // Clean up keys left by the old demo build.
    ["netpulse-mode", "netpulse-session-demo", "netpulse-session-live", "netpulse-demo", "netpulse-demo-v1", "netpulse-session"].forEach((k) => localStorage.removeItem(k));
    const st = (localStorage.getItem(STORAGE_KEY) as Storage) || DEFAULT_STORAGE;
    setStorageState(st);
    const raw = localStorage.getItem(SESSION_KEY(st));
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
    if (s) localStorage.setItem(SESSION_KEY(storage), JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY(storage));
  }, [storage]);

  const setStorage = useCallback((st: Storage) => {
    localStorage.setItem(STORAGE_KEY, st);
    setStorageState(st);
    const raw = localStorage.getItem(SESSION_KEY(st));
    setSessionState(raw ? JSON.parse(raw) : null);
  }, []);

  const logout = useCallback(() => setSession(null), [setSession]);

  const api = useMemo<Api>(() => {
    if (storage === "browser") return new BrowserApi(session?.token);
    return new HttpApi(session?.token ?? null, () => {
      localStorage.removeItem(SESSION_KEY("server"));
      setSessionState(null);
    });
  }, [storage, session?.token]);

  useEffect(() => {
    if (!session || !api.onConnection) return;
    return api.onConnection(setLiveConnected);
  }, [api, session]);

  useEffect(() => () => { if (api instanceof HttpApi) api.close(); }, [api]);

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

  const value: AppState = { ready, api, storage, setStorage, session, theme, liveConnected, setSession, toggleTheme, logout, toast, fail, toasts, dismiss };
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
