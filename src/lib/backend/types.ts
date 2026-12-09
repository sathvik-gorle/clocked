import type { AuthUser, Member, Session, Snapshot, Workspace } from "../types";

export type SessionInput = {
  started_at: string;
  ended_at: string;
  category: string | null;
  note: string | null;
};

export type WorkspacePatch = Partial<
  Pick<Workspace, "name" | "timezone" | "shared_weekly_goal_minutes" | "semester_start">
>;
export type MemberPatch = Partial<
  Pick<Member, "display_name" | "color" | "daily_goal_minutes" | "weekly_goal_minutes" | "long_session_minutes">
>;

/** Per-device notification preferences. */
/** A device token for the Akasa integration. The token itself is never stored or readable. */
export type ApiToken = { id: string; name: string; createdAt: string; lastUsedAt: string | null };
export type PushPrefs = { notifyOthers: boolean; notifySelf: boolean };
/** The browser's Web Push subscription, as PushSubscription.toJSON() gives it. */
export type PushKeys = { endpoint: string; p256dh: string; auth: string };

/**
 * Everything the UI needs from a data source. Two implementations:
 * Supabase (production) and a local in-browser store used when no Supabase
 * project is configured, which enforces the same rules.
 */
export interface Backend {
  readonly mode: "supabase" | "local";

  getUser(): Promise<AuthUser | null>;
  onAuthChange(cb: (user: AuthUser | null) => void): () => void;
  signIn(email: string, password: string): Promise<void>;
  /** Resolves with needsConfirmation when the project requires email confirmation. */
  signUp(email: string, password: string): Promise<{ needsConfirmation: boolean }>;
  signOut(): Promise<void>;

  /** Database clock in epoch ms, used to correct for a wrong device clock. */
  serverNow(): Promise<number>;

  findWorkspace(): Promise<Workspace | null>;
  loadSnapshot(workspaceId: string): Promise<Snapshot>;
  createWorkspace(name: string, displayName: string, timezone: string): Promise<Workspace>;
  joinWorkspace(code: string, displayName: string): Promise<Workspace>;
  rotateInvite(workspaceId: string): Promise<string>;
  updateWorkspace(workspaceId: string, patch: WorkspacePatch): Promise<void>;
  updateMember(workspaceId: string, patch: MemberPatch): Promise<void>;
  removeMember(workspaceId: string, userId: string): Promise<void>;

  /** Idempotent: returns the already-running session if there is one. */
  startSession(workspaceId: string, category: string | null): Promise<Session>;
  /** Idempotent: resolves null when nothing is running. */
  stopSession(endedAt?: string): Promise<Session | null>;
  createSession(workspaceId: string, input: SessionInput): Promise<Session>;
  updateSession(id: string, patch: Partial<SessionInput>): Promise<Session>;
  deleteSession(id: string): Promise<void>;
  upsertDailyTotals(
    workspaceId: string,
    rows: { day: string; seconds: number; note?: string | null }[],
  ): Promise<void>;
  deleteDailyTotal(id: string): Promise<void>;

  /** Whether push notifications can be stored with this backend at all. */
  readonly pushAvailable: boolean;
  /** Preferences saved for this device's endpoint under the signed-in user, or null. */
  getPushSubscription(endpoint: string): Promise<PushPrefs | null>;
  /** Saves (or takes over) this device's subscription for the signed-in user. */
  savePushSubscription(keys: PushKeys, prefs: PushPrefs): Promise<void>;
  deletePushSubscription(endpoint: string): Promise<void>;

  /** Active Akasa device tokens of the signed-in user for this workspace. */
  listApiTokens(workspaceId: string): Promise<ApiToken[]>;
  /** Stores a new device token by its SHA-256 (hex). The caller keeps the token. */
  createApiToken(workspaceId: string, name: string, tokenHash: string): Promise<void>;
  revokeApiToken(id: string): Promise<void>;

  /** Calls onChange whenever workspace data changes anywhere. */
  subscribe(workspaceId: string, onChange: () => void, onStatus?: (connected: boolean) => void): () => void;
}

export class BackendError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export const OVERLAP_MESSAGE = "That overlaps another session of yours.";
