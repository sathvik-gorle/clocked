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
