import { createClient, type PostgrestError, type SupabaseClient } from "@supabase/supabase-js";
import type { DailyTotal, Member, Session, Workspace } from "../types";
import { type ApiToken, type Backend, BackendError, OVERLAP_MESSAGE, type PushPrefs } from "./types";

function fail(error: PostgrestError | { message: string; code?: string }): never {
  const code = "code" in error ? error.code : undefined;
  if (code === "23P01") throw new BackendError(OVERLAP_MESSAGE, code);
  if (code === "42501") throw new BackendError("You don't have permission to do that.", code);
  throw new BackendError(error.message, code);
}

const PAGE = 1000;

export function createSupabaseBackend(url: string, key: string): Backend {
  const sb: SupabaseClient = createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });

  async function uid(): Promise<string> {
    const { data } = await sb.auth.getSession();
    const id = data.session?.user.id;
    if (!id) throw new BackendError("You are signed out.");
    return id;
  }

  async function all<T>(table: string, workspaceId: string, order: string): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await sb
        .from(table)
        .select("*")
        .eq("workspace_id", workspaceId)
        .order(order, { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) fail(error);
      out.push(...((data ?? []) as T[]));
      if (!data || data.length < PAGE) return out;
    }
  }

  return {
    mode: "supabase",

    async getUser() {
      const { data } = await sb.auth.getSession();
      const u = data.session?.user;
      return u ? { id: u.id, email: u.email ?? "" } : null;
    },
    onAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange((_event, session) => {
        const u = session?.user;
        cb(u ? { id: u.id, email: u.email ?? "" } : null);
      });
      return () => data.subscription.unsubscribe();
    },
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) fail(error);
    },
    async signUp(email, password) {
      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.origin },
      });
      if (error) fail(error);
      return { needsConfirmation: !data.session };
    },
    async signOut() {
      await sb.auth.signOut();
    },

    async serverNow() {
      const { data, error } = await sb.rpc("server_now");
      if (error) fail(error);
      return Date.parse(data as string);
    },

    async findWorkspace() {
      const { data, error } = await sb.from("workspaces").select("*").order("created_at").limit(1);
      if (error) fail(error);
      return (data?.[0] as Workspace | undefined) ?? null;
    },
    async loadSnapshot(workspaceId) {
      const [ws, members, sessions, dailyTotals] = await Promise.all([
        sb.from("workspaces").select("*").eq("id", workspaceId).single(),
        sb.from("members").select("*").eq("workspace_id", workspaceId).order("joined_at"),
        all<Session>("sessions", workspaceId, "started_at"),
        all<DailyTotal>("daily_totals", workspaceId, "day"),
      ]);
      if (ws.error) fail(ws.error);
      if (members.error) fail(members.error);
      return {
        workspace: ws.data as Workspace,
        members: members.data as Member[],
        sessions,
        dailyTotals,
      };
    },
    async createWorkspace(name, displayName, timezone) {
      const { data, error } = await sb.rpc("create_workspace", {
        p_name: name,
        p_display_name: displayName,
        p_timezone: timezone,
      });
      if (error) fail(error);
      return data as Workspace;
    },
    async joinWorkspace(code, displayName) {
      const { data, error } = await sb.rpc("join_workspace", { p_code: code, p_display_name: displayName });
      if (error) fail(error);
      return data as Workspace;
    },
    async rotateInvite(workspaceId) {
      const { data, error } = await sb.rpc("rotate_invite_code", { p_workspace: workspaceId });
      if (error) fail(error);
      return data as string;
    },
    async updateWorkspace(workspaceId, patch) {
      const { error } = await sb.from("workspaces").update(patch).eq("id", workspaceId);
      if (error) fail(error);
    },
    async updateMember(workspaceId, patch) {
      const { error } = await sb
        .from("members")
        .update(patch)
        .eq("workspace_id", workspaceId)
        .eq("user_id", await uid());
      if (error) fail(error);
    },
    async removeMember(workspaceId, userId) {
      const { error } = await sb.from("members").delete().eq("workspace_id", workspaceId).eq("user_id", userId);
      if (error) fail(error);
    },

    async startSession(workspaceId, category) {
      const { data, error } = await sb.rpc("start_session", { p_workspace: workspaceId, p_category: category });
      if (error) fail(error);
      const row = (data as Session[] | null)?.[0];
      if (!row) throw new BackendError("Could not start a session.");
      return row;
    },
    async stopSession(endedAt) {
      const { data, error } = await sb.rpc("stop_session", endedAt ? { p_ended_at: endedAt } : {});
      if (error) fail(error);
      return (data as Session[] | null)?.[0] ?? null;
    },
    async createSession(workspaceId, input) {
      const { data, error } = await sb
        .from("sessions")
        .insert({ ...input, workspace_id: workspaceId, user_id: await uid(), source: "manual" })
        .select()
        .single();
      if (error) fail(error);
      return data as Session;
    },
    async updateSession(id, patch) {
      const { data, error } = await sb.from("sessions").update(patch).eq("id", id).select().single();
      if (error) fail(error);
      return data as Session;
    },
    async deleteSession(id) {
      const { error } = await sb.from("sessions").delete().eq("id", id);
      if (error) fail(error);
    },
    async upsertDailyTotals(workspaceId, rows) {
      const user_id = await uid();
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await sb.from("daily_totals").upsert(
          rows.slice(i, i + 500).map((r) => ({
            workspace_id: workspaceId,
            user_id,
            day: r.day,
            seconds: r.seconds,
            note: r.note ?? null,
          })),
          { onConflict: "workspace_id,user_id,day" },
        );
        if (error) fail(error);
      }
    },
    async deleteDailyTotal(id) {
      const { error } = await sb.from("daily_totals").delete().eq("id", id);
      if (error) fail(error);
    },

    pushAvailable: true,
    async getPushSubscription(endpoint) {
      const { data, error } = await sb
        .from("push_subscriptions")
        .select("notify_others, notify_self")
        .eq("endpoint", endpoint)
        .eq("user_id", await uid())
        .maybeSingle();
      if (error) fail(error);
      if (!data) return null;
      const row = data as { notify_others: boolean; notify_self: boolean };
      return { notifyOthers: row.notify_others, notifySelf: row.notify_self } satisfies PushPrefs;
    },
    async savePushSubscription(keys, prefs) {
      const { error } = await sb.rpc("save_push_subscription", {
        p_endpoint: keys.endpoint,
        p_p256dh: keys.p256dh,
        p_auth: keys.auth,
        p_notify_others: prefs.notifyOthers,
        p_notify_self: prefs.notifySelf,
      });
      if (error) fail(error);
    },
    async deletePushSubscription(endpoint) {
      const { error } = await sb.rpc("delete_push_subscription", { p_endpoint: endpoint });
      if (error) fail(error);
    },

    async listApiTokens(workspaceId) {
      const { data, error } = await sb
        .from("api_tokens")
        .select("id, name, created_at, last_used_at")
        .eq("workspace_id", workspaceId)
        .eq("user_id", await uid())
        .is("revoked_at", null)
        .order("created_at", { ascending: false });
      if (error) fail(error);
      return ((data ?? []) as { id: string; name: string; created_at: string; last_used_at: string | null }[]).map(
        (r) => ({ id: r.id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at }) satisfies ApiToken,
      );
    },
    async createApiToken(workspaceId, name, tokenHash) {
      const { error } = await sb.rpc("create_api_token", { p_workspace: workspaceId, p_name: name, p_token_hash: tokenHash });
      if (error) fail(error);
    },
    async revokeApiToken(id) {
      const { error } = await sb.rpc("revoke_api_token", { p_id: id });
      if (error) fail(error);
    },

    subscribe(workspaceId, onChange, onStatus) {
      // Sessions and totals are filtered server-side by RLS; `members` and
      // `workspaces` changes are rare, so every event simply triggers a refetch.
      const channel = sb
        .channel(`workspace:${workspaceId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "sessions" }, onChange)
        .on("postgres_changes", { event: "*", schema: "public", table: "daily_totals" }, onChange)
        .on("postgres_changes", { event: "*", schema: "public", table: "members" }, onChange)
        .on("postgres_changes", { event: "*", schema: "public", table: "workspaces" }, onChange)
        .subscribe((status) => {
          onStatus?.(status === "SUBSCRIBED");
          if (status === "SUBSCRIBED") onChange(); // catch up on anything missed while disconnected
        });
      return () => {
        void sb.removeChannel(channel);
      };
    },
  };
}
