"use client";

import { Pencil } from "lucide-react";
import { sessionSeconds } from "@/lib/analytics";
import { useCoarseNow } from "@/lib/clock";
import { dayKey, fmtDay, fmtDuration, fmtTime } from "@/lib/time";
import type { Session } from "@/lib/types";
import { openEntry } from "@/lib/ui-store";
import { useApp } from "./app-provider";
import { useAccent } from "./timer";
import { cn, Dot } from "./ui";

/** One session in a list. Your own sessions are editable; the roommate's are read-only. */
export function SessionRow({ session, compact }: { session: Session; compact?: boolean }) {
  const { memberOf, me, tz, today } = useApp();
  const now = useCoarseNow();
  const member = memberOf(session.user_id);
  const color = useAccent(member);
  const mine = session.user_id === me.user_id && session.id !== "optimistic";
  const start = Date.parse(session.started_at);
  const end = session.ended_at ? Date.parse(session.ended_at) : null;
  const startDay = dayKey(start, tz);
  const crosses = end !== null && dayKey(end, tz) !== startDay;
  const range = (
    <>
      {compact && startDay !== today && <span>{fmtDay(startDay, { month: "short", day: "numeric" })} · </span>}
      {fmtTime(start, tz)} – {end ? fmtTime(end, tz) : "now"}
      {crosses && <sup className="ml-0.5 text-[10px] font-medium">+1</sup>}
    </>
  );
  const Tag = mine ? "button" : "div";
  return (
    <li>
      <Tag
        {...(mine ? { type: "button" as const, onClick: () => openEntry({ kind: "session", session }), "aria-label": "Edit session" } : {})}
        className={cn(
          "group flex w-full items-center gap-3.5 px-5 text-left sm:px-6",
          compact ? "py-3" : "min-h-14 py-3",
          mine && "transition-colors duration-150 hover:bg-surface-2/70",
        )}
      >
        {compact ? (
          <span className="size-2 shrink-0 rounded-full" style={{ background: color }} />
        ) : (
          <span className="num w-[148px] shrink-0 text-[14px] text-muted max-sm:hidden">{range}</span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-[15px]">
            {!compact && <span className="size-2 shrink-0 rounded-full" style={{ background: color }} />}
            <span className="truncate font-medium">{member?.display_name ?? "Former member"}</span>
            {session.category && <span className="truncate rounded-full bg-surface-2 px-2.5 text-[12px] font-medium leading-[22px] text-muted">{session.category}</span>}
            {session.source === "manual" && <span className="text-[12px] font-medium text-faint">Manual</span>}
          </span>
          {compact ? (
            <span className="num mt-0.5 block text-[13px] text-muted">{range}</span>
          ) : (
            <span className="num mt-0.5 block text-[13px] text-muted sm:hidden">{range}</span>
          )}
          {!compact && session.note && <span className="mt-0.5 block truncate text-[13px] text-faint">{session.note}</span>}
        </span>
        {mine && <Pencil size={14} className="shrink-0 text-faint opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" />}
        <span className="num flex shrink-0 items-center gap-2 text-[15px] font-semibold">
          {!end && <Dot color={color} live />}
          {fmtDuration(sessionSeconds(session, now))}
        </span>
      </Tag>
    </li>
  );
}
