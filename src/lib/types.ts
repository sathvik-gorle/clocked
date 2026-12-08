export type Workspace = {
  id: string;
  name: string;
  timezone: string;
  shared_weekly_goal_minutes: number;
  semester_start: string | null;
  invite_code: string;
  created_by: string;
  created_at: string;
};

export type Member = {
  workspace_id: string;
  user_id: string;
  role: "admin" | "member";
  display_name: string;
  color: string;
  daily_goal_minutes: number;
  weekly_goal_minutes: number;
  long_session_minutes: number;
  joined_at: string;
};

export type Session = {
  id: string;
  workspace_id: string;
  user_id: string;
  started_at: string;
  ended_at: string | null;
  category: string | null;
  note: string | null;
  source: "timer" | "manual";
  created_at: string;
  updated_at: string;
};

/** Time with no timestamps (external stopwatch, CSV import). seconds = 0 is an explicit zero. */
export type DailyTotal = {
  id: string;
  workspace_id: string;
  user_id: string;
  day: string; // YYYY-MM-DD in the workspace timezone
  seconds: number;
  note: string | null;
  created_at: string;
  updated_at: string;
};

export type AuthUser = { id: string; email: string };

export type Snapshot = {
  workspace: Workspace;
  members: Member[];
  sessions: Session[];
  dailyTotals: DailyTotal[];
};

export const DEFAULT_CATEGORIES = ["Study", "Problem sets", "Coding", "Reading", "Writing", "Project"];
export const MEMBER_COLORS = ["#A3E635", "#818CF8", "#FB923C", "#22D3EE", "#F472B6", "#FACC15"];
