"use client";

import { Command } from "cmdk";
import { WifiOff } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { now as clockNow } from "@/lib/clock";
import { dailyCsv, download, sessionsCsv } from "@/lib/csv";
import { setTheme, useTheme } from "@/lib/theme";
import { addDays, dayKey, fmtClock, fmtDuration, fmtTime, timeInputValue, zonedToUtc } from "@/lib/time";
import { openEntry, setPalette, useUi } from "@/lib/ui-store";
import { useApp } from "./app-provider";
import { EntryDialog } from "./entry-dialog";
import { useLive } from "./timer";
import { Button, cn, Input, Kbd } from "./ui";

/** App-wide behaviour mounted once behind the gate. */
export function Globals() {
  return (
    <>
      <TabTitle />
      <Hotkeys />
      <CommandPalette />
      <EntryDialog />
      <LongSessionReminder />
      <OfflineNotice />
      <Toasts />
    </>
  );
}

function TabTitle() {
  const { me } = useApp();
  const { session, elapsed } = useLive(me.user_id);
  const text = session ? `${fmtClock(elapsed)} · clocked.` : "clocked.";
  useEffect(() => {
    document.title = text;
  }, [text]);
  return null;
}

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

function Hotkeys() {
  const { toggle } = useApp();
  const router = useRouter();
  useEffect(() => {
    const routes = ["/", "/analytics", "/activity", "/settings"];
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette(true);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || typing(e.target)) return;
      if (document.querySelector('[role="dialog"]')) return;
      // Space on a focused button already "clicks" it; leave that alone. A focused
      // link (e.g. the nav item just clicked) does nothing with Space, so the timer gets it.
      const onButton = e.target instanceof HTMLElement && (e.target.tagName === "BUTTON" || e.target.getAttribute("role") === "button");
      if (e.code === "Space" && !onButton) {
        e.preventDefault();
        void toggle();
      } else if (e.key === "n") {
        e.preventDefault();
        openEntry({ kind: "session" });
      } else if (e.key === "f") router.push("/focus");
      else if (e.key === "b") router.push("/scoreboard");
      else if (e.key === "r") router.push("/recap");
      else if (/^[1-4]$/.test(e.key)) router.push(routes[Number(e.key) - 1]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, router]);
  return null;
}

function CommandPalette() {
  const { palette } = useUi();
  const app = useApp();
  const router = useRouter();
  const { pref } = useTheme();
  const running = !!app.active(app.me.user_id);
  const [page, setPage] = useState<"root" | "category">("root");
  const [search, setSearch] = useState("");

  const close = () => {
    setPalette(false);
    setPage("root");
    setSearch("");
  };
  const go = (path: string) => () => {
    close();
    router.push(path);
  };
  const act = (fn: () => void) => () => {
    close();
    fn();
  };
  const stamp = dayKey(clockNow(), app.tz);

  return (
    <Command.Dialog
      open={palette}
      onOpenChange={(o) => (o ? setPalette(true) : close())}
      label="Command palette"
      overlayClassName="overlay-in fixed inset-0 z-40 bg-[var(--overlay)]"
      contentClassName="palette-in fixed left-1/2 top-[14vh] z-50 w-[calc(100vw-1.5rem)] max-w-[600px] -translate-x-1/2 overflow-hidden rounded-3xl bg-elevated shadow-pop"
      onKeyDown={(e) => {
        if (page !== "root" && (e.key === "Escape" || (e.key === "Backspace" && !search))) {
          e.preventDefault();
          setPage("root");
        }
      }}
    >
      <Command.Input
        value={search}
        onValueChange={setSearch}
        placeholder={page === "category" ? "Start focus in…" : "Type a command…"}
        className="h-16 w-full border-b border-border bg-transparent px-6 text-[18px] font-medium tracking-[-0.015em] placeholder:font-normal placeholder:text-faint focus:outline-none focus-visible:outline-none"
      />
      <Command.List className="max-h-[min(440px,60vh)] scroll-py-2 overflow-y-auto p-2 [&_[cmdk-group-heading]]:px-4 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-faint">
        <Command.Empty className="px-4 py-10 text-center text-[14px] text-muted">No matching command.</Command.Empty>
        {page === "category" ? (
          <Command.Group heading="Category">
            {[null, ...app.categories].map((c) => (
              <Item
                key={c ?? "none"}
                onSelect={act(() => {
                  app.setCategory(c);
                  void app.start(c);
                })}
              >
                {c ?? "No category"}
              </Item>
            ))}
          </Command.Group>
        ) : (
          <>
            <Command.Group heading="Timer">
              <Item onSelect={act(() => void app.toggle())} hint="Space">
                {running ? "Pause focus session" : "Start focus session"}
              </Item>
              {!running && (
                <Item onSelect={() => { setPage("category"); setSearch(""); }}>Start with category…</Item>
              )}
              <Item onSelect={act(() => openEntry({ kind: "session" }))} hint="N">
                Add a session manually
              </Item>
              <Item onSelect={act(() => openEntry({ kind: "total" }))}>Enter a daily total</Item>
            </Command.Group>
            <Command.Group heading="Go to">
              <Item onSelect={go("/")} hint="1">Overview</Item>
              <Item onSelect={go("/analytics")} hint="2">Analytics</Item>
              <Item onSelect={go("/activity")} hint="3">Activity</Item>
              <Item onSelect={go("/settings")} hint="4">Settings</Item>
              <Item onSelect={go("/focus")} hint="F">Focus mode</Item>
              <Item onSelect={go("/scoreboard")} hint="B">Ambient scoreboard</Item>
              <Item onSelect={go("/recap")} hint="R">Weekly recap</Item>
            </Command.Group>
            <Command.Group heading="Data">
              <Item onSelect={act(() => app.snap && download(`clocked-sessions-${stamp}.csv`, sessionsCsv(app.snap, clockNow())))}>
                Export workspace sessions (CSV)
              </Item>
              <Item onSelect={act(() => app.snap && download(`clocked-daily-${stamp}.csv`, dailyCsv(app.snap, app.daily)))}>
                Export workspace daily totals (CSV)
              </Item>
            </Command.Group>
            <Command.Group heading="Preferences">
              <Item onSelect={act(() => setTheme(pref === "light" ? "dark" : "light"))}>
                Switch to {pref === "light" ? "dark" : "light"} theme
              </Item>
              <Item onSelect={act(() => void app.backend.signOut())}>Sign out</Item>
            </Command.Group>
          </>
        )}
      </Command.List>
    </Command.Dialog>
  );
}

function Item({ children, onSelect, hint }: { children: React.ReactNode; onSelect: () => void; hint?: string }) {
  return (
    <Command.Item
      onSelect={onSelect}
      className="flex h-11 cursor-default select-none items-center justify-between rounded-xl px-4 text-[15px] text-fg/85 transition-colors duration-75 data-[selected=true]:bg-surface-2 data-[selected=true]:text-fg"
    >
      <span>{children}</span>
      {hint && <Kbd>{hint}</Kbd>}
    </Command.Item>
  );
}

const ACK_KEY = "clocked.longsession";

/**
 * A running timer survives closing the browser, so a forgotten one could
 * quietly swallow a day. Past the configured length we ask — never guess.
 */
function LongSessionReminder() {
  const { me, tz, stop, toast } = useApp();
  const { session, elapsed, now } = useLive(me.user_id);
  const threshold = me.long_session_minutes * 60;
  const [ack, setAck] = useState<{ id: string; until: number } | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(ACK_KEY) ?? "null");
    } catch {
      return null;
    }
  });
  const [correcting, setCorrecting] = useState(false);
  const [time, setTime] = useState("");
  const pathname = usePathname();

  if (!session || session.id === "optimistic" || threshold <= 0) return null;
  const due = ack?.id === session.id ? ack.until : threshold;
  if (elapsed < due) return null;

  const started = Date.parse(session.started_at);
  const keep = () => {
    const next = { id: session.id, until: elapsed + threshold };
    localStorage.setItem(ACK_KEY, JSON.stringify(next));
    setAck(next);
    setCorrecting(false);
  };
  const stopAt = () => {
    const [h, m] = time.split(":").map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return;
    // The most recent moment the wall clock read that time.
    let at = zonedToUtc(dayKey(now, tz), h, m, tz);
    if (at > now) at = zonedToUtc(addDays(dayKey(now, tz), -1), h, m, tz);
    if (at <= started) return toast(`That's before this session started (${fmtTime(started, tz)}).`, "error");
    setCorrecting(false);
    void stop(new Date(at).toISOString());
  };

  return (
    <div
      role="alertdialog"
      aria-label="Long session check"
      className={cn(
        "toast-in fixed left-1/2 z-30 w-[calc(100vw-1.5rem)] max-w-md -translate-x-1/2 rounded-3xl bg-elevated p-5 shadow-pop",
        pathname === "/scoreboard" ? "bottom-6" : "bottom-20 md:bottom-6",
      )}
    >
      <h2 className="text-[17px] font-bold tracking-[-0.015em]">Still focusing?</h2>
      <p className="mt-1.5 text-[14px] leading-snug text-muted">
        This session has been running for <span className="num font-semibold text-fg">{fmtDuration(elapsed)}</span>, since{" "}
        {fmtTime(started, tz)}. If you stepped away, end it at the time you actually stopped.
      </p>
      {correcting ? (
        <form
          className="mt-4 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            stopAt();
          }}
        >
          <Input type="time" required autoFocus value={time} onChange={(e) => setTime(e.target.value)} className="h-10! w-32" aria-label="Time you stopped" />
          <Button type="submit" variant="primary">
            End session then
          </Button>
          <Button variant="ghost" onClick={() => setCorrecting(false)}>
            Back
          </Button>
        </form>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="primary" onClick={keep}>
            Still focusing
          </Button>
          <Button onClick={() => void stop()}>End now</Button>
          <Button
            variant="ghost"
            onClick={() => {
              setTime(timeInputValue(Math.min(now, started + threshold * 1000), tz));
              setCorrecting(true);
            }}
          >
            I stopped earlier…
          </Button>
        </div>
      )}
    </div>
  );
}

function OfflineNotice() {
  const { online, stale } = useApp();
  if (online && !stale) return null;
  return (
    <div role="status" className="toast-in fixed left-1/2 top-3 z-30 flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2.5 rounded-full bg-elevated px-4 py-2 text-[13px] font-medium text-fg shadow-pop">
      <WifiOff size={14} className="shrink-0 text-muted" />
      {online ? "Can't reach the server. Showing data saved on this device." : "Offline. A running timer keeps counting; start, pause and edits resume when you reconnect."}
    </div>
  );
}

export function Toasts() {
  const { toasts } = useApp();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[84px] z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={cn("toast-in pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-2xl bg-fg px-4 py-3 text-[14px] font-medium leading-snug text-bg shadow-pop")}
        >
          {t.kind === "error" && <span aria-hidden className="size-2 shrink-0 rounded-full bg-danger" />}
          {t.message}
        </div>
      ))}
    </div>
  );
}
