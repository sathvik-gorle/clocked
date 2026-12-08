"use client";

import { Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useApp } from "@/components/app-provider";
import { useSeriesDefs } from "@/components/charts";
import { ExportMenu, ImportButton } from "@/components/data-tools";
import { SessionRow } from "@/components/session-row";
import { PageHeader } from "@/components/shell";
import { Button, cn, Empty, Input, Segmented, Select } from "@/components/ui";
import { UNCATEGORIZED } from "@/lib/analytics";
import { dayKey, fmtDay, fmtDuration } from "@/lib/time";
import type { DailyTotal, Session } from "@/lib/types";
import { openEntry } from "@/lib/ui-store";

const PAGE = 21;

export default function ActivityPage() {
  const { sessions, snap, members, me, tz, today, daily, categories, memberOf } = useApp();
  const defs = useSeriesDefs(members);
  const [query, setQuery] = useState("");
  const [who, setWho] = useState("all");
  const [category, setCategory] = useState("");
  const [limit, setLimit] = useState(PAGE);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (userId: string, cat: string | null, note: string | null, untimed: boolean) => {
      if (who !== "all" && userId !== who) return false;
      if (category && (untimed || (cat ?? UNCATEGORIZED) !== category)) return false;
      if (!q) return true;
      const hay = `${memberOf(userId)?.display_name ?? ""} ${cat ?? ""} ${note ?? ""} ${untimed ? "daily total untimed imported" : ""}`.toLowerCase();
      return q.split(/\s+/).every((w) => hay.includes(w));
    };
    const byDay = new Map<string, { sessions: Session[]; totals: DailyTotal[] }>();
    const slot = (day: string) => {
      let g = byDay.get(day);
      if (!g) byDay.set(day, (g = { sessions: [], totals: [] }));
      return g;
    };
    for (const s of sessions) if (match(s.user_id, s.category, s.note, false)) slot(dayKey(Date.parse(s.started_at), tz)).sessions.push(s);
    for (const t of snap?.dailyTotals ?? []) if (match(t.user_id, null, t.note, true)) slot(t.day).totals.push(t);
    return [...byDay.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([day, g]) => ({ day, sessions: g.sessions.sort((a, b) => b.started_at.localeCompare(a.started_at)), totals: g.totals }));
  }, [sessions, snap, query, who, category, tz, memberOf]);

  const filtered = !!query.trim() || who !== "all" || !!category;

  return (
    <div className="fade-in">
      <PageHeader title="Activity" sub="Every session, newest first. Click one of yours to correct it.">
        <div className="flex flex-wrap items-center gap-2">
          <ImportButton />
          <ExportMenu />
          <Button variant="primary" onClick={() => openEntry({ kind: "session" })}>
            <Plus /> Add time
          </Button>
        </div>
      </PageHeader>

      <div className="mb-6 flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <Search size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search notes, categories, people"
            aria-label="Search sessions"
            className="rounded-full! border-transparent! bg-surface-2! pl-11! focus:bg-bg!"
          />
        </div>
        {members.length > 1 && (
          <Segmented
            label="Person"
            className="h-11!"
            options={[{ id: "all", label: "Everyone" }, ...members.map((m) => ({ id: m.user_id, label: m.user_id === me.user_id ? "Me" : m.display_name }))]}
            value={who}
            onChange={setWho}
          />
        )}
        <div className="w-48">
        <Select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category" className="rounded-full!">
          <option value="">All categories</option>
          {[...categories, UNCATEGORIZED].map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
        </div>
      </div>

      {groups.length === 0 ? (
        <div className="rounded-[20px] border border-border bg-surface">
          <Empty title={filtered ? "No sessions match those filters" : "No sessions yet"}>
            {filtered ? "Clear the search or pick a different person or category." : "Start the timer from Overview, or add time you tracked elsewhere."}
          </Empty>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.slice(0, limit).map((g) => (
            <section key={g.day} className="overflow-hidden rounded-[20px] border border-border bg-surface">
              <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-5 py-2.5 sm:px-6">
                <span className="text-[15px] font-semibold tracking-[-0.012em]">
                  {g.day === today ? "Today · " : ""}
                  {fmtDay(g.day, { weekday: "long", month: "long", day: "numeric", year: g.day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" })}
                </span>
                {!filtered && (
                  <span className="flex items-center gap-4">
                    {defs.map((d) => {
                      const t = daily.get(d.id)?.get(g.day)?.total ?? 0;
                      return (
                        <span key={d.id} className={cn("num flex items-center gap-2 text-[14px] font-semibold", t > 0 ? "text-fg" : "font-medium text-faint")}>
                          <span className="size-2 rounded-full" style={{ background: d.color, opacity: t > 0 ? 1 : 0.35 }} />
                          {fmtDuration(t)}
                        </span>
                      );
                    })}
                  </span>
                )}
              </header>
              <ul className="divide-y divide-border">
                {g.sessions.map((s) => (
                  <SessionRow key={s.id} session={s} />
                ))}
                {g.totals.map((t) => (
                  <UntimedRow key={t.id} total={t} />
                ))}
              </ul>
            </section>
          ))}
          {groups.length > limit && (
            <Button variant="ghost" className="self-center" onClick={() => setLimit((l) => l + PAGE)}>
              Show earlier days ({groups.length - limit} more)
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function UntimedRow({ total }: { total: DailyTotal }) {
  const { memberOf, me } = useApp();
  const member = memberOf(total.user_id);
  const [def] = useSeriesDefs(member ? [member] : []);
  const mine = total.user_id === me.user_id;
  const Tag = mine ? "button" : "div";
  return (
    <li>
      <Tag
        {...(mine ? { type: "button" as const, onClick: () => openEntry({ kind: "total", day: total.day }), "aria-label": "Edit daily total" } : {})}
        className={cn("flex min-h-14 w-full items-center gap-3.5 px-5 py-3 text-left sm:px-6", mine && "transition-colors duration-150 hover:bg-surface-2/70")}
      >
        <span className="w-[148px] shrink-0 text-[14px] text-faint max-sm:hidden">No timestamps</span>
        <span className="flex min-w-0 flex-1 items-center gap-2 text-[15px]">
          <span className="size-2 shrink-0 rounded-full border-[1.5px]" style={{ borderColor: def?.color }} />
          <span className="truncate font-medium">{member?.display_name ?? "Former member"}</span>
          <span className="shrink-0 rounded-full border border-dashed border-border-strong px-2.5 text-[12px] font-medium leading-[20px] text-muted">
            {total.seconds === 0 ? "Recorded zero" : "Daily total"}
          </span>
          {total.note && <span className="truncate text-[13px] text-faint">{total.note}</span>}
        </span>
        <span className="num shrink-0 text-[15px] font-semibold">{fmtDuration(total.seconds)}</span>
      </Tag>
    </li>
  );
}
