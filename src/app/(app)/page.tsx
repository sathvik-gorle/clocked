"use client";

import { ArrowUpRight, Plus } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { useApp } from "@/components/app-provider";
import { BarsChart, Legend, useSeriesDefs, WeekRace } from "@/components/charts";
import { InviteCard } from "@/components/invite";
import { SessionRow } from "@/components/session-row";
import { CategoryPicker, Clock, StartButton, useAccent, useLive } from "@/components/timer";
import { Button, cn, Dot, Empty, Label, Panel, Progress, Stat } from "@/components/ui";
import { series, sumMap, sumRange } from "@/lib/analytics";
import { addDays, fmtDay, fmtDuration, fmtTime, startOfWeek } from "@/lib/time";
import type { Member } from "@/lib/types";
import { openEntry } from "@/lib/ui-store";

const chartBody = "pb-4! pl-2! pr-4! pt-2! sm:pl-3! sm:pr-5!";

export default function Overview() {
  const app = useApp();
  const { me, mate, members, today, daily, overlap, workspace, sessions } = app;
  const defs = useSeriesDefs(members);
  const weekStart = startOfWeek(today);
  const week = members.map((m) => sumRange(daily, m.user_id, weekStart, today));
  const combined = week.reduce((a, b) => a + b, 0);
  const sharedGoal = workspace.shared_weekly_goal_minutes * 60;
  const recent = useMemo(() => series(daily, members.map((m) => m.user_id), addDays(today, -13), today, "day"), [daily, members, today]);
  const latest = useMemo(() => sessions.slice(-5).reverse(), [sessions]);

  return (
    <div className="fade-in grid gap-4 sm:gap-5 lg:grid-cols-3">
      <Hero className="lg:col-span-2" />

      <div className="flex flex-col gap-4 sm:gap-5">
        {mate ? <MateCard mate={mate} /> : <InviteCard />}
        {mate && (
          <Panel title="Focusing together" className="flex-1" bodyClassName="grid grid-cols-2 gap-4 pt-2!">
            <Stat label="Today" value={fmtDuration(overlap.get(today) ?? 0)} />
            <Stat label="This week" value={fmtDuration(sumMap(overlap, weekStart, today))} />
          </Panel>
        )}
      </div>

      <Panel
        title="This week"
        action={
          <Link href="/recap" className="-mr-2 flex h-8 items-center gap-1 rounded-full px-3 text-[13px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg">
            Recap <ArrowUpRight size={14} />
          </Link>
        }
        bodyClassName="flex flex-col gap-5 pt-2!"
      >
        {members.map((m, i) => (
          <WeekRow key={m.user_id} member={m} seconds={week[i]} lead={members.length > 1 ? week[i] - Math.max(...week.filter((_, j) => j !== i)) : 0} />
        ))}
        {members.length > 1 && (
          <div className="mt-auto flex items-center justify-between border-t border-border pt-4 text-[14px]">
            <span className="text-muted">Combined</span>
            <span className="num font-semibold">{fmtDuration(combined)}</span>
          </div>
        )}
      </Panel>

      <Panel title="Shared weekly goal" bodyClassName="flex flex-col justify-between gap-6 pt-2!">
        {sharedGoal > 0 ? (
          <>
            <div>
              <div className="flex items-baseline gap-2">
                <span className="num text-[40px] font-bold leading-none tracking-[-0.04em]">{fmtDuration(combined)}</span>
                <span className="num text-[15px] text-muted">/ {fmtDuration(sharedGoal)}</span>
              </div>
              <p className="mt-2.5 text-[14px] text-muted">
                {combined >= sharedGoal ? "Goal reached for this week." : `${fmtDuration(sharedGoal - combined)} to go, together.`}
              </p>
            </div>
            <div>
              <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface-3">
                {members.map((m, i) => (
                  <div key={m.user_id} className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${Math.min(1, week[i] / sharedGoal) * 100}%`, background: defs[i].color }} />
                ))}
              </div>
              <div className="mt-3 flex items-center justify-between">
                <Legend series={defs} />
                <span className="num text-[13px] font-semibold text-muted">{Math.round((combined / sharedGoal) * 100)}%</span>
              </div>
            </div>
          </>
        ) : (
          <Empty title="No shared goal set">Set one in Settings whenever you want it.</Empty>
        )}
      </Panel>

      <Panel title="Week so far" action={<Label className="text-faint">Cumulative</Label>} bodyClassName={chartBody}>
        <WeekRace daily={daily} series={defs} weekStart={weekStart} today={today} goal={me.weekly_goal_minutes > 0 ? me.weekly_goal_minutes * 60 : undefined} />
      </Panel>

      <Panel title="Last 14 days" action={<Legend series={defs} />} className="lg:col-span-2" bodyClassName={cn(chartBody, "flex flex-col")}>
        <BarsChart rows={recent} series={defs} height="fill" goal={me.daily_goal_minutes > 0 ? me.daily_goal_minutes * 60 : undefined} />
      </Panel>

      <Panel
        title="Recent sessions"
        action={
          <Button size="sm" variant="ghost" onClick={() => openEntry({ kind: "session" })} className="-mr-2">
            <Plus /> Add
          </Button>
        }
        bodyClassName="flex flex-col p-0!"
      >
        {latest.length === 0 ? (
          <Empty title="No sessions yet">Press Space to start your first one.</Empty>
        ) : (
          <ul className="mt-1 divide-y divide-border border-t border-border">
            {latest.map((s) => (
              <SessionRow key={s.id} session={s} compact />
            ))}
          </ul>
        )}
        <Link href="/activity" className="mt-auto flex h-12 items-center justify-center gap-1 rounded-b-[20px] border-t border-border text-[14px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg">
          All activity <ArrowUpRight size={14} />
        </Link>
      </Panel>
    </div>
  );
}

function Hero({ className }: { className?: string }) {
  const { me, today, tz } = useApp();
  const { session, elapsed, today: todaySeconds } = useLive(me.user_id);
  const color = useAccent(me);
  const goal = me.daily_goal_minutes * 60;
  return (
    <section className={cn("relative flex min-h-[380px] flex-col overflow-hidden rounded-[24px] border border-border bg-surface", className)}>
      {/* The only "glow" in the app: a hairline in your colour while the clock runs. */}
      <div className="absolute inset-x-0 top-0 h-px transition-opacity duration-500" style={{ background: color, opacity: session ? 1 : 0 }} />
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-5 sm:px-7 sm:pt-6">
        <span className="text-[15px] font-semibold tracking-[-0.012em]">{fmtDay(today, { weekday: "long", month: "long", day: "numeric" })}</span>
        <span className={cn("flex h-8 items-center gap-2 rounded-full px-3 text-[13px] font-medium", session ? "bg-surface-2 text-fg" : "text-muted")}>
          <Dot color={color} live={!!session} size={7} />
          {session ? (
            <>
              Focusing{session.category ? ` · ${session.category}` : ""}
              <span className="text-muted">since {fmtTime(Date.parse(session.started_at), tz)}</span>
            </>
          ) : todaySeconds > 0 ? (
            "On a break"
          ) : (
            "Not started today"
          )}
        </span>
      </header>

      <div className="flex flex-1 flex-col items-center justify-center px-5 pb-10 pt-8">
        <span className="mb-3 text-[13px] font-medium text-muted">{session ? "Current session" : "Ready when you are"}</span>
        <Clock seconds={elapsed} live={!!session} dimIdle glow={color} className="text-[64px] leading-[0.9] sm:text-[104px] lg:text-[120px]" />
        <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
          <StartButton />
          <CategoryPicker />
        </div>
      </div>

      <footer className="grid grid-cols-[auto_1fr_auto] items-center gap-4 border-t border-border px-5 py-4 sm:gap-5 sm:px-7">
        <div className="flex items-baseline gap-2.5">
          <Label>Today</Label>
          <Clock seconds={todaySeconds} live className="text-[17px] tracking-[-0.02em]" />
        </div>
        {goal > 0 ? <Progress value={todaySeconds / goal} color={color} /> : <span />}
        {goal > 0 && <span className="num text-[13px] font-medium text-muted sm:hidden">{Math.min(100, Math.round((todaySeconds / goal) * 100))}%</span>}
        <span className="num hidden text-[13px] text-muted sm:inline">
          {goal > 0 ? (todaySeconds >= goal ? `Goal of ${fmtDuration(goal)} reached` : `${fmtDuration(goal - todaySeconds)} to ${fmtDuration(goal)} goal`) : "No daily goal"}
        </span>
      </footer>
    </section>
  );
}

function MateCard({ mate }: { mate: Member }) {
  const { tz } = useApp();
  const { session, elapsed, today } = useLive(mate.user_id);
  const color = useAccent(mate);
  const goal = mate.daily_goal_minutes * 60;
  return (
    <section className="relative overflow-hidden rounded-[20px] border border-border bg-surface">
      <div className="absolute inset-x-0 top-0 h-px transition-opacity duration-500" style={{ background: color, opacity: session ? 1 : 0 }} />
      <header className="flex min-h-14 items-center justify-between gap-3 px-5 pt-4 sm:px-6">
        <span className="flex items-center gap-2.5 text-[15px] font-semibold tracking-[-0.012em]">
          <Dot color={color} live={!!session} />
          {mate.display_name}
        </span>
        <span className="truncate text-[13px] font-medium text-muted">
          {session ? `Focusing${session.category ? ` · ${session.category}` : ""}` : today > 0 ? "On a break" : "Not started today"}
        </span>
      </header>
      <div className="px-5 pb-5 pt-3 sm:px-6 sm:pb-6">
        <Clock seconds={elapsed} live={!!session} dimIdle glow={color} className="text-[44px] leading-none" />
        <p className="mt-2 text-[13px] text-muted">{session ? `Since ${fmtTime(Date.parse(session.started_at), tz)}` : "No session running"}</p>
        <div className="mt-5 flex items-baseline justify-between">
          <Label>Today</Label>
          <Clock seconds={today} live className="text-[15px] tracking-[-0.02em]" />
        </div>
        {goal > 0 && <Progress value={today / goal} color={color} className="mt-2.5" />}
      </div>
    </section>
  );
}

function WeekRow({ member, seconds, lead }: { member: Member; seconds: number; lead: number }) {
  const color = useAccent(member);
  const goal = member.weekly_goal_minutes * 60;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex items-center gap-2 text-[15px] font-medium">
          <span className="size-2 rounded-full" style={{ background: color }} />
          {member.display_name}
          {lead > 0 && <span className="num text-[12px] font-semibold text-muted">+{fmtDuration(lead)}</span>}
        </span>
        <span className="num text-[15px] font-semibold">
          {fmtDuration(seconds)}
          {goal > 0 && <span className="font-normal text-faint"> / {fmtDuration(goal)}</span>}
        </span>
      </div>
      {goal > 0 && <Progress value={seconds / goal} color={color} className="mt-2.5" />}
    </div>
  );
}
