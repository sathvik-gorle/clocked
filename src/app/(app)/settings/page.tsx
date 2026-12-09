"use client";

import { Check, Copy, RefreshCw } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { AkasaSettings } from "@/components/akasa";
import { useApp } from "@/components/app-provider";
import { ExportMenu, ImportButton } from "@/components/data-tools";
import { timeZones } from "@/components/gate";
import { useInviteLink } from "@/components/invite";
import { NotificationSettings } from "@/components/notifications";
import { PageHeader } from "@/components/shell";
import { Button, cn, Field, Input, Kbd, Label, Segmented, Select } from "@/components/ui";
import type { LocalBackend } from "@/lib/backend/local";
import { defaultSemesterStart } from "@/lib/analytics";
import { setTheme, type ThemePref, useTheme } from "@/lib/theme";
import { fmtDay } from "@/lib/time";
import { MEMBER_COLORS } from "@/lib/types";

type InstallPrompt = Event & { prompt: () => Promise<void> };

export default function SettingsPage() {
  const { me, members, workspace, run, backend, user, today } = useApp();
  const admin = me.role === "admin";
  const { pref } = useTheme();
  const invite = useInviteLink();
  const [zones] = useState(timeZones);
  const [install, setInstall] = useState<InstallPrompt | null>(null);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstall(e as InstallPrompt);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  const saveMember = (patch: Parameters<typeof backend.updateMember>[1]) => run((b) => b.updateMember(workspace.id, patch), "Saved");
  const saveWorkspace = (patch: Parameters<typeof backend.updateWorkspace>[1]) => run((b) => b.updateWorkspace(workspace.id, patch), "Saved");

  return (
    <div className="fade-in mx-auto max-w-[760px]">
      <PageHeader title="Settings" />

      <Section title="Profile" hint="How you appear to your roommate.">
        <Row>
          <Field label="Display name">
            <Commit value={me.display_name} onCommit={(v) => v.trim() && saveMember({ display_name: v.trim().slice(0, 40) })} />
          </Field>
          <div className="flex flex-col gap-1.5">
            <Label>Accent colour</Label>
            <div className="flex h-11 items-center gap-2.5" role="radiogroup" aria-label="Accent colour">
              {MEMBER_COLORS.map((c) => {
                const taken = members.some((m) => m.user_id !== me.user_id && m.color === c);
                return (
                  <button
                    key={c}
                    role="radio"
                    aria-checked={me.color === c}
                    aria-label={c}
                    disabled={taken}
                    title={taken ? "Used by your roommate" : undefined}
                    onClick={() => saveMember({ color: c })}
                    className={cn(
                      "size-7 rounded-full transition-[transform,box-shadow] duration-150 ease-out disabled:opacity-20",
                      me.color === c ? "ring-2 ring-fg ring-offset-[3px] ring-offset-bg" : "hover:scale-110",
                    )}
                    style={{ background: c }}
                  />
                );
              })}
            </div>
          </div>
        </Row>
      </Section>

      <Section title="Goals" hint="Optional. Set any of them to 0 to turn it off.">
        <Row>
          <Field label="My daily goal (hours)">
            <Hours minutes={me.daily_goal_minutes} max={24} onCommit={(m) => saveMember({ daily_goal_minutes: m })} />
          </Field>
          <Field label="My weekly goal (hours)">
            <Hours minutes={me.weekly_goal_minutes} max={168} onCommit={(m) => saveMember({ weekly_goal_minutes: m })} />
          </Field>
        </Row>
        <Row>
          <Field label="Shared weekly goal (hours)" hint={admin ? "Combined target for everyone in the workspace." : "Set by the workspace admin."}>
            <Hours minutes={workspace.shared_weekly_goal_minutes} max={336} disabled={!admin} onCommit={(m) => saveWorkspace({ shared_weekly_goal_minutes: m })} />
          </Field>
          <span />
        </Row>
      </Section>

      <Section title="Stopwatch" hint="A running timer survives closing the browser. This asks before a forgotten one distorts your day.">
        <Row>
          <Field label="Long-session check after (minutes)" hint="0 turns the reminder off. It repeats at the same interval if you keep going.">
            <Commit
              type="number"
              min={0}
              max={1440}
              value={String(me.long_session_minutes)}
              onCommit={(v) => {
                const n = Math.round(Number(v));
                if (Number.isFinite(n) && n >= 0 && n <= 1440) void saveMember({ long_session_minutes: n });
              }}
            />
          </Field>
          <span />
        </Row>
      </Section>

      <Section title="Notifications" hint="A lock-screen alert when someone clocks in or out.">
        <NotificationSettings />
      </Section>

      <Section title="Akasa" hint="Optional. Lets the Akasa Mac app log sessions here and read your history.">
        <AkasaSettings />
      </Section>

      <Section title="Workspace" hint={admin ? "Shared by everyone here." : "Only the workspace admin can change these."}>
        <Row>
          <Field label="Name">
            <Commit value={workspace.name} disabled={!admin} onCommit={(v) => v.trim() && saveWorkspace({ name: v.trim().slice(0, 60) })} />
          </Field>
          <Field label="Shared timezone" hint="Days, weeks and streaks are counted in this timezone.">
            <Select value={workspace.timezone} disabled={!admin} onChange={(e) => saveWorkspace({ timezone: e.target.value })}>
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, " ")}
                </option>
              ))}
            </Select>
          </Field>
        </Row>
        <Row>
          <Field
            label="Semester start"
            hint={workspace.semester_start ? undefined : `Not set — analytics assumes ${fmtDay(defaultSemesterStart(today), { month: "short", day: "numeric" })}.`}
          >
            <Input type="date" max={today} disabled={!admin} value={workspace.semester_start ?? ""} onChange={(e) => saveWorkspace({ semester_start: e.target.value || null })} />
          </Field>
          <span />
        </Row>

        <div className="mt-1 overflow-hidden rounded-2xl border border-border-strong">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div>
              <Label>Invite code</Label>
              <div className="mt-0.5 font-mono text-[15px] font-medium tracking-wider">{invite.code}</div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={invite.copy}>
                {invite.copied ? <Check /> : <Copy />}
                {invite.copied ? "Copied" : "Copy invite link"}
              </Button>
              {admin && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => window.confirm("Generate a new invite code? The current link stops working.") && run((b) => b.rotateInvite(workspace.id), "New invite code generated")}
                >
                  <RefreshCw /> Regenerate
                </Button>
              )}
            </div>
          </div>
          <ul className="divide-y divide-border border-t border-border">
            {members.map((m) => (
              <li key={m.user_id} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2 text-[15px]">
                <span className="flex items-center gap-2.5">
                  <span className="size-2.5 rounded-full" style={{ background: m.color }} />
                  <span className="font-medium">{m.display_name}</span>
                  {m.user_id === me.user_id && <span className="text-[13px] text-faint">You</span>}
                </span>
                <span className="flex items-center gap-3">
                  <span className="rounded-full bg-surface-2 px-2.5 text-[12px] font-medium capitalize leading-[22px] text-muted">{m.role}</span>
                  {admin && m.user_id !== me.user_id && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() =>
                        window.confirm(`Remove ${m.display_name} from this workspace? Their sessions here are deleted.`) &&
                        run((b) => b.removeMember(workspace.id, m.user_id), `${m.display_name} removed`)
                      }
                    >
                      Remove
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </Section>

      <Section title="Appearance">
        <Segmented<ThemePref>
          label="Theme"
          className="self-start"
          options={[
            { id: "dark", label: "Dark" },
            { id: "light", label: "Light" },
            { id: "system", label: "System" },
          ]}
          value={pref}
          onChange={setTheme}
        />
      </Section>

      <Section title="Data" hint="Export everything as CSV, or import daily totals from before you used clocked.">
        <div className="flex gap-2">
          <ImportButton />
          <ExportMenu />
        </div>
      </Section>

      <Section title="Keyboard">
        <dl className="grid grid-cols-1 gap-x-10 gap-y-3 text-[14px] sm:grid-cols-2">
          {(
            [
              ["Start / pause the timer", "Space"],
              ["Command palette", "⌘K"],
              ["Add a session", "N"],
              ["Focus mode", "F"],
              ["Scoreboard", "B"],
              ["Weekly recap", "R"],
              ["Overview · Analytics · Activity · Settings", "1–4"],
              ["Leave focus mode or scoreboard", "Esc"],
            ] as const
          ).map(([label, key]) => (
            <div key={label} className="flex items-center justify-between gap-3">
              <dt className="text-muted">{label}</dt>
              <dd>
                <Kbd>{key}</Kbd>
              </dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section title="Account" last>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-[15px] text-muted">{user?.email}</span>
          <div className="flex gap-2">
            {install && (
              <Button
                onClick={async () => {
                  await install.prompt();
                  setInstall(null);
                }}
              >
                Install app
              </Button>
            )}
            <Button onClick={() => void backend.signOut()}>Sign out</Button>
          </div>
        </div>
        {backend.mode === "local" && (
          <div className="mt-5 rounded-2xl bg-surface-2 p-5">
            <div className="flex items-center gap-2">
              <span aria-hidden className="size-1.5 rounded-full bg-brand" />
              <Label className="text-fg">Local demo</Label>
            </div>
            <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
              Data lives only in this browser. Open a second tab and switch person there to watch the two clocks update each other live.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {members
                .filter((m) => m.user_id !== me.user_id)
                .map((m) => (
                  <Button key={m.user_id} size="sm" onClick={() => (backend as LocalBackend).switchUser(m.user_id)}>
                    Use this tab as {m.display_name}
                  </Button>
                ))}
              <Button size="sm" variant="danger" onClick={() => window.confirm("Erase all local demo data?") && (backend as LocalBackend).reset()}>
                Erase demo data
              </Button>
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}

function Section({ title, hint, children, last }: { title: string; hint?: string; children: ReactNode; last?: boolean }) {
  return (
    <section className={cn("grid gap-x-10 gap-y-5 py-8 first-of-type:pt-1 md:grid-cols-[200px_1fr]", !last && "border-b border-border")}>
      <div>
        <h2 className="text-[17px] font-bold tracking-[-0.018em]">{title}</h2>
        {hint && <p className="mt-1.5 text-[14px] leading-snug text-muted">{hint}</p>}
      </div>
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </section>
  );
}

const Row = ({ children }: { children: ReactNode }) => <div className="grid gap-4 sm:grid-cols-2">{children}</div>;

/** Text input that saves on blur or Enter, and only when the value changed. */
function Commit({ value, onCommit, ...props }: { value: string; onCommit: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const [draft, setDraft] = useState(value);
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    setDraft(value);
  }
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  return (
    <Input
      {...props}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(value);
      }}
    />
  );
}

function Hours({ minutes, onCommit, max, disabled }: { minutes: number; onCommit: (minutes: number) => void; max: number; disabled?: boolean }) {
  return (
    <Commit
      type="number"
      min={0}
      max={max}
      step={0.5}
      disabled={disabled}
      className="num"
      value={String(Math.round((minutes / 60) * 100) / 100)}
      onCommit={(v) => {
        const h = Number(v);
        if (Number.isFinite(h) && h >= 0 && h <= max) onCommit(Math.round(h * 60));
      }}
    />
  );
}
