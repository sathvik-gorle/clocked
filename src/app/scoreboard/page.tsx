"use client";

import { Maximize2, Minimize2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useApp } from "@/components/app-provider";
import { Wordmark } from "@/components/gate";
import { Clock, useAccent, useLive } from "@/components/timer";
import { cn, Dot, Label } from "@/components/ui";
import { sumRange } from "@/lib/analytics";
import { useFullscreen } from "@/lib/fullscreen";
import { fmtClock, fmtDay, fmtDuration, fmtTime, startOfWeek } from "@/lib/time";
import type { Member } from "@/lib/types";

/** Ambient display for a spare monitor: read from across the room, no interaction needed. */
export default function Scoreboard() {
  const { members, daily, today, workspace, tz } = useApp();
  const shown = members.slice(0, 2);
  const fs = useFullscreen(true);
  const router = useRouter();
  const live = useLive(shown[0].user_id);
  const liveB = useLive(shown[1]?.user_id);
  const colorA = useAccent(shown[0]);
  const colorB = useAccent(shown[1]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.fullscreenElement) router.push("/");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  // Week totals: completed days from the daily table plus today's live figure.
  const weekStart = startOfWeek(today);
  const week = shown.map((m, i) => {
    const liveToday = i === 0 ? live.today : liveB.today;
    return sumRange(daily, m.user_id, weekStart, today) - (daily.get(m.user_id)?.get(today)?.total ?? 0) + liveToday;
  });
  const combined = week.reduce((a, b) => a + b, 0);
  const goal = workspace.shared_weekly_goal_minutes * 60;
  const diff = shown.length > 1 ? week[0] - week[1] : 0;
  const leader = diff >= 0 ? shown[0] : shown[1];

  return (
    <main className="fade-in group flex min-h-dvh flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <header className="flex items-center justify-between px-[3vw] pt-[2.2vh]">
        <Wordmark className="text-[clamp(16px,1.6vw,26px)] text-muted" />
        <div className="flex items-center gap-4">
          <span className="num text-[clamp(13px,1.2vw,20px)] font-medium text-muted">
            {fmtDay(today, { weekday: "short", month: "short", day: "numeric" })} · {fmtTime(live.now, tz)}
          </span>
          <span className="flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            <button onClick={fs.toggle} aria-label="Toggle full screen" className="flex size-10 items-center justify-center rounded-full text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg">
              {fs.on ? <Minimize2 size={18} strokeWidth={1.75} /> : <Maximize2 size={18} strokeWidth={1.75} />}
            </button>
            <Link href="/" aria-label="Leave scoreboard" className="flex size-10 items-center justify-center rounded-full text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg">
              <X size={20} strokeWidth={1.75} />
            </Link>
          </span>
        </div>
      </header>

      <div className={cn("grid flex-1 items-center", shown.length > 1 ? "md:grid-cols-2 md:divide-x md:divide-border" : "")}>
        {shown.map((m, i) => (
          <Side key={m.user_id} member={m} week={week[i]} />
        ))}
      </div>

      <footer className="px-[3vw] pb-[3vh]">
        <div className="mb-[1.2vh] flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 whitespace-nowrap">
          <span className="flex items-baseline gap-3">
            <Label className="text-[clamp(12px,1vw,17px)]!">Shared week</Label>
            <span className="num text-[clamp(18px,2.2vw,38px)] font-bold tracking-[-0.03em]">{fmtDuration(combined)}</span>
            {goal > 0 && <span className="num text-[clamp(12px,1.2vw,20px)] text-faint">/ {fmtDuration(goal)}</span>}
          </span>
          {shown.length > 1 && (
            <span className="num text-[clamp(13px,1.2vw,20px)] font-medium text-muted">
              {Math.abs(diff) < 60 ? "Level this week" : `${leader.display_name} +${fmtDuration(Math.abs(diff))} this week`}
            </span>
          )}
        </div>
        {goal > 0 && (
          <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface-3">
            <div className="h-full transition-[width] duration-700" style={{ width: `${Math.min(1, week[0] / goal) * 100}%`, background: colorA }} />
            {shown.length > 1 && <div className="h-full transition-[width] duration-700" style={{ width: `${Math.min(1, week[1] / goal) * 100}%`, background: colorB }} />}
          </div>
        )}
      </footer>
    </main>
  );
}

function Side({ member, week }: { member: Member; week: number }) {
  const { session, elapsed, today } = useLive(member.user_id);
  const color = useAccent(member);
  return (
    <section className="flex flex-col items-center px-[3vw] py-[4vh]">
      <div className="flex items-center gap-3 text-[clamp(17px,2vw,34px)] tracking-[-0.02em]">
        <Dot color={color} live={!!session} size={11} />
        <span className="font-semibold">{member.display_name}</span>
        <span className="text-muted">{session ? (session.category ?? "focusing") : "on a break"}</span>
      </div>
      <Clock seconds={elapsed} live={!!session} dimIdle glow={color} className="mt-[2.4vh] text-[clamp(56px,10vw,200px)] leading-[0.9] font-medium!" />
      <div className="mt-[4vh] grid w-full max-w-[34vw] min-w-[240px] grid-cols-2 gap-6 text-center">
        <div>
          <Label className="text-[clamp(12px,1vw,17px)]!">Today</Label>
          <div className="num mt-1 text-[clamp(24px,3vw,54px)] font-semibold leading-tight tracking-[-0.03em]">{fmtClock(today)}</div>
        </div>
        <div>
          <Label className="text-[clamp(12px,1vw,17px)]!">This week</Label>
          <div className="num mt-1 text-[clamp(24px,3vw,54px)] font-semibold leading-tight tracking-[-0.03em]">{fmtDuration(week)}</div>
        </div>
      </div>
    </section>
  );
}
