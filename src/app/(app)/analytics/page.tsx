"use client";

import * as Popover from "@radix-ui/react-popover";
import { Check, Filter } from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { useApp } from "@/components/app-provider";
import { BarsChart, bucketLabel, Heatmap, HourChart, Legend, LinesChart, type SeriesDef, useSeriesDefs } from "@/components/charts";
import { PageHeader } from "@/components/shell";
import { cn, Empty, Input, Label, Panel, Segmented, Stat, Tip } from "@/components/ui";
import {
  buildDaily,
  change,
  cumulative,
  type Granularity,
  hourHistogram,
  monthToDate,
  RANGES,
  type RangeId,
  resolveRange,
  rolling,
  type Row,
  series,
  streaks,
  sumMap,
  UNCATEGORIZED,
  userStats,
  weekToDate,
} from "@/lib/analytics";
import { useCoarseNow } from "@/lib/clock";
import { addDays, addMonths, diffDays, fmtDay, fmtDuration, startOfMonth, startOfWeek, WEEKDAYS } from "@/lib/time";

const pct = (c: number | null) => (c === null ? null : `${c >= 0 ? "+" : "−"}${Math.abs(c * 100).toFixed(0)}%`);

export default function Analytics() {
  const { members, me, mate, daily: allDaily, sessions, snap, tz, today, workspace, firstDay, overlap, categories } = useApp();
  const now = useCoarseNow();

  const [rangeId, setRangeId] = useState<RangeId>("30d");
  const [custom, setCustom] = useState({ from: addDays(today, -13), to: today });
  const [view, setView] = useState<string>("both");
  const [gPick, setGPick] = useState<{ range: RangeId; g: Granularity } | null>(null);
  const [cats, setCats] = useState<Set<string> | null>(null);

  const { from, to } = resolveRange(rangeId, today, { semesterStart: workspace.semester_start, firstDay, custom });
  const span = diffDays(from, to) + 1;
  const autoG: Granularity = span <= 45 ? "day" : span <= 200 ? "week" : "month";
  const g = gPick?.range === rangeId ? gPick.g : autoG;

  const shown = useMemo(() => (view === "both" ? members : members.filter((m) => m.user_id === view)), [members, view]);
  const defs = useSeriesDefs(shown);
  const ids = useMemo(() => shown.map((m) => m.user_id), [shown]);

  const daily = useMemo(
    () => (cats && snap ? buildDaily(snap.sessions, snap.dailyTotals, tz, now, cats) : allDaily),
    [cats, snap, tz, now, allDaily],
  );

  const main = useMemo(() => series(daily, ids, from, to, g), [daily, ids, from, to, g]);
  const dayRows = useMemo(() => series(daily, ids, from, to, "day"), [daily, ids, from, to]);
  const cumul = useMemo(() => cumulative(dayRows, ids), [dayRows, ids]);

  const rollRows = useMemo(() => {
    const r7 = rolling(daily, ids, from, to, 7);
    const r30 = rolling(daily, ids, from, to, 30);
    return r7.map((r, i) => ({ key: r.key, v: { ...r.v, ...Object.fromEntries(ids.map((u) => [`${u}:30`, r30[i].v[u]])) } }));
  }, [daily, ids, from, to]);
  const rollDefs: SeriesDef[] = [
    ...defs.map((d) => ({ ...d, name: `${d.name} · 7d` })),
    ...defs.map((d) => ({ ...d, id: `${d.id}:30`, name: `${d.name} · 30d`, dashed: true })),
  ];

  const stats = useMemo(
    () => shown.map((m) => userStats(daily, sessions, m.user_id, from, to, tz, now, cats)),
    [shown, daily, sessions, from, to, tz, now, cats],
  );
  const hists = useMemo(
    () => shown.map((m) => hourHistogram(sessions, m.user_id, tz, now, from, to, cats)),
    [shown, sessions, tz, now, from, to, cats],
  );
  const hasHours = hists.some((h) => h.some((v) => v > 0));

  // Weekly + monthly comparisons always show whole periods that touch the range.
  const weekRows = useMemo(() => {
    const start = startOfWeek(span < 56 ? addDays(to, -55) : from);
    return series(daily, ids, start, to, "week");
  }, [daily, ids, from, to, span]);
  const monthRows = useMemo(() => {
    const start = startOfMonth(span < 150 ? addMonths(to, -5) : from);
    const first = addMonths(start, -1);
    const rows = series(daily, ids, first, to, "month");
    const firstMonth = firstDay ? startOfMonth(firstDay) : startOfMonth(today);
    return rows.slice(1).map((r, i) => ({ row: r, prev: rows[i] })).filter(({ row }) => row.key >= firstMonth);
  }, [daily, ids, from, to, span, firstDay, today]);

  const overlapRows: Row[] = useMemo(() => {
    const rows = series(new Map([["o", new Map([...overlap].map(([d, s]) => [d, { timed: s, untimed: 0, total: s, sessions: 0, explicitZero: false }]))]]), ["o"], from, to, g);
    return rows;
  }, [overlap, from, to, g]);
  const overlapDef: SeriesDef[] = [{ id: "o", name: "Together", color: "var(--muted)" }];
  const weekStart = startOfWeek(today);

  const toggleCat = (c: string) => {
    const all = [...categories, UNCATEGORIZED];
    const next = new Set(cats ?? all);
    if (next.has(c)) next.delete(c);
    else next.add(c);
    setCats(next.size === all.length ? null : next);
  };

  const total = stats.reduce((a, s) => a + s.total, 0);

  return (
    <div className="fade-in">
      <PageHeader
        title="Analytics"
        sub={
          <span className="num">
            {fmtDay(from, { month: "short", day: "numeric", year: "numeric" })} – {fmtDay(to, { month: "short", day: "numeric", year: "numeric" })} · {span} {span === 1 ? "day" : "days"}
          </span>
        }
      />

      <div className="no-scrollbar sticky top-[calc(4rem+env(safe-area-inset-top))] z-10 -mx-4 mb-6 flex items-center gap-2 overflow-x-auto border-b border-border bg-bg/85 px-4 py-3 backdrop-blur-xl backdrop-saturate-150 sm:-mx-6 sm:px-6 lg:flex-wrap lg:overflow-visible">
        <div className="shrink-0">
          <Segmented label="Time range" options={RANGES.map((r) => ({ id: r.id, label: r.label }))} value={rangeId} onChange={setRangeId} />
        </div>
        {rangeId === "custom" && (
          <div className="flex shrink-0 items-center gap-1.5">
            <Input type="date" aria-label="From" max={today} value={custom.from} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} className="h-10! w-[150px] rounded-full! text-[14px]!" />
            <span className="text-faint">–</span>
            <Input type="date" aria-label="To" max={today} value={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} className="h-10! w-[150px] rounded-full! text-[14px]!" />
          </div>
        )}
        <div className="flex shrink-0 items-center gap-2 lg:ml-auto">
          {mate && (
            <Segmented
              label="People"
              options={[{ id: "both", label: "Compare" }, ...members.map((m) => ({ id: m.user_id, label: m.user_id === me.user_id ? "Me" : m.display_name }))]}
              value={view}
              onChange={setView}
            />
          )}
          <Segmented
            label="Aggregation"
            options={[
              { id: "day", label: "Day" },
              { id: "week", label: "Week" },
              { id: "month", label: "Month" },
            ]}
            value={g}
            onChange={(v) => setGPick({ range: rangeId, g: v })}
          />
          <Popover.Root>
            <Popover.Trigger
              className={cn(
                "flex h-10 items-center gap-2 rounded-full px-4 text-[13px] font-medium transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97]",
                cats ? "bg-fg font-semibold text-bg" : "bg-surface-2 text-muted hover:text-fg",
              )}
            >
              <Filter size={14} />
              {cats ? `${cats.size} ${cats.size === 1 ? "category" : "categories"}` : "Categories"}
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="end" sideOffset={8} className="pop-in z-50 w-64 rounded-2xl bg-elevated p-1.5 shadow-pop">
                {[...categories, UNCATEGORIZED].map((c) => {
                  const on = !cats || cats.has(c);
                  return (
                    <button key={c} role="menuitemcheckbox" aria-checked={on} onClick={() => toggleCat(c)} className="flex h-10 w-full items-center justify-between rounded-xl px-3 text-left text-[15px] text-fg transition-colors duration-75 hover:bg-surface-2">
                      <span className={cn(!on && "text-faint line-through decoration-faint/60")}>{c}</span>
                      {on && <Check size={16} />}
                    </button>
                  );
                })}
                <div className="mt-1.5 flex items-center justify-between border-t border-border px-3 pb-1.5 pt-2.5">
                  <button className="rounded text-[13px] font-semibold text-fg hover:opacity-80" onClick={() => setCats(null)}>
                    Show all
                  </button>
                  <span className="text-[12px] text-faint">Filters timed sessions</span>
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
      </div>

      {cats && (
        <p className="mb-5 rounded-2xl bg-surface-2 px-4 py-3 text-[14px] leading-snug text-muted">
          Category filter on: daily totals entered without timestamps have no category, so they are left out of everything below. Simultaneous focus is not filtered.
        </p>
      )}

      <div className="grid gap-4 sm:gap-5 lg:grid-cols-2">
        <Panel title={`Focus per ${g}`} action={<Legend series={defs} />} className="lg:col-span-2" bodyClassName={chartBody}>
          {total > 0 ? <BarsChart rows={main} series={defs} granularity={g} height={280} /> : <Empty title="Nothing recorded in this range">Try a wider range, or start a session.</Empty>}
        </Panel>

        <Panel title="Statistics" className="lg:col-span-2" bodyClassName="p-0! pt-1!">
          <StatsTable
            names={defs}
            groups={[
              { title: "In range", rows: [
              ["Total focus", stats.map((s) => fmtDuration(s.total))],
              ["Average per calendar day", stats.map((s) => fmtDuration(s.avgPerCalendarDay))],
              ["Average per logged day", stats.map((s) => (s.avgPerLoggedDay === null ? null : fmtDuration(s.avgPerLoggedDay)))],
              ["Median logged day", stats.map((s) => (s.medianLoggedDay === null ? null : fmtDuration(s.medianLoggedDay)))],
              [
                "Days logged",
                stats.map((s) => (
                  <Tip key="d" content={`${s.calendarDays - s.loggedDays - s.explicitZeroDays} with no record · ${s.explicitZeroDays} recorded as zero`}>
                    <span>
                      {s.loggedDays} <span className="text-faint">/ {s.calendarDays}</span>
                    </span>
                  </Tip>
                )),
              ],
              ] },
              { title: "Sessions & records", rows: [
              ["Most productive day", stats.map((s) => (s.bestDay ? <Sub key="b" main={fmtDuration(s.bestDay.seconds)} sub={fmtDay(s.bestDay.day, { month: "short", day: "numeric" })} /> : null))],
              ["Most productive weekday", stats.map((s) => (s.bestWeekday ? <Sub key="w" main={WEEKDAYS[s.bestWeekday.weekday]} sub={`${fmtDuration(s.bestWeekday.avg)} avg`} /> : null))],
              ["Longest session", stats.map((s) => (s.longestSession ? <Sub key="l" main={fmtDuration(s.longestSession.seconds)} sub={fmtDay(s.longestSession.day, { month: "short", day: "numeric" })} /> : null))],
              ["Completed sessions", stats.map((s) => String(s.completedSessions))],
              ["Average session", stats.map((s) => (s.avgSession === null ? null : fmtDuration(s.avgSession)))],
              ] },
              { title: "Streaks · as of today", rows: [
              ["Current streak", shown.map((m) => days(streaks(daily.get(m.user_id), today).current))],
              ["Longest streak", shown.map((m) => days(streaks(daily.get(m.user_id), today).longest))],
              ] },
              { title: "Momentum · as of today", rows: [
              ["Week to date vs last week", shown.map((m) => <Delta key="w" c={weekToDate(daily, m.user_id, today)} />)],
              ["Month to date vs last month", shown.map((m) => <Delta key="m" c={monthToDate(daily, m.user_id, today)} />)],
            ] },
            ]}
          />
        </Panel>

        <Panel title="Rolling average" action={<Legend series={[{ id: "a", name: "7-day", color: "var(--muted)" }, { id: "b", name: "30-day", color: "var(--muted)", dashed: true }]} />} bodyClassName={chartBody}>
          <LinesChart rows={rollRows} series={rollDefs} />
        </Panel>

        <Panel title="Cumulative focus" action={<Legend series={defs} />} bodyClassName={chartBody}>
          <LinesChart rows={cumul} series={defs} />
        </Panel>

        <Panel title="Activity" action={<HeatLegend />} className="lg:col-span-2">
          <Heatmap daily={daily} series={defs} from={span < 126 ? addDays(to, -125) : from} to={to} today={today} />
        </Panel>

        <Panel title="Time of day" action={<Label className="text-faint">{tz.replace(/_/g, " ")}</Label>}>
          {hasHours ? <HourChart series={defs} hists={hists} days={span} /> : <Empty title="No timestamped sessions in this range">Daily totals without timestamps can&apos;t be placed on the clock.</Empty>}
        </Panel>

        <Panel title="Simultaneous focus" bodyClassName="flex flex-col gap-5">
          {mate ? (
            <>
              <div className="grid grid-cols-3 gap-4">
                <Stat label="Today" value={fmtDuration(overlap.get(today) ?? 0)} />
                <Stat label="This week" value={fmtDuration(sumMap(overlap, weekStart, today))} />
                <Stat label="In range" value={fmtDuration(sumMap(overlap, from, to))} />
              </div>
              <div className="-mb-1 -ml-2">
                <BarsChart rows={overlapRows} series={overlapDef} granularity={g} height={132} />
              </div>
              <p className="text-[13px] text-faint">Exact overlap of both timers, from session timestamps.</p>
            </>
          ) : (
            <Empty title="Waiting for a roommate">Overlap appears once two people are tracking.</Empty>
          )}
        </Panel>

        <Panel title="Weekly comparison" action={<Legend series={defs} />} bodyClassName={chartBody}>
          <BarsChart rows={weekRows} series={defs} granularity="week" height={200} />
        </Panel>

        <Panel title="Monthly comparison" bodyClassName="flex flex-col p-0! pt-1!">
          <table className="w-full text-[14px]">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="py-2.5 pl-5 pr-3 font-normal sm:pl-6"><Label>Month</Label></th>
                {defs.map((d) => (
                  <th key={d.id} className="px-3 py-2.5 text-right font-normal last:pr-5 sm:last:pr-6" colSpan={2}>
                    <span className="inline-flex items-center gap-2 text-[13px] font-medium text-muted">
                      <span className="size-2 rounded-full" style={{ background: d.color }} />
                      {d.name}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {[...monthRows].reverse().map(({ row, prev }) => (
                <tr key={row.key}>
                  <td className="py-3 pl-5 pr-3 text-fg/85 sm:pl-6">
                    {bucketLabel(row.key, "month", true)}
                    {row.key === startOfMonth(today) && <span className="ml-2 text-[12px] font-medium text-faint">to date</span>}
                  </td>
                  {ids.map((u) => {
                    // The month in progress is compared with the same days of last month, never a full month.
                    const current = row.key === startOfMonth(today);
                    const c = pct(current ? monthToDate(daily, u, today).change : change(row.v[u], prev.v[u]));
                    return (
                      <Fragment key={u}>
                        <td className="num py-3 pl-6 text-right font-semibold">{fmtDuration(row.v[u])}</td>
                        <td className="num w-[72px] py-3 pr-3 text-right text-[13px] text-muted last:pr-5 sm:last:pr-6">
                          {c ?? <Tip content="No time in the previous month to compare with"><span>—</span></Tip>}
                        </td>
                      </Fragment>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-auto border-t border-border px-5 py-3.5 text-[13px] leading-snug text-faint sm:px-6">
            Change is against the previous month; the month in progress is compared with the same days of last month.
          </p>
        </Panel>
      </div>
    </div>
  );
}

const chartBody = "pb-4! pl-2! pr-4! pt-2! sm:pl-3! sm:pr-5!";
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

function Sub({ main, sub }: { main: string; sub: string }) {
  return (
    <span>
      {main} <span className="text-[13px] font-normal text-faint max-sm:block sm:ml-1">{sub}</span>
    </span>
  );
}

function Delta({ c }: { c: { current: number; previous: number; change: number | null } }) {
  const text = pct(c.change);
  return (
    <Tip content={`${fmtDuration(c.current)} now · ${fmtDuration(c.previous)} at the same point before`}>
      <span>{text ?? <span className="text-faint">{c.current > 0 ? "no baseline" : "—"}</span>}</span>
    </Tip>
  );
}

function StatsTable({ names, groups }: { names: SeriesDef[]; groups: { title: string; rows: [string, (ReactNode | null)[]][] }[] }) {
  return (
    <div className="grid lg:grid-cols-2">
      {groups.map((group, gi) => (
        <table key={group.title} className={cn("w-full border-border text-[14px]", gi > 0 && "border-t", gi === 1 && "lg:border-t-0", gi % 2 === 1 && "lg:border-l")}>
          <thead>
            <tr>
              <th className="pb-2 pl-5 pr-3 pt-4 text-left font-normal sm:pl-6">
                <span className="text-[13px] font-semibold text-fg">{group.title}</span>
              </th>
              {names.map((n) => (
                <th key={n.id} className="px-3 pb-2 pt-4 text-right font-normal last:pr-5 sm:last:pr-6">
                  <span className="inline-flex items-center gap-2 text-[13px] font-medium text-muted">
                    <span className="size-2 rounded-full" style={{ background: n.color }} />
                    {n.name}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {group.rows.map(([label, values]) => (
              <tr key={label} className="transition-colors duration-100 hover:bg-surface-2/50">
                <td className="py-2.5 pl-5 pr-3 text-muted sm:pl-6">{label}</td>
                {values.map((v, i) => (
                  <td key={i} className="num whitespace-nowrap px-3 py-2.5 text-right font-semibold last:pr-5 sm:last:pr-6">
                    {v ?? <span className="text-faint">—</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}

function HeatLegend() {
  return (
    <span className="flex items-center gap-1.5 text-[12px] font-medium text-faint">
      Less
      {[0, 0.28, 0.5, 0.75, 1].map((o) => (
        <span key={o} className="size-[10px] rounded-[3px]" style={{ background: o ? "var(--muted)" : "var(--surface-2)", opacity: o || 1 }} />
      ))}
      More
    </span>
  );
}
