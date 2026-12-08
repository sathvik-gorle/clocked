"use client";

import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/components/app-provider";
import { PageHeader } from "@/components/shell";
import { Button, cn, Label, Panel } from "@/components/ui";
import { sumMap, sumRange, weekRecap } from "@/lib/analytics";
import { useCoarseNow } from "@/lib/clock";
import { drawRecap, pctText, RECAP_H, RECAP_W, recapRange } from "@/lib/recap-image";
import { addDays, fmtDay, fmtDuration, startOfWeek } from "@/lib/time";

const stepBtn =
  "flex size-8 items-center justify-center rounded-full text-muted transition-[background-color,color] duration-150 hover:bg-bg hover:text-fg disabled:pointer-events-none disabled:opacity-30";

export default function RecapPage() {
  const { members, daily, sessions, workspace, tz, today, overlap, firstDay } = useApp();
  const now = useCoarseNow();
  const thisWeek = startOfWeek(today);
  // Default to the last finished week; the one in progress is a click away.
  const [weekStart, setWeekStart] = useState(() => addDays(thisWeek, -7));
  const canvas = useRef<HTMLCanvasElement>(null);

  const recap = useMemo(
    () => weekRecap(daily, sessions, members, workspace.shared_weekly_goal_minutes, weekStart, tz, now),
    [daily, sessions, members, workspace.shared_weekly_goal_minutes, weekStart, tz, now],
  );
  // The card is always dark, so it uses the raw accent colours.
  const people = useMemo(() => members.map((m) => ({ id: m.user_id, name: m.display_name, color: m.color })), [members]);

  useEffect(() => {
    let cancelled = false;
    const paint = () => !cancelled && canvas.current && drawRecap(canvas.current, recap, people);
    paint();
    void document.fonts.ready.then(paint);
    return () => {
      cancelled = true;
    };
  }, [recap, people]);

  const inProgress = weekStart === thisWeek;
  const earliest = firstDay ? startOfWeek(firstDay) : thisWeek;

  const history = useMemo(() => {
    const out: { week: string; totals: number[]; together: number }[] = [];
    for (let w = thisWeek; w >= earliest && out.length < 12; w = addDays(w, -7)) {
      out.push({
        week: w,
        totals: members.map((m) => sumRange(daily, m.user_id, w, addDays(w, 6))),
        together: sumMap(overlap, w, addDays(w, 6)),
      });
    }
    return out;
  }, [thisWeek, earliest, members, daily, overlap]);

  const save = () => {
    canvas.current?.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `clocked-recap-${weekStart}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, "image/png");
  };

  const summary = recap.users
    .map((u) => {
      const name = people.find((p) => p.id === u.user)?.name;
      return `${name}: ${fmtDuration(u.total)}${u.change !== null ? ` (${pctText(u.change)} vs previous week)` : ""}`;
    })
    .join(". ");

  return (
    <div className="fade-in mx-auto max-w-[960px]">
      <PageHeader title="Weekly recap" sub={inProgress ? "This week, still in progress." : "A finished week, Monday to Sunday."}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-10 items-center gap-0.5 rounded-full bg-surface-2 p-1">
            <button aria-label="Previous week" disabled={weekStart <= earliest} onClick={() => setWeekStart(addDays(weekStart, -7))} className={stepBtn}>
              <ChevronLeft size={18} />
            </button>
            <span className="num min-w-[150px] px-2 text-center text-[14px] font-semibold">{recapRange(recap)}</span>
            <button aria-label="Next week" disabled={inProgress} onClick={() => setWeekStart(addDays(weekStart, 7))} className={stepBtn}>
              <ChevronRight size={18} />
            </button>
          </div>
          <Button variant="primary" onClick={save}>
            <Download /> Save image
          </Button>
        </div>
      </PageHeader>

      <div className="overflow-hidden rounded-[24px] border border-border bg-[#09090B]">
        <canvas
          ref={canvas}
          role="img"
          aria-label={`Weekly recap for ${recapRange(recap)}. ${summary}. Combined ${fmtDuration(recap.combined)}. Focusing together ${fmtDuration(recap.simultaneous)}.`}
          className="block h-auto w-full"
          style={{ aspectRatio: `${RECAP_W} / ${RECAP_H}` }}
        />
      </div>

      <Panel title="Previous weeks" className="mt-5" bodyClassName="overflow-x-auto p-0! pt-1!">
        <table className="w-full min-w-[640px] whitespace-nowrap text-[14px] [&_td:first-child]:pl-5 [&_td:last-child]:pr-5 sm:[&_td:first-child]:pl-6 sm:[&_td:last-child]:pr-6 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5 sm:[&_th:first-child]:pl-6 sm:[&_th:last-child]:pr-6">
          <thead>
            <tr className="border-b border-border text-left">
              <th className="px-3 py-2.5 font-normal"><Label>Week of</Label></th>
              {people.map((p) => (
                <th key={p.id} className="px-3 py-2.5 text-right font-normal">
                  <span className="inline-flex items-center gap-2 text-[13px] font-medium text-muted">
                    <span className="size-2 rounded-full" style={{ background: p.color }} />
                    {p.name}
                  </span>
                </th>
              ))}
              {people.length > 1 && <th className="px-3 py-2.5 text-right font-normal"><Label>Difference</Label></th>}
              <th className="px-3 py-2.5 text-right font-normal"><Label>Combined</Label></th>
              {people.length > 1 && <th className="px-3 py-2.5 text-right font-normal"><Label>Together</Label></th>}
              <th className="px-3 py-2.5 text-right font-normal"><Label>Shared goal</Label></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {history.map((h) => {
              const combined = h.totals.reduce((a, b) => a + b, 0);
              const diff = h.totals.length > 1 ? h.totals[0] - h.totals[1] : 0;
              const goal = workspace.shared_weekly_goal_minutes * 60;
              return (
                <tr key={h.week} onClick={() => setWeekStart(h.week)} className={cn("cursor-pointer transition-colors duration-100 hover:bg-surface-2/60", h.week === weekStart && "bg-surface-2 hover:bg-surface-2")}>
                  <td className="px-3 py-3 font-medium">
                    {fmtDay(h.week, { month: "short", day: "numeric" })}
                    {h.week === thisWeek && <span className="ml-2 text-[12px] font-medium text-faint">In progress</span>}
                  </td>
                  {h.totals.map((t, i) => (
                    <td key={i} className="num px-3 py-3 text-right font-semibold">{fmtDuration(t)}</td>
                  ))}
                  {people.length > 1 && (
                    <td className="num px-3 py-3 text-right text-[13px] text-muted">
                      {Math.abs(diff) < 60 ? "level" : `${people[diff > 0 ? 0 : 1].name} +${fmtDuration(Math.abs(diff))}`}
                    </td>
                  )}
                  <td className="num px-3 py-3 text-right font-semibold">{fmtDuration(combined)}</td>
                  {people.length > 1 && <td className="num px-3 py-3 text-right text-muted">{fmtDuration(h.together)}</td>}
                  <td className="num px-3 py-3 text-right text-muted">{goal > 0 ? `${Math.round((combined / goal) * 100)}%` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}
