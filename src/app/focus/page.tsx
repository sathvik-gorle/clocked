"use client";

import { Maximize2, Minimize2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useApp } from "@/components/app-provider";
import { Wordmark } from "@/components/gate";
import { Clock, StartButton, useAccent, useLive } from "@/components/timer";
import { cn, Dot, Label, Tip } from "@/components/ui";
import { useFullscreen } from "@/lib/fullscreen";
import { fmtClock, fmtDuration } from "@/lib/time";

/** Nothing but the clock. */
export default function FocusMode() {
  const { me, mate } = useApp();
  const { session, elapsed, today } = useLive(me.user_id);
  const color = useAccent(me);
  const fs = useFullscreen();
  const router = useRouter();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.fullscreenElement && !document.querySelector('[role="dialog"]')) router.push("/");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  return (
    <main className="fade-in relative flex min-h-dvh flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <div className="absolute inset-x-0 top-0 h-px transition-opacity duration-700" style={{ background: color, opacity: session ? 1 : 0 }} />
      <header className="flex items-center justify-between px-5 py-4 sm:px-7 sm:py-5">
        <Wordmark className="text-[17px] text-muted" />
        <div className="flex items-center gap-1">
          <Tip content={fs.on ? "Exit full screen" : "Full screen"}>
            <button onClick={fs.toggle} aria-label="Toggle full screen" className="flex size-10 items-center justify-center rounded-full text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg">
              {fs.on ? <Minimize2 size={18} strokeWidth={1.75} /> : <Maximize2 size={18} strokeWidth={1.75} />}
            </button>
          </Tip>
          <Tip content="Back to overview · Esc">
            <Link href="/" aria-label="Leave focus mode" className="flex size-10 items-center justify-center rounded-full text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg">
              <X size={20} strokeWidth={1.75} />
            </Link>
          </Tip>
        </div>
      </header>

      <div className="flex flex-1 flex-col items-center justify-center px-4 pb-10">
        <span className={cn("mb-4 flex h-8 items-center gap-2 rounded-full px-3.5 text-[14px] font-medium", session ? "bg-surface-2 text-fg" : "text-muted")}>
          {session && <Dot color={color} live size={7} />}
          {session ? (session.category ?? "Current session") : "Ready when you are"}
        </span>
        <Clock seconds={elapsed} live={!!session} dimIdle glow={color} className="text-[clamp(64px,18vw,248px)] leading-[0.9] font-medium!" />
        <p className="mt-7 flex items-baseline gap-3">
          <Label>Today</Label>
          <span className="num text-[22px] font-semibold tracking-[-0.02em] text-fg/80">{fmtClock(today)}</span>
        </p>
        <div className="mt-11">
          <StartButton size="lg" />
        </div>
      </div>

      {mate && <MateLine />}
    </main>
  );
}

function MateLine() {
  const { mate } = useApp();
  const { session, elapsed, today } = useLive(mate?.user_id);
  const color = useAccent(mate);
  if (!mate) return null;
  return (
    <footer className="flex items-center justify-center gap-2.5 px-4 pb-8 text-[14px] text-muted">
      <Dot color={color} live={!!session} />
      {session ? (
        <span>
          {mate.display_name} is focusing · <span className="num font-semibold text-fg">{fmtClock(elapsed)}</span>
        </span>
      ) : (
        <span>
          {mate.display_name} is on a break{today > 0 ? ` · ${fmtDuration(today)} today` : ""}
        </span>
      )}
    </footer>
  );
}
