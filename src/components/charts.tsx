"use client";

import { type ReactNode, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Daily, Granularity, Row } from "@/lib/analytics";
import { accent, useTheme } from "@/lib/theme";
import { addDays, daysIn, fmtDay, fmtDuration, startOfWeek, weekday } from "@/lib/time";
import type { Member } from "@/lib/types";
import { cn } from "./ui";

export type SeriesDef = { id: string; name: string; color: string; dashed?: boolean };

export function useSeriesDefs(members: Member[]): SeriesDef[] {
  const { resolved } = useTheme();
  return useMemo(
    () => members.map((m) => ({ id: m.user_id, name: m.display_name, color: accent(m.color, resolved) })),
    [members, resolved],
  );
}

const tick = { fontSize: 11, fill: "var(--faint)", fontFamily: "var(--font-sans)", fontWeight: 500 };

/** Hour-based axis ticks: at most ~5, on round hour values. */
function hourTicks(maxSeconds: number): number[] {
  const hours = Math.max(maxSeconds / 3600, 0.5);
  const step = [0.25, 0.5, 1, 2, 4, 5, 10, 20, 25, 50, 100, 200, 500].find((s) => hours / s <= 4.5) ?? 1000;
  const out: number[] = [];
  for (let h = 0; h < hours + step; h += step) out.push(h * 3600);
  return out;
}
const fmtAxis = (s: number) => {
  const h = s / 3600;
  return `${Number.isInteger(h) ? h : h.toFixed(h < 1 ? 2 : 1).replace(/0$/, "")}h`;
};

export function bucketLabel(key: string, g: Granularity, long = false): string {
  if (g === "month") return fmtDay(key, long ? { month: "long", year: "numeric" } : { month: "short" });
  if (g === "week") return long ? `Week of ${fmtDay(key, { month: "short", day: "numeric" })}` : fmtDay(key, { month: "short", day: "numeric" });
  return long ? fmtDay(key) : fmtDay(key, { month: "short", day: "numeric" });
}

export function TipBox({ title, rows, footer }: { title: ReactNode; rows: { name: string; color?: string; value: string; dashed?: boolean }[]; footer?: ReactNode }) {
  return (
    <div className="min-w-[160px] rounded-xl bg-elevated px-3 py-2.5 shadow-pop">
      <div className="mb-1.5 text-[12px] font-semibold text-muted">{title}</div>
      {rows.map((r, i) => (
        <div key={i} className="flex items-center justify-between gap-6 text-[13px] leading-6">
          <span className="flex items-center gap-2 text-fg/80">
            {r.color && <span className="size-2 rounded-full" style={{ background: r.color, opacity: r.dashed ? 0.5 : 1 }} />}
            {r.name}
          </span>
          <span className="num font-semibold text-fg">{r.value}</span>
        </div>
      ))}
      {footer && <div className="mt-2 border-t border-border pt-2 text-[12px] text-muted">{footer}</div>}
    </div>
  );
}

type RechartsTip = { active?: boolean; label?: string | number; payload?: { name?: string; value?: number; color?: string; strokeDasharray?: string }[] };

function ChartTip({ active, label, payload, g, footer }: RechartsTip & { g: Granularity; footer?: (key: string) => ReactNode }) {
  if (!active || !payload?.length || label === undefined) return null;
  return (
    <TipBox
      title={bucketLabel(String(label), g, true)}
      rows={payload.map((p) => ({ name: p.name ?? "", color: p.color, value: fmtDuration(p.value ?? 0), dashed: !!p.strokeDasharray }))}
      footer={footer?.(String(label))}
    />
  );
}
const tip = (g: Granularity, footer?: (key: string) => ReactNode) =>
  function renderTip(props: unknown) {
    return <ChartTip {...(props as RechartsTip)} g={g} footer={footer} />;
  };

function xTicks(rows: Row[], max = 8): string[] {
  if (rows.length <= max) return rows.map((r) => r.key);
  const step = Math.ceil(rows.length / max);
  return rows.filter((_, i) => (rows.length - 1 - i) % step === 0).map((r) => r.key);
}

export function BarsChart({
  rows,
  series,
  granularity = "day",
  height = 220,
  goal,
  footer,
}: {
  rows: Row[];
  series: SeriesDef[];
  granularity?: Granularity;
  /** pixels, or "fill" to take the parent's height (min 200px) */
  height?: number | "fill";
  /** seconds; drawn as a faint reference line */
  goal?: number;
  footer?: (key: string) => ReactNode;
}) {
  const max = Math.max(goal ?? 0, ...rows.flatMap((r) => series.map((s) => r.v[s.id] ?? 0)));
  const ticks = hourTicks(max);
  const chart = (
    <ResponsiveContainer width="100%" height={height === "fill" ? "100%" : height}>
      <BarChart data={rows} margin={{ top: 8, right: 14, bottom: 0, left: 0 }} barGap={3} barCategoryGap={rows.length > 40 ? "12%" : "24%"}>
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis dataKey="key" ticks={xTicks(rows)} tickFormatter={(k: string) => bucketLabel(k, granularity)} tick={tick} axisLine={false} tickLine={false} tickMargin={10} interval={0} />
        <YAxis ticks={ticks} domain={[0, ticks[ticks.length - 1]]} tickFormatter={fmtAxis} tick={tick} axisLine={false} tickLine={false} width={36} />
        <Tooltip content={tip(granularity, footer)} cursor={{ fill: "var(--surface-2)", radius: 6 }} isAnimationActive={false} />
        {goal ? <ReferenceLine y={goal} stroke="var(--faint)" strokeOpacity={0.6} strokeDasharray="2 4" /> : null}
        {series.map((s) => (
          <Bar key={s.id} name={s.name} dataKey={(r: Row) => r.v[s.id]} fill={s.color} radius={[3, 3, 0, 0]} maxBarSize={16} isAnimationActive={false} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
  if (height !== "fill") return chart;
  return (
    <div className="relative min-h-[200px] flex-1">
      <div className="absolute inset-0">{chart}</div>
    </div>
  );
}

export function LinesChart({
  rows,
  series,
  granularity = "day",
  height = 220,
  reference,
}: {
  rows: Row[];
  /** `id` is the key into row.v; dashed series render as a lighter dashed line */
  series: SeriesDef[];
  granularity?: Granularity;
  height?: number;
  reference?: number;
}) {
  const max = Math.max(reference ?? 0, ...rows.flatMap((r) => series.map((s) => r.v[s.id] ?? 0)));
  const ticks = hourTicks(max);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={rows} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis dataKey="key" ticks={xTicks(rows)} tickFormatter={(k: string) => bucketLabel(k, granularity)} tick={tick} axisLine={false} tickLine={false} tickMargin={10} interval={0} />
        <YAxis ticks={ticks} domain={[0, ticks[ticks.length - 1]]} tickFormatter={fmtAxis} tick={tick} axisLine={false} tickLine={false} width={36} />
        <Tooltip content={tip(granularity)} cursor={{ stroke: "var(--faint)", strokeWidth: 1, strokeDasharray: "2 3" }} isAnimationActive={false} />
        {reference ? <ReferenceLine y={reference} stroke="var(--faint)" strokeOpacity={0.6} strokeDasharray="2 4" /> : null}
        {series.map((s) => (
          <Line
            key={s.id}
            name={s.name}
            type="monotone"
            dataKey={(r: Row) => r.v[s.id]}
            stroke={s.color}
            strokeWidth={1.5}
            strokeOpacity={s.dashed ? 0.55 : 1}
            strokeDasharray={s.dashed ? "3 3" : undefined}
            dot={rows.length === 1 ? { r: 2.5, fill: s.color, strokeWidth: 0 } : false}
            activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--bg)" }}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function Legend({ series, className }: { series: SeriesDef[]; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1", className)}>
      {series.map((s) => (
        <span key={s.id} className="flex items-center gap-2 text-[13px] font-medium text-muted">
          <span
            className="h-[3px] w-3.5 rounded-full"
            style={s.dashed ? { backgroundImage: `linear-gradient(90deg, ${s.color} 50%, transparent 50%)`, backgroundSize: "4px 2px", opacity: 0.7 } : { background: s.color }}
          />
          {s.name}
        </span>
      ))}
    </div>
  );
}

// ───────────────────────────── hover tooltip for hand-drawn charts ─────────────────────────────

type Hover = { x: number; y: number; node: ReactNode } | null;
function useHover() {
  const [hover, setHover] = useState<Hover>(null);
  const show = (e: React.MouseEvent<HTMLElement | SVGElement>, node: ReactNode) => {
    const host = (e.currentTarget.closest("[data-hover-host]") as HTMLElement).getBoundingClientRect();
    const r = e.currentTarget.getBoundingClientRect();
    setHover({ x: r.left + r.width / 2 - host.left, y: r.top - host.top, node });
  };
  const layer = hover && (
    <div className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full pb-2" style={{ left: hover.x, top: hover.y }}>
      {hover.node}
    </div>
  );
  return { show, hide: () => setHover(null), layer };
}

// ───────────────────────────── activity heatmap ─────────────────────────────

const CELL = 12;
const GAP = 3;

export function Heatmap({ daily, series, from, to, today }: { daily: Daily; series: SeriesDef[]; from: string; to: string; today: string }) {
  const { show, hide, layer } = useHover();
  const start = startOfWeek(from);
  const days = daysIn(start, to);
  const weeks = Math.ceil(days.length / 7);
  let max = 3600;
  for (const s of series) for (const d of days) max = Math.max(max, daily.get(s.id)?.get(d)?.total ?? 0);

  const months: { col: number; label: string }[] = [];
  for (let w = 0; w < weeks; w++) {
    const first = days[w * 7];
    const prev = w > 0 ? days[(w - 1) * 7] : null;
    if (!prev || prev.slice(0, 7) !== first.slice(0, 7)) {
      if (months.length === 0 || w - months[months.length - 1].col >= 3) months.push({ col: w, label: fmtDay(first, { month: "short" }) });
    }
  }

  return (
    <div data-hover-host className="relative" onMouseLeave={hide}>
      <div className="overflow-x-auto pb-1">
        <div className="flex w-max flex-col gap-6 xl:flex-row xl:gap-16">
          {series.map((s) => (
            <div key={s.id} style={{ minWidth: weeks * (CELL + GAP) + 30 }}>
              {series.length > 1 && <div className="mb-2 pl-[30px] text-[13px] font-medium text-fg/80">{s.name}</div>}
              <div className="flex">
                <div className="flex w-[30px] shrink-0 flex-col text-[10px] font-medium text-faint" style={{ gap: GAP, paddingTop: 18 }}>
                  {["Mon", "", "Wed", "", "Fri", "", ""].map((l, i) => (
                    <span key={i} style={{ height: CELL, lineHeight: `${CELL}px` }}>
                      {l}
                    </span>
                  ))}
                </div>
                <div>
                  <div className="relative h-[18px] text-[10px] font-medium text-faint">
                    {months.map((m) => (
                      <span key={m.col} className="absolute top-0" style={{ left: m.col * (CELL + GAP) }}>
                        {m.label}
                      </span>
                    ))}
                  </div>
                  <div className="grid grid-flow-col" style={{ gridTemplateRows: `repeat(7, ${CELL}px)`, gap: GAP }}>
                    {days.map((d) => {
                      const c = daily.get(s.id)?.get(d);
                      const t = c?.total ?? 0;
                      const outside = d < from || d > today;
                      const level = t <= 0 ? 0 : Math.min(4, 1 + Math.floor((t / max) * 3.999));
                      return (
                        <span
                          key={d}
                          onMouseEnter={(e) =>
                            !outside &&
                            show(
                              e,
                              <TipBox
                                title={fmtDay(d)}
                                rows={[{ name: s.name, color: s.color, value: t > 0 ? fmtDuration(t) : c?.explicitZero ? "0m recorded" : "No record" }]}
                                footer={c && c.untimed > 0 ? `${fmtDuration(c.untimed)} without timestamps` : undefined}
                              />,
                            )
                          }
                          className="rounded-[3px] transition-[outline-color] duration-100 [outline:1px_solid_transparent] hover:[outline-color:var(--fg)]"
                          style={{
                            width: CELL,
                            height: CELL,
                            visibility: outside ? "hidden" : undefined,
                            background: level ? s.color : "var(--surface-2)",
                            opacity: level ? [0, 0.28, 0.5, 0.75, 1][level] : 1,
                            boxShadow: c?.explicitZero ? "inset 0 0 0 1px var(--border-strong)" : undefined,
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
      {layer}
    </div>
  );
}

// ───────────────────────────── time of day ─────────────────────────────

const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "a" : "p"}`;

/** 24 local hours. First person rises above the axis, the second hangs below it. */
export function HourChart({ series, hists, days }: { series: SeriesDef[]; hists: number[][]; days: number }) {
  const { show, hide, layer } = useHover();
  const max = Math.max(1, ...hists.flat());
  const two = series.length > 1;
  const H = two ? 70 : 120;
  return (
    <div data-hover-host className="relative" onMouseLeave={hide}>
      <div className="flex gap-1">
        {Array.from({ length: 24 }, (_, h) => (
          <div
            key={h}
            className="group flex flex-1 flex-col"
            onMouseEnter={(e) =>
              show(
                e,
                <TipBox
                  title={`${hourLabel(h)}m – ${hourLabel((h + 1) % 24)}m`}
                  rows={series.map((s, i) => ({ name: s.name, color: s.color, value: fmtDuration(hists[i][h]) }))}
                  footer={days > 1 ? `Total across ${days} days` : undefined}
                />,
              )
            }
          >
            <div className="flex items-end" style={{ height: H }}>
              <div className="w-full rounded-t-[3px] transition-opacity duration-150 group-hover:opacity-70" style={{ height: `${(hists[0][h] / max) * 100}%`, background: series[0].color, minHeight: hists[0][h] > 0 ? 2 : 0 }} />
            </div>
            <div className="my-0.5 h-px bg-border-strong" />
            {two && (
              <div className="flex items-start" style={{ height: H }}>
                <div className="w-full rounded-b-[3px] transition-opacity duration-150 group-hover:opacity-70" style={{ height: `${(hists[1][h] / max) * 100}%`, background: series[1].color, minHeight: hists[1][h] > 0 ? 2 : 0 }} />
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-2.5 flex justify-between text-[11px] font-medium text-faint">
        {["12a", "3a", "6a", "9a", "12p", "3p", "6p", "9p", "12a"].map((l, i) => (
          <span key={i}>{l}</span>
        ))}
      </div>
      {layer}
    </div>
  );
}

// ───────────────────────────── weekly race ─────────────────────────────

/** Cumulative hours through the week, one thin line per person, against a goal line. */
export function WeekRace({ daily, series, weekStart, today, goal, height = 150 }: { daily: Daily; series: SeriesDef[]; weekStart: string; today: string; goal?: number; height?: number }) {
  const rows = useMemo(() => {
    const acc: Record<string, number> = Object.fromEntries(series.map((s) => [s.id, 0]));
    return daysIn(weekStart, addDays(weekStart, 6)).map((d) => {
      const v: Record<string, number> = {};
      for (const s of series) {
        acc[s.id] += daily.get(s.id)?.get(d)?.total ?? 0;
        if (d <= today) v[s.id] = acc[s.id];
      }
      return { key: d, v };
    });
  }, [daily, series, weekStart, today]);
  const max = Math.max(goal ?? 0, ...rows.flatMap((r) => Object.values(r.v)));
  const ticks = hourTicks(max);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={rows} margin={{ top: 8, right: 10, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--grid)" />
        <XAxis dataKey="key" tickFormatter={(k: string) => ["M", "T", "W", "T", "F", "S", "S"][weekday(k)]} tick={tick} axisLine={false} tickLine={false} tickMargin={10} interval={0} />
        <YAxis ticks={ticks} domain={[0, ticks[ticks.length - 1]]} tickFormatter={fmtAxis} tick={tick} axisLine={false} tickLine={false} width={36} />
        <Tooltip content={tip("day")} cursor={{ stroke: "var(--faint)", strokeWidth: 1, strokeDasharray: "2 3" }} isAnimationActive={false} />
        {goal ? <ReferenceLine y={goal} stroke="var(--faint)" strokeOpacity={0.6} strokeDasharray="2 4" /> : null}
        {series.map((s) => (
          <Line key={s.id} name={s.name} type="linear" dataKey={(r: Row) => r.v[s.id]} stroke={s.color} strokeWidth={1.5} dot={{ r: 2.5, fill: s.color, strokeWidth: 0 }} activeDot={{ r: 4.5, strokeWidth: 2, stroke: "var(--bg)" }} isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
