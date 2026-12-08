"use client";

import * as Menu from "@radix-ui/react-dropdown-menu";
import { Download, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { now as clockNow } from "@/lib/clock";
import { dailyCsv, download, parseDailyCsv, sessionsCsv } from "@/lib/csv";
import { fmtDay, fmtDuration } from "@/lib/time";
import { useApp } from "./app-provider";
import { Button, Label, Modal } from "./ui";

export function ExportMenu() {
  const { snap, daily, me, today } = useApp();
  if (!snap) return null;
  const items: [string, () => void][] = [
    ["My sessions", () => download(`clocked-my-sessions-${today}.csv`, sessionsCsv(snap, clockNow(), me.user_id))],
    ["My daily totals", () => download(`clocked-my-daily-${today}.csv`, dailyCsv(snap, daily, me.user_id))],
    ["Workspace sessions", () => download(`clocked-sessions-${today}.csv`, sessionsCsv(snap, clockNow()))],
    ["Workspace daily totals", () => download(`clocked-daily-${today}.csv`, dailyCsv(snap, daily))],
  ];
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <Button>
          <Download /> Export
        </Button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={8} className="pop-in z-50 w-60 rounded-2xl bg-elevated p-1.5 shadow-pop">
          <div className="px-3 pb-1.5 pt-2">
            <Label>Download CSV</Label>
          </div>
          {items.map(([label, fn]) => (
            <Menu.Item key={label} onSelect={fn} className="flex h-10 cursor-default select-none items-center rounded-xl px-3 text-[15px] text-fg/85 outline-none transition-colors duration-75 data-[highlighted]:bg-surface-2 data-[highlighted]:text-fg">
              {label}
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function ImportButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Upload /> Import
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        wide
        title="Import daily totals"
        description="Bring in history from a spreadsheet or another stopwatch. One row per day."
      >
        {open && <ImportForm onDone={() => setOpen(false)} />}
      </Modal>
    </>
  );
}

function ImportForm({ onDone }: { onDone: () => void }) {
  const { today, daily, me, snap, run, workspace } = useApp();
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const result = useMemo(() => (text.trim() ? parseDailyCsv(text, today) : null), [text, today]);

  const mine = daily.get(me.user_id);
  const replaces = result?.rows.filter((r) => snap?.dailyTotals.some((t) => t.user_id === me.user_id && t.day === r.day)).length ?? 0;
  const alongside = result?.rows.filter((r) => (mine?.get(r.day)?.timed ?? 0) > 0).length ?? 0;
  const total = result?.rows.reduce((a, r) => a + r.seconds, 0) ?? 0;

  async function submit() {
    if (!result?.rows.length) return;
    setPending(true);
    const ok = await run(
      (b) => b.upsertDailyTotals(workspace.id, result.rows.map((r) => ({ ...r, note: "Imported" }))),
      `Imported ${result.rows.length} ${result.rows.length === 1 ? "day" : "days"}`,
    );
    setPending(false);
    if (ok) onDone();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl bg-surface-2 px-4 py-3.5 font-mono text-[13px] leading-relaxed text-fg/85">
        <span className="text-faint">date,hours</span>
        <br />
        2026-09-14,4.5
        <br />
        2026-09-15,3:20
        <br />
        9/16/2026,0
      </div>
      <p className="text-[14px] leading-relaxed text-muted">
        Needs a <span className="text-fg">date</span> column and one of <span className="text-fg">hours</span>, <span className="text-fg">minutes</span> or{" "}
        <span className="text-fg">duration</span>. Imported days count toward totals, streaks and goals. Because they carry no timestamps, they never appear in
        time-of-day or simultaneous-focus analysis.
      </p>
      <div className="flex items-center gap-2">
        <input
          ref={file}
          type="file"
          accept=".csv,text/csv,text/plain"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) setText(await f.text());
            e.target.value = "";
          }}
        />
        <Button onClick={() => file.current?.click()}>Choose CSV file</Button>
        <span className="text-[14px] text-muted">or paste below</span>
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={6}
        spellCheck={false}
        placeholder="date,hours"
        aria-label="CSV contents"
        className="w-full resize-y rounded-xl border border-border-strong bg-transparent p-3.5 font-mono text-[13px] text-fg placeholder:text-faint transition-[border-color,box-shadow] duration-150 hover:border-faint focus:border-fg focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--fg)_12%,transparent)] focus:outline-none"
      />
      {result && (
        <div className="rounded-2xl border border-border-strong px-4 py-3 text-[14px] leading-snug">
          {result.rows.length > 0 ? (
            <p className="text-muted">
              <span className="num font-semibold text-fg">{result.rows.length}</span> {result.rows.length === 1 ? "day" : "days"},{" "}
              <span className="num font-semibold text-fg">{fmtDuration(total)}</span> in total, from {fmtDay(result.rows[0].day, { month: "short", day: "numeric", year: "numeric" })} to{" "}
              {fmtDay(result.rows[result.rows.length - 1].day, { month: "short", day: "numeric", year: "numeric" })}.
              {replaces > 0 && ` Replaces ${replaces} existing untimed ${replaces === 1 ? "entry" : "entries"}.`}
              {alongside > 0 && ` ${alongside} ${alongside === 1 ? "day already has" : "days already have"} timed sessions; imported time is added on top.`}
            </p>
          ) : (
            <p className="text-muted">Nothing to import yet.</p>
          )}
          {result.errors.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-danger">
              {result.errors.slice(0, 5).map((e) => (
                <li key={e}>{e}</li>
              ))}
              {result.errors.length > 5 && <li>…and {result.errors.length - 5} more skipped rows.</li>}
            </ul>
          )}
        </div>
      )}
      <div className="mt-2 flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="primary" disabled={pending || !result?.rows.length} onClick={submit}>
          Import{result?.rows.length ? ` ${result.rows.length} ${result.rows.length === 1 ? "day" : "days"}` : ""}
        </Button>
      </div>
    </div>
  );
}
