"use client";

import { type FormEvent, useState } from "react";
import { now as clockNow } from "@/lib/clock";
import { addDays, dayKey, fmtDay, fmtDuration, parseDuration, timeInputValue, zonedToUtc } from "@/lib/time";
import type { Session } from "@/lib/types";
import { type Entry, openEntry, useUi } from "@/lib/ui-store";
import { useApp } from "./app-provider";
import { Button, Field, Input, Modal, Segmented } from "./ui";

/** Add or correct a session, or record a day's total from an external stopwatch. */
export function EntryDialog() {
  const { entry } = useUi();
  return (
    <Modal
      open={!!entry}
      onOpenChange={(o) => !o && openEntry(null)}
      title={entry?.kind === "session" && entry.session ? "Edit session" : "Add time"}
      description={
        entry?.kind === "session" && entry.session
          ? undefined
          : "Log a session with start and end times, or enter a day's total from another stopwatch."
      }
    >
      {entry && <Body key={entry.kind + (entry.kind === "session" ? (entry.session?.id ?? "") : "")} entry={entry} />}
    </Modal>
  );
}

function Body({ entry }: { entry: NonNullable<Entry> }) {
  const editing = entry.kind === "session" ? entry.session : undefined;
  return (
    <div className="flex flex-col gap-6">
      {!editing && (
        <Segmented
          label="Entry type"
          className="w-full [&>button]:flex-1"
          options={[
            { id: "session", label: "Session" },
            { id: "total", label: "Daily total" },
          ]}
          value={entry.kind}
          onChange={(kind) => openEntry({ kind, day: entry.day })}
        />
      )}
      {entry.kind === "session" ? <SessionForm session={editing} day={entry.day} /> : <TotalForm day={entry.day} />}
    </div>
  );
}

function SessionForm({ session, day: initialDay }: { session?: Session; day?: string }) {
  const { tz, today, categories, run, workspace, toast, me, active } = useApp();
  const running = !!session && !session.ended_at;
  const [initial] = useState(() => {
    if (session) {
      const a = Date.parse(session.started_at);
      return {
        day: dayKey(a, tz),
        start: timeInputValue(a, tz),
        end: session.ended_at ? timeInputValue(Date.parse(session.ended_at), tz) : "",
      };
    }
    const day = initialDay ?? today;
    if (day !== today) return { day, start: "14:00", end: "15:00" };
    // Default to the hour before now — or before the running session, which it must not overlap.
    const current = active(me.user_id);
    const end = current ? Date.parse(current.started_at) - 60000 : clockNow();
    const start = Math.max(end - 3600000, zonedToUtc(day, 0, 0, tz));
    return { day, start: timeInputValue(start, tz), end: timeInputValue(end, tz) };
  });
  const [day, setDay] = useState(initial.day);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [category, setCategory] = useState(session?.category ?? "");
  const [note, setNote] = useState(session?.note ?? "");
  const [pending, setPending] = useState(false);

  const at = (d: string, hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return zonedToUtc(d, h, m, tz);
  };
  const startMs = day && start ? at(day, start) : NaN;
  let endMs = day && end ? at(day, end) : NaN;
  const overnight = !running && endMs <= startMs;
  if (overnight) endMs = at(addDays(day, 1), end);
  const seconds = (endMs - startMs) / 1000;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (Number.isNaN(startMs) || (!running && Number.isNaN(endMs))) return;
    if (!running && endMs > clockNow() + 60000) return toast("A session can't end in the future.", "error");
    if (running && startMs > clockNow()) return toast("A session can't start in the future.", "error");
    setPending(true);
    const base = { category: category.trim() || null, note: note.trim() || null };
    const ok = await run((b) => {
      if (!session)
        return b.createSession(workspace.id, {
          ...base,
          started_at: new Date(startMs).toISOString(),
          ended_at: new Date(endMs).toISOString(),
        });
      // Only touch timestamps the user actually changed, so seconds are preserved.
      const patch: Parameters<typeof b.updateSession>[1] = { ...base };
      if (day !== initial.day || start !== initial.start) patch.started_at = new Date(startMs).toISOString();
      if (!running && (day !== initial.day || end !== initial.end || overnight !== (dayKey(Date.parse(session.ended_at!), tz) !== initial.day)))
        patch.ended_at = new Date(endMs).toISOString();
      return b.updateSession(session.id, patch);
    }, session ? "Session updated" : "Session added");
    setPending(false);
    if (ok) openEntry(null);
  }

  async function remove() {
    if (!session) return;
    setPending(true);
    const ok = await run((b) => b.deleteSession(session.id), "Session deleted");
    setPending(false);
    if (ok) openEntry(null);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="Date">
        <Input type="date" required max={today} value={day} onChange={(e) => setDay(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Start">
          <Input type="time" required autoFocus value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label="End">
          {running ? <Input disabled value="Running" readOnly /> : <Input type="time" required value={end} onChange={(e) => setEnd(e.target.value)} />}
        </Field>
      </div>
      {!running && seconds > 0 && (
        <p className="num -mt-1 text-[14px] font-semibold text-fg">
          {fmtDuration(seconds)}
          {overnight && <span className="font-normal text-muted"> · ends {fmtDay(addDays(day, 1), { weekday: "short", month: "short", day: "numeric" })}</span>}
        </p>
      )}
      <Field label="Category (optional)">
        <Input list="clocked-categories" value={category} onChange={(e) => setCategory(e.target.value)} maxLength={40} placeholder="None" />
        <datalist id="clocked-categories">
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </Field>
      <Field label="Note (optional)">
        <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </Field>
      <div className="mt-3 flex items-center justify-between gap-2">
        {session ? (
          <Button variant="danger" onClick={remove} disabled={pending}>
            Delete
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => openEntry(null)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={pending}>
            {session ? "Save" : "Add session"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function TotalForm({ day: initialDay }: { day?: string }) {
  const { today, daily, me, snap, run, workspace, toast } = useApp();
  const [day, setDay] = useState(initialDay ?? today);
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);

  const cell = daily.get(me.user_id)?.get(day);
  const timed = Math.floor((cell?.timed ?? 0) / 60) * 60;
  const existing = snap?.dailyTotals.find((t) => t.user_id === me.user_id && t.day === day);
  const parsed = value.trim() ? parseDuration(value) : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (parsed === null) return toast('Enter a duration like "5:30", "5.5" or "5h 30m".', "error");
    if (parsed > 86400) return toast("A day holds at most 24 hours.", "error");
    const untimed = parsed - timed;
    if (untimed < 0)
      return toast(`You already have ${fmtDuration(timed)} of timed sessions that day. Edit those sessions to go lower.`, "error");
    setPending(true);
    const ok = await run(async (b) => {
      if (untimed === 0 && timed > 0) {
        if (existing) await b.deleteDailyTotal(existing.id);
      } else await b.upsertDailyTotals(workspace.id, [{ day, seconds: untimed, note: existing?.note ?? null }]);
    }, "Daily total saved");
    setPending(false);
    if (ok) openEntry(null);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="Date">
        <Input type="date" required max={today} value={day} onChange={(e) => setDay(e.target.value)} />
      </Field>
      <Field label="Total focus time that day" hint='For example 5:30, 5.5 or "5h 30m". Enter 0 to record a day with no work.'>
        <Input required autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={cell ? fmtDuration(cell.total) : "0:00"} className="num" />
      </Field>
      <div className="rounded-2xl bg-surface-2 px-4 py-3.5 text-[14px] leading-relaxed text-muted">
        <div className="num flex justify-between">
          <span>Timed sessions</span>
          <span className="font-semibold text-fg">{fmtDuration(timed)}</span>
        </div>
        <div className="num mt-0.5 flex justify-between">
          <span>Added without timestamps</span>
          <span className="font-semibold text-fg">{parsed !== null && parsed >= timed ? fmtDuration(parsed - timed) : fmtDuration(existing?.seconds ?? 0)}</span>
        </div>
        <p className="mt-2.5 text-[13px] leading-snug text-faint">
          Time without timestamps counts toward totals and goals, but not toward time-of-day or simultaneous-focus analysis.
        </p>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        {existing ? (
          <Button
            variant="danger"
            disabled={pending}
            onClick={async () => {
              if (await run((b) => b.deleteDailyTotal(existing.id), "Entry removed")) openEntry(null);
            }}
          >
            Remove entry
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => openEntry(null)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={pending}>
            Save total
          </Button>
        </div>
      </div>
    </form>
  );
}
