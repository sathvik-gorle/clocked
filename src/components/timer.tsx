"use client";

import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Pause, Play } from "lucide-react";
import { useState } from "react";
import { useNow } from "@/lib/clock";
import { accent, useTheme } from "@/lib/theme";
import { fmtClock } from "@/lib/time";
import type { Member, Session } from "@/lib/types";
import { liveDaySeconds, useApp } from "./app-provider";
import { cn, Input, Kbd, Label } from "./ui";

/** Live numbers for one person, recomputed from timestamps every second. */
export function useLive(userId: string | undefined): {
  session: Session | null;
  /** current uninterrupted session, seconds */
  elapsed: number;
  /** accumulated today, seconds */
  today: number;
  now: number;
} {
  const { snap, active } = useApp();
  const now = useNow();
  const session = userId ? active(userId) : null;
  return {
    session,
    elapsed: session ? Math.max(0, (now - Date.parse(session.started_at)) / 1000) : 0,
    today: snap && userId ? liveDaySeconds(snap, userId, now) : 0,
    now,
  };
}

export function useAccent(member: Member | null | undefined): string {
  const { resolved } = useTheme();
  return accent(member?.color ?? "#A1A1AA", resolved);
}

/** HH:MM:SS with dimmed leading zeros. `glow` adds the faint running halo in that colour. */
export function Clock({
  seconds,
  live,
  className,
  dimIdle,
  glow,
}: {
  seconds: number;
  live?: boolean;
  className?: string;
  dimIdle?: boolean;
  glow?: string;
}) {
  const text = fmtClock(seconds);
  const lead = /^[0:]*/.exec(text)![0].length;
  return (
    <span
      className={cn("num inline-flex font-semibold tracking-[-0.045em]", glow && live && "clock-live", className)}
      style={glow ? ({ "--live": glow } as React.CSSProperties) : undefined}
      role="timer"
      aria-label={`${Math.floor(seconds / 3600)} hours ${Math.floor((seconds % 3600) / 60)} minutes`}
    >
      {[...text].map((ch, i) => (
        <span
          key={i}
          className={cn(
            "transition-colors duration-300",
            i < lead || (dimIdle && !live) ? "text-faint" : undefined,
            ch === ":" && "mx-[0.02em] inline-block self-center text-[0.8em] font-normal leading-none opacity-45",
          )}
        >
          {ch}
        </span>
      ))}
    </span>
  );
}

export function StartButton({ size = "md", showHint = true }: { size?: "md" | "lg"; showHint?: boolean }) {
  const { me, active, toggle } = useApp();
  const running = !!active(me.user_id);
  const color = useAccent(me);
  const icon = size === "lg" ? 18 : 16;
  return (
    <button
      type="button"
      onClick={() => void toggle()}
      aria-pressed={running}
      className={cn(
        "group inline-flex select-none items-center gap-2.5 rounded-full font-semibold tracking-[-0.01em] transition-[background-color,border-color,filter,transform,box-shadow] duration-200 ease-out active:scale-[0.97] motion-reduce:active:scale-100",
        size === "lg" ? "h-14 pl-6 pr-7 text-[17px]" : "h-12 pl-5 pr-6 text-[15px]",
        running ? "border border-border-strong bg-transparent text-fg hover:bg-surface-2" : "text-black hover:brightness-[1.06]",
        showHint && "sm:pr-3",
      )}
      style={running ? undefined : { background: me.color }}
    >
      {running ? <Pause size={icon} style={{ color }} fill="currentColor" strokeWidth={0} /> : <Play size={icon} fill="currentColor" strokeWidth={0} />}
      <span>{running ? "Pause" : "Start focus"}</span>
      {showHint && (
        <span
          className={cn(
            "ml-1 hidden sm:inline-flex",
            running ? "" : "[&_kbd]:border-black/15 [&_kbd]:bg-black/[0.07] [&_kbd]:text-black/70",
          )}
        >
          <Kbd>Space</Kbd>
        </span>
      )}
    </button>
  );
}

/** Optional category for the next (or current) session. */
export function CategoryPicker() {
  const { categories, category, setCategory, me, active, run } = useApp();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const running = active(me.user_id);
  const current = running ? running.category : category;

  const choose = (c: string | null) => {
    setCategory(c);
    setOpen(false);
    setCustom("");
    if (running && running.id !== "optimistic" && running.category !== c)
      void run((b) => b.updateSession(running.id, { category: c }));
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="inline-flex h-12 items-center gap-2 rounded-full border border-border-strong px-5 text-[15px] font-medium text-fg transition-[background-color,transform] duration-150 ease-out hover:bg-surface-2 active:scale-[0.97] data-[state=open]:bg-surface-2">
        <span className={cn(!current && "text-muted")}>{current ?? "No category"}</span>
        <ChevronDown size={16} className="text-muted" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={8} className="pop-in z-50 w-64 rounded-2xl bg-elevated p-1.5 shadow-pop">
          <div className="px-3 pb-1.5 pt-2">
            <Label>Category</Label>
          </div>
          {[null, ...categories].map((c) => (
            <button
              key={c ?? "none"}
              onClick={() => choose(c)}
              className="flex h-10 w-full items-center justify-between rounded-xl px-3 text-left text-[15px] text-fg transition-colors duration-100 hover:bg-surface-2"
            >
              <span className={cn(!c && "text-muted")}>{c ?? "No category"}</span>
              {c === current && <Check size={16} />}
            </button>
          ))}
          <form
            className="mt-1.5 border-t border-border p-1.5 pt-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (custom.trim()) choose(custom.trim().slice(0, 40));
            }}
          >
            <Input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="New category…" className="h-10! text-[14px]!" maxLength={40} />
          </form>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
