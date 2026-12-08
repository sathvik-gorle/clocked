"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { buildDaily, type Daily, firstDataDay, overlapByDay } from "@/lib/analytics";
import { getBackend } from "@/lib/backend";
import type { Backend } from "@/lib/backend/types";
import { now as clockNow, setServerOffset, useCoarseNow } from "@/lib/clock";
import { addDays, dayKey, startOfDay } from "@/lib/time";
import { type AuthUser, DEFAULT_CATEGORIES, type Member, type Session, type Snapshot, type Workspace } from "@/lib/types";

type Status = "loading" | "signedOut" | "noWorkspace" | "ready";
export type Toast = { id: number; message: string; kind: "info" | "error" };

type Core = {
  status: Status;
  user: AuthUser | null;
  snap: Snapshot | null;
  online: boolean;
  connected: boolean;
  /** Showing data saved on this device because the server could not be reached. */
  stale: boolean;
  busy: boolean;
  backend: Backend;
  toasts: Toast[];
  toast: (message: string, kind?: Toast["kind"]) => void;
  refresh: () => Promise<void>;
  /** Re-run the boot sequence (after creating or joining a workspace). */
  reload: () => Promise<void>;
  /** Run a write, refresh, and surface any error as a toast. Resolves true on success. */
  run: (fn: (b: Backend) => Promise<unknown>, success?: string) => Promise<boolean>;
  start: (category?: string | null) => Promise<void>;
  stop: (endedAt?: string) => Promise<void>;
  toggle: () => Promise<void>;
  category: string | null;
  setCategory: (c: string | null) => void;
};

const Ctx = createContext<Core | null>(null);

export function useCore(): Core {
  const c = useContext(Ctx);
  if (!c) throw new Error("AppProvider missing");
  return c;
}

export type Ready = Core & {
  workspace: Workspace;
  tz: string;
  me: Member;
  /** The roommate — first other member, if anyone has joined yet. */
  mate: Member | null;
  /** Me first, then everyone else in join order. */
  members: Member[];
  userIds: string[];
  sessions: Session[];
  today: string;
  daily: Daily;
  /** Seconds both were focusing at once, per day (me × mate). */
  overlap: Map<string, number>;
  firstDay: string | null;
  categories: string[];
  active: (userId: string) => Session | null;
  memberOf: (userId: string) => Member | undefined;
};

/** For screens rendered behind the gate, where a workspace is guaranteed. */
export function useApp(): Ready {
  const core = useCore();
  const coarse = useCoarseNow();
  const snap = core.snap;
  const userId = core.user?.id;
  const derived = useMemo(() => {
    if (!snap || !userId) return null;
    const tz = snap.workspace.timezone;
    const me = snap.members.find((m) => m.user_id === userId) ?? snap.members[0];
    const others = snap.members.filter((m) => m.user_id !== me.user_id);
    const members = [me, ...others];
    const mate = others[0] ?? null;
    const daily = buildDaily(snap.sessions, snap.dailyTotals, tz, coarse);
    const used = new Set<string>();
    for (const s of snap.sessions) if (s.category) used.add(s.category);
    const activeBy = new Map<string, Session>();
    for (const s of snap.sessions) if (!s.ended_at) activeBy.set(s.user_id, s);
    return {
      workspace: snap.workspace,
      tz,
      me,
      mate,
      members,
      userIds: members.map((m) => m.user_id),
      sessions: snap.sessions,
      today: dayKey(coarse, tz),
      daily,
      overlap: mate ? overlapByDay(snap.sessions, me.user_id, mate.user_id, tz, coarse) : new Map<string, number>(),
      firstDay: firstDataDay(daily),
      categories: [...new Set([...DEFAULT_CATEGORIES, ...[...used].sort()])],
      active: (id: string) => activeBy.get(id) ?? null,
      memberOf: (id: string) => snap.members.find((m) => m.user_id === id),
    };
  }, [snap, userId, coarse]);
  if (!derived) throw new Error("useApp used before the workspace loaded");
  return useMemo(() => ({ ...core, ...derived }), [core, derived]);
}

/**
 * A user's focus time for the local day containing `now`, exact to the
 * millisecond: timestamped sessions clipped to the day, plus untimed totals.
 */
export function liveDaySeconds(snap: Snapshot, userId: string, now: number): number {
  const tz = snap.workspace.timezone;
  const day = dayKey(now, tz);
  const lo = startOfDay(day, tz);
  const hi = startOfDay(addDays(day, 1), tz);
  let seconds = 0;
  for (let i = snap.sessions.length - 1; i >= 0; i--) {
    const s = snap.sessions[i];
    const a = Date.parse(s.started_at);
    if (a < lo - 14 * 86400000) break; // sorted by start; nothing older can reach today
    if (s.user_id !== userId) continue;
    const b = s.ended_at ? Date.parse(s.ended_at) : Math.max(now, a);
    const start = Math.max(a, lo);
    const end = Math.min(b, hi);
    if (end > start) seconds += (end - start) / 1000;
  }
  for (const t of snap.dailyTotals) if (t.user_id === userId && t.day === day) seconds += t.seconds;
  return seconds;
}

const CATEGORY_KEY = "clocked.category";
const SNAPSHOT_KEY = "clocked.snapshot";

// A small, deliberate cache: the signed-in person's own recent workspace data,
// on their own device, so a running timer still shows when the app is opened
// offline. Trimmed to recent weeks and cleared on sign-out.
function saveSnapshot(userId: string, snap: Snapshot) {
  try {
    const cutoff = clockNow() - 42 * 86400000;
    const recent = { ...snap, sessions: snap.sessions.filter((s) => !s.ended_at || Date.parse(s.ended_at) > cutoff) };
    const day = dayKey(cutoff, snap.workspace.timezone);
    recent.dailyTotals = snap.dailyTotals.filter((t) => t.day >= day);
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ userId, snap: recent }));
  } catch {}
}
function readSnapshot(userId: string): Snapshot | null {
  try {
    const saved = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? "null") as { userId: string; snap: Snapshot } | null;
    return saved?.userId === userId ? saved.snap : null;
  } catch {
    return null;
  }
}

// Resolved lazily so nothing touches browser storage during prerender: every
// call happens inside an effect or an event handler.
const backend: Backend = new Proxy({} as Backend, {
  get: (_target, prop) => getBackend()[prop as keyof Backend],
});

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

let categoryCache: string | null | undefined;
const categoryListeners = new Set<() => void>();
const readCategory = () => (categoryCache === undefined ? (categoryCache = localStorage.getItem(CATEGORY_KEY)) : categoryCache);
function subscribeCategory(cb: () => void) {
  categoryListeners.add(cb);
  return () => categoryListeners.delete(cb);
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const [connected, setConnected] = useState(true);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const category = useSyncExternalStore(subscribeCategory, readCategory, () => null);

  const wsId = useRef<string | null>(null);
  const userRef = useRef<AuthUser | null>(null);
  const loading = useRef(false);
  const dirty = useRef(false);
  const busyRef = useRef(false);
  const snapRef = useRef<Snapshot | null>(null);
  useEffect(() => {
    snapRef.current = snap;
  }, [snap]);

  const toast = useCallback((message: string, kind: Toast["kind"] = "info") => {
    const id = Math.floor(performance.now() * 1000);
    setToasts((t) => [...t.slice(-2), { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 6000 : 3200);
  }, []);

  const refresh = useCallback(async () => {
    if (!wsId.current) return;
    if (loading.current) {
      dirty.current = true;
      return;
    }
    loading.current = true;
    try {
      do {
        dirty.current = false;
        const id: string | null = wsId.current;
        if (!id) break;
        const next = await backend.loadSnapshot(id);
        if (wsId.current === id) {
          setSnap(next);
          setStale(false);
          if (userRef.current && backend.mode === "supabase") saveSnapshot(userRef.current.id, next);
        }
      } while (dirty.current);
    } catch {
      // Offline or transient: keep showing what we have; realtime/visibility will retry.
    } finally {
      loading.current = false;
    }
  }, []);

  const syncClock = useCallback(async () => {
    try {
      const before = Date.now();
      const server = await backend.serverNow();
      const after = Date.now();
      setServerOffset(Math.round(server - (before + after) / 2));
    } catch {}
  }, []);

  // Boot + auth changes.
  const load = useCallback(
    async (u: AuthUser | null) => {
      userRef.current = u;
      setUser(u);
      if (!u) {
        wsId.current = null;
        setSnap(null);
        setStatus("signedOut");
        localStorage.removeItem(SNAPSHOT_KEY);
        return;
      }
      try {
        const ws = await backend.findWorkspace();
        if (!ws) {
          wsId.current = null;
          setSnap(null);
          setStatus("noWorkspace");
          return;
        }
        wsId.current = ws.id;
        const [next] = await Promise.all([backend.loadSnapshot(ws.id), syncClock()]);
        setSnap(next);
        setStale(false);
        setStatus("ready");
        if (backend.mode === "supabase") saveSnapshot(u.id, next);
      } catch (e) {
        const saved = readSnapshot(u.id);
        if (saved) {
          // Unreachable server: show what this device last saw. Timers still read
          // correctly because they are derived from their start timestamps.
          wsId.current = saved.workspace.id;
          setSnap(saved);
          setStale(true);
          setStatus("ready");
          return;
        }
        toast(e instanceof Error ? e.message : "Could not load your workspace.", "error");
        setStatus((s) => (s === "loading" ? "signedOut" : s));
      }
    },
    [syncClock, toast],
  );

  useEffect(() => {
    let cancelled = false;
    void backend.getUser().then((u) => {
      if (!cancelled) void load(u);
    });
    const off = backend.onAuthChange((u) => {
      if (u?.id !== userRef.current?.id) void load(u);
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [load]);

  // Realtime + safety nets.
  const workspaceId = snap?.workspace.id;
  useEffect(() => {
    if (!workspaceId) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const changed = () => {
      clearTimeout(t);
      t = setTimeout(() => void refresh(), 120);
    };
    const off = backend.subscribe(workspaceId, changed, setConnected);
    const visible = () => {
      if (document.visibilityState === "visible") {
        void refresh();
        void syncClock();
      }
    };
    const poll = setInterval(() => document.visibilityState === "visible" && void refresh(), 5 * 60000);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", visible);
    return () => {
      off();
      clearTimeout(t);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", visible);
    };
  }, [workspaceId, refresh, syncClock]);

  const setCategory = useCallback((c: string | null) => {
    categoryCache = c;
    if (c) localStorage.setItem(CATEGORY_KEY, c);
    else localStorage.removeItem(CATEGORY_KEY);
    categoryListeners.forEach((l) => l());
  }, []);

  const reload = useCallback(() => load(userRef.current), [load]);

  const run = useCallback<Core["run"]>(
    async (fn, success) => {
      try {
        await fn(backend);
        await refresh();
        if (success) toast(success);
        return true;
      } catch (e) {
        toast(e instanceof Error ? e.message : "Something went wrong.", "error");
        return false;
      }
    },
    [refresh, toast],
  );

  // Start/stop: guarded against double clicks, optimistic, and idempotent on the server.
  const timerOp = useCallback(
    async (optimistic: (s: Snapshot, uid: string) => Snapshot, op: () => Promise<unknown>) => {
      const s = snapRef.current;
      const u = userRef.current;
      if (busyRef.current || !s || !u) return;
      if (!navigator.onLine) {
        toast("You're offline. Start and pause need a connection — a running timer keeps counting.", "error");
        return;
      }
      busyRef.current = true;
      setBusy(true);
      setSnap(optimistic(s, u.id));
      try {
        await op();
      } catch (e) {
        toast(e instanceof Error ? e.message : "Could not update the timer.", "error");
      } finally {
        await refresh();
        busyRef.current = false;
        setBusy(false);
      }
    },
    [refresh, toast],
  );

  const start = useCallback<Core["start"]>(
    async (cat) => {
      const chosen = cat === undefined ? category : cat;
      await timerOp(
        (s, uid) => {
          if (s.sessions.some((x) => x.user_id === uid && !x.ended_at)) return s;
          const at = new Date(clockNow()).toISOString();
          const temp: Session = {
            id: "optimistic",
            workspace_id: s.workspace.id,
            user_id: uid,
            started_at: at,
            ended_at: null,
            category: chosen,
            note: null,
            source: "timer",
            created_at: at,
            updated_at: at,
          };
          return { ...s, sessions: [...s.sessions, temp] };
        },
        () => backend.startSession(snapRef.current!.workspace.id, chosen),
      );
    },
    [category, timerOp],
  );

  const stop = useCallback<Core["stop"]>(
    async (endedAt) => {
      await timerOp(
        (s, uid) => ({
          ...s,
          sessions: s.sessions.map((x) =>
            x.user_id === uid && !x.ended_at
              ? { ...x, ended_at: endedAt ?? new Date(Math.max(clockNow(), Date.parse(x.started_at) + 1000)).toISOString() }
              : x,
          ),
        }),
        () => backend.stopSession(endedAt),
      );
    },
    [timerOp],
  );

  const toggle = useCallback(async () => {
    const s = snapRef.current;
    const u = userRef.current;
    if (!s || !u) return;
    if (s.sessions.some((x) => x.user_id === u.id && !x.ended_at)) await stop();
    else await start();
  }, [start, stop]);

  const value = useMemo<Core>(
    () => ({
      status,
      user,
      snap,
      online,
      connected,
      stale,
      busy,
      backend,
      toasts,
      toast,
      refresh,
      reload,
      run,
      start,
      stop,
      toggle,
      category,
      setCategory,
    }),
    [status, user, snap, online, connected, stale, busy, toasts, toast, refresh, reload, run, start, stop, toggle, category, setCategory],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
