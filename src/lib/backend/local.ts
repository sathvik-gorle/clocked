// Local demo backend: the whole "database" lives in this browser's
// localStorage and tabs stay in sync over a BroadcastChannel. It applies the
// same rules the Postgres schema does (no overlapping sessions, own rows
// only, admin-only settings) so the UI behaves identically.
import { addDays, dayKey, weekday, zonedToUtc } from "../time";
import { type AuthUser, type DailyTotal, type Member, MEMBER_COLORS, type Session, type Workspace } from "../types";
import { type Backend, BackendError, OVERLAP_MESSAGE } from "./types";

type Db = {
  users: { id: string; email: string; password: string }[];
  workspaces: Workspace[];
  members: Member[];
  sessions: Session[];
  dailyTotals: DailyTotal[];
};

const DB_KEY = "clocked.local.db";
const UID_KEY = "clocked.local.uid";

export interface LocalBackend extends Backend {
  seedSample(): Promise<void>;
  switchUser(userId: string): void;
  reset(): void;
}

const uuid = () => crypto.randomUUID();
const iso = (ms: number) => new Date(ms).toISOString();
const inviteCode = () => uuid().replace(/-/g, "").slice(0, 12).toUpperCase();

export function createLocalBackend(): LocalBackend {
  const read = (): Db => {
    try {
      const raw = localStorage.getItem(DB_KEY);
      if (raw) return JSON.parse(raw) as Db;
    } catch {}
    return { users: [], workspaces: [], members: [], sessions: [], dailyTotals: [] };
  };
  const dataListeners = new Set<() => void>();
  const authListeners = new Set<(u: AuthUser | null) => void>();
  const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("clocked.local") : null;
  channel?.addEventListener("message", () => dataListeners.forEach((l) => l()));

  const write = (db: Db) => {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
    channel?.postMessage("changed");
    dataListeners.forEach((l) => l());
  };

  const currentId = () => sessionStorage.getItem(UID_KEY) ?? localStorage.getItem(UID_KEY);
  const currentUser = (): AuthUser | null => {
    const id = currentId();
    const u = id ? read().users.find((x) => x.id === id) : undefined;
    return u ? { id: u.id, email: u.email } : null;
  };
  const setUser = (id: string | null) => {
    if (id) {
      sessionStorage.setItem(UID_KEY, id);
      localStorage.setItem(UID_KEY, id);
    } else {
      sessionStorage.removeItem(UID_KEY);
      localStorage.removeItem(UID_KEY);
    }
    const u = currentUser();
    authListeners.forEach((l) => l(u));
  };
  const me = () => {
    const u = currentUser();
    if (!u) throw new BackendError("You are signed out.");
    return u.id;
  };
  const requireMember = (db: Db, ws: string, user: string) => {
    const m = db.members.find((x) => x.workspace_id === ws && x.user_id === user);
    if (!m) throw new BackendError("You don't have permission to do that.", "42501");
    return m;
  };
  const requireAdmin = (db: Db, ws: string) => {
    if (requireMember(db, ws, me()).role !== "admin")
      throw new BackendError("Only a workspace admin can do that.", "42501");
  };
  const assertNoOverlap = (db: Db, user: string, start: number, end: number, ignoreId?: string) => {
    if (end <= start) throw new BackendError("A session has to end after it starts.");
    if (start > Date.now() + 60000 || (end !== Infinity && end > Date.now() + 60000))
      throw new BackendError("A session cannot be in the future.");
    for (const s of db.sessions) {
      if (s.user_id !== user || s.id === ignoreId) continue;
      const a = Date.parse(s.started_at);
      const b = s.ended_at ? Date.parse(s.ended_at) : Infinity;
      if (start < b && a < end) throw new BackendError(OVERLAP_MESSAGE, "23P01");
    }
  };
  const ownSession = (db: Db, id: string) => {
    const s = db.sessions.find((x) => x.id === id);
    if (!s || s.user_id !== me()) throw new BackendError("You can only change your own sessions.", "42501");
    return s;
  };

  return {
    mode: "local",

    async getUser() {
      return currentUser();
    },
    onAuthChange(cb) {
      authListeners.add(cb);
      return () => authListeners.delete(cb);
    },
    async signIn(email, password) {
      const u = read().users.find((x) => x.email === email.trim().toLowerCase());
      if (!u || u.password !== password) throw new BackendError("Wrong email or password.");
      setUser(u.id);
    },
    async signUp(email, password) {
      const db = read();
      const e = email.trim().toLowerCase();
      if (db.users.some((x) => x.email === e)) throw new BackendError("That email already has an account.");
      const u = { id: uuid(), email: e, password };
      db.users.push(u);
      write(db);
      setUser(u.id);
      return { needsConfirmation: false };
    },
    async signOut() {
      setUser(null);
    },
    async serverNow() {
      return Date.now();
    },

    async findWorkspace() {
      const db = read();
      const m = db.members.find((x) => x.user_id === currentId());
      return (m && db.workspaces.find((w) => w.id === m.workspace_id)) ?? null;
    },
    async loadSnapshot(workspaceId) {
      const db = read();
      requireMember(db, workspaceId, me());
      const workspace = db.workspaces.find((w) => w.id === workspaceId);
      if (!workspace) throw new BackendError("Workspace not found.");
      return {
        workspace,
        members: db.members.filter((m) => m.workspace_id === workspaceId),
        sessions: db.sessions
          .filter((s) => s.workspace_id === workspaceId)
          .sort((a, b) => a.started_at.localeCompare(b.started_at)),
        dailyTotals: db.dailyTotals.filter((t) => t.workspace_id === workspaceId),
      };
    },
    async createWorkspace(name, displayName, timezone) {
      const db = read();
      const w: Workspace = {
        id: uuid(),
        name: name.trim(),
        timezone,
        shared_weekly_goal_minutes: 3000,
        semester_start: null,
        invite_code: inviteCode(),
        created_by: me(),
        created_at: iso(Date.now()),
      };
      db.workspaces.push(w);
      db.members.push(newMember(w.id, me(), "admin", displayName.trim(), MEMBER_COLORS[0]));
      write(db);
      return w;
    },
    async joinWorkspace(code, displayName) {
      const db = read();
      const clean = code.replace(/[^0-9a-z]/gi, "").toUpperCase();
      const w = db.workspaces.find((x) => x.invite_code === clean);
      if (!w) throw new BackendError("That invite code is not valid.");
      if (!db.members.some((m) => m.workspace_id === w.id && m.user_id === me())) {
        const used = new Set(db.members.filter((m) => m.workspace_id === w.id).map((m) => m.color));
        const color = MEMBER_COLORS.find((c) => !used.has(c)) ?? "#A1A1AA";
        db.members.push(newMember(w.id, me(), "member", displayName.trim(), color));
        write(db);
      }
      return w;
    },
    async rotateInvite(workspaceId) {
      const db = read();
      requireAdmin(db, workspaceId);
      const w = db.workspaces.find((x) => x.id === workspaceId)!;
      w.invite_code = inviteCode();
      write(db);
      return w.invite_code;
    },
    async updateWorkspace(workspaceId, patch) {
      const db = read();
      requireAdmin(db, workspaceId);
      Object.assign(db.workspaces.find((x) => x.id === workspaceId)!, patch);
      write(db);
    },
    async updateMember(workspaceId, patch) {
      const db = read();
      Object.assign(requireMember(db, workspaceId, me()), patch);
      write(db);
    },
    async removeMember(workspaceId, userId) {
      const db = read();
      const target = requireMember(db, workspaceId, userId);
      if (userId === me() ? target.role === "admin" : requireMember(db, workspaceId, me()).role !== "admin")
        throw new BackendError("You don't have permission to do that.", "42501");
      const keep = <T extends { workspace_id: string; user_id: string }>(x: T) =>
        !(x.workspace_id === workspaceId && x.user_id === userId);
      db.members = db.members.filter(keep);
      db.sessions = db.sessions.filter(keep);
      db.dailyTotals = db.dailyTotals.filter(keep);
      // Removed by an admin: the invite code they joined with stops working.
      if (userId !== me()) {
        const w = db.workspaces.find((x) => x.id === workspaceId);
        if (w) w.invite_code = inviteCode();
      }
      write(db);
    },

    async startSession(workspaceId, category) {
      const db = read();
      const user = me();
      const running = db.sessions.find((s) => s.user_id === user && !s.ended_at);
      if (running) return running;
      requireMember(db, workspaceId, user);
      const now = Date.now();
      assertNoOverlap(db, user, now, Infinity);
      const s = newSession(workspaceId, user, iso(now), null, category?.trim() || null, null, "timer");
      db.sessions.push(s);
      write(db);
      return s;
    },
    async stopSession(endedAt) {
      const db = read();
      const s = db.sessions.find((x) => x.user_id === me() && !x.ended_at);
      if (!s) return null;
      const start = Date.parse(s.started_at);
      const now = Date.now();
      const end = Math.max(start + 1000, Math.min(endedAt ? Date.parse(endedAt) : now, now));
      s.ended_at = iso(end);
      s.updated_at = iso(now);
      write(db);
      return s;
    },
    async createSession(workspaceId, input) {
      const db = read();
      const user = me();
      requireMember(db, workspaceId, user);
      assertNoOverlap(db, user, Date.parse(input.started_at), Date.parse(input.ended_at));
      const s = newSession(workspaceId, user, input.started_at, input.ended_at, input.category, input.note, "manual");
      db.sessions.push(s);
      write(db);
      return s;
    },
    async updateSession(id, patch) {
      const db = read();
      const s = ownSession(db, id);
      const next = { ...s, ...patch };
      assertNoOverlap(
        db,
        s.user_id,
        Date.parse(next.started_at),
        next.ended_at ? Date.parse(next.ended_at) : Infinity,
        id,
      );
      Object.assign(s, patch, { updated_at: iso(Date.now()) });
      write(db);
      return s;
    },
    async deleteSession(id) {
      const db = read();
      ownSession(db, id);
      db.sessions = db.sessions.filter((x) => x.id !== id);
      write(db);
    },
    async upsertDailyTotals(workspaceId, rows) {
      const db = read();
      const user = me();
      requireMember(db, workspaceId, user);
      for (const r of rows) {
        if (r.seconds < 0 || r.seconds > 86400) throw new BackendError("A day holds at most 24 hours.");
        const existing = db.dailyTotals.find(
          (t) => t.workspace_id === workspaceId && t.user_id === user && t.day === r.day,
        );
        if (existing) Object.assign(existing, { seconds: r.seconds, note: r.note ?? null, updated_at: iso(Date.now()) });
        else
          db.dailyTotals.push({
            id: uuid(),
            workspace_id: workspaceId,
            user_id: user,
            day: r.day,
            seconds: r.seconds,
            note: r.note ?? null,
            created_at: iso(Date.now()),
            updated_at: iso(Date.now()),
          });
      }
      write(db);
    },
    async deleteDailyTotal(id) {
      const db = read();
      const t = db.dailyTotals.find((x) => x.id === id);
      if (!t || t.user_id !== me()) throw new BackendError("You can only change your own entries.", "42501");
      db.dailyTotals = db.dailyTotals.filter((x) => x.id !== id);
      write(db);
    },

    // Notifications need a server to send them; the sample-data store has none.
    pushAvailable: false,
    async getPushSubscription() {
      return null;
    },
    async savePushSubscription() {
      throw new BackendError("Notifications aren't available with sample data.");
    },
    async deletePushSubscription() {},

    // The Akasa integration talks to the hosted database; sample data has none.
    async listApiTokens() {
      return [];
    },
    async createApiToken() {
      throw new BackendError("Akasa can't connect to sample data.");
    },
    async revokeApiToken() {},

    subscribe(_workspaceId, onChange, onStatus) {
      dataListeners.add(onChange);
      onStatus?.(true);
      return () => dataListeners.delete(onChange);
    },

    async seedSample() {
      const db = buildSample();
      localStorage.setItem(DB_KEY, JSON.stringify(db));
      channel?.postMessage("changed");
      setUser(db.users[0].id);
    },
    switchUser(userId) {
      setUser(userId);
    },
    reset() {
      localStorage.removeItem(DB_KEY);
      setUser(null);
    },
  };
}

function newMember(ws: string, user: string, role: Member["role"], name: string, color: string): Member {
  return {
    workspace_id: ws,
    user_id: user,
    role,
    display_name: name,
    color,
    daily_goal_minutes: 240,
    weekly_goal_minutes: 1500,
    long_session_minutes: 180,
    joined_at: iso(Date.now()),
  };
}

function newSession(
  ws: string,
  user: string,
  started_at: string,
  ended_at: string | null,
  category: string | null,
  note: string | null,
  source: Session["source"],
): Session {
  const now = iso(Date.now());
  return { id: uuid(), workspace_id: ws, user_id: user, started_at, ended_at, category, note, source, created_at: now, updated_at: now };
}

// ───────────────────────────── sample data ─────────────────────────────

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Two roommates, ~14 weeks of plausible history: recent weeks as real sessions, older weeks as imported totals. */
function buildSample(): Db {
  const tz = "America/New_York";
  const rand = mulberry32(20260812);
  const now = Date.now();
  const today = dayKey(now, tz);
  const sam = { id: uuid(), email: "sam@clocked.local", password: "demo" };
  const riya = { id: uuid(), email: "riya@clocked.local", password: "demo" };
  const ws: Workspace = {
    id: uuid(),
    name: "Dorm 4B",
    timezone: tz,
    shared_weekly_goal_minutes: 3000,
    semester_start: addDays(today, -98),
    invite_code: inviteCode(),
    created_by: sam.id,
    created_at: iso(now),
  };
  const db: Db = {
    users: [sam, riya],
    workspaces: [ws],
    members: [
      newMember(ws.id, sam.id, "admin", "Sam", MEMBER_COLORS[0]),
      newMember(ws.id, riya.id, "member", "Riya", MEMBER_COLORS[1]),
    ],
    sessions: [],
    dailyTotals: [],
  };
  const profiles = [
    { user: sam.id, starts: [9, 13.5, 16, 20], cats: ["Coding", "Problem sets", "Project", "Reading"], drive: 0.86 },
    { user: riya.id, starts: [11, 14.5, 19.5, 22.75], cats: ["Study", "Writing", "Reading", "Problem sets"], drive: 0.8 },
  ];

  for (let back = 98; back >= 0; back--) {
    const day = addDays(today, -back);
    const weekend = weekday(day) >= 5;
    // A slow build-up over the term with a mid-term dip, so trends are visible.
    const term = 0.75 + 0.35 * (1 - back / 98) - (back > 40 && back < 50 ? 0.3 : 0);
    for (const p of profiles) {
      if (rand() > (weekend ? 0.62 : 0.93) * p.drive + 0.1) continue;
      if (back > 56) {
        const hours = (weekend ? 1.5 : 3.2) * term * (0.6 + rand() * 0.8);
        db.dailyTotals.push({
          id: uuid(),
          workspace_id: ws.id,
          user_id: p.user,
          day,
          seconds: Math.round(hours * 60) * 60,
          note: "Imported",
          created_at: iso(now),
          updated_at: iso(now),
        });
        continue;
      }
      let cursor = 0;
      for (const base of p.starts) {
        if (rand() > (weekend ? 0.45 : 0.72) * term) continue;
        const startHour = base + (rand() - 0.5) * 1.2;
        const h = Math.floor(startHour);
        const start = Math.max(zonedToUtc(day, h, Math.floor((startHour - h) * 60), tz), cursor + 9 * 60000);
        const minutes = 25 + Math.floor(rand() * rand() * 130);
        const end = start + minutes * 60000 + Math.floor(rand() * 60) * 1000;
        if (end > now - 20 * 60000) continue;
        db.sessions.push(
          newSession(ws.id, p.user, iso(start), iso(end), rand() < 0.85 ? p.cats[Math.floor(rand() * p.cats.length)] : null, null, "timer"),
        );
        cursor = end;
      }
    }
  }
  // Guard against a late session running past the next morning's first one.
  for (const p of profiles) {
    const mine = db.sessions.filter((s) => s.user_id === p.user).sort((a, b) => a.started_at.localeCompare(b.started_at));
    for (let i = 1; i < mine.length; i++) {
      if (Date.parse(mine[i].started_at) < Date.parse(mine[i - 1].ended_at!)) {
        db.sessions.splice(db.sessions.indexOf(mine[i]), 1);
        mine.splice(i--, 1);
      }
    }
  }
  return db;
}
