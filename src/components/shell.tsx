"use client";

import { Activity, BarChart3, LayoutGrid, Maximize2, MonitorPlay, Search, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { fmtClock } from "@/lib/time";
import type { Member } from "@/lib/types";
import { setPalette } from "@/lib/ui-store";
import { useApp } from "./app-provider";
import { Wordmark } from "./gate";
import { useAccent, useLive } from "./timer";
import { cn, Dot, Kbd, pressable, Tip } from "./ui";

const NAV = [
  { href: "/", label: "Overview", icon: LayoutGrid },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
];

const iconBtn = cn("flex size-10 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-fg", pressable);

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { members, backend } = useApp();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-20 pt-[env(safe-area-inset-top)] border-b border-border bg-bg/85 backdrop-blur-xl backdrop-saturate-150">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-4 px-4 sm:px-6 lg:gap-8">
          <Link href="/" className="flex items-center gap-2.5 rounded-lg" aria-label="clocked. home">
            <Wordmark className="text-[19px]" />
            {backend.mode === "local" && (
              <span className="rounded-full border border-border-strong px-2 py-px text-[11px] font-medium leading-4 text-muted">Demo</span>
            )}
          </Link>
          <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
            {NAV.map((n) => {
              const current = pathname === n.href;
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "flex h-10 items-center rounded-full px-4 text-[15px] transition-colors duration-150",
                    current ? "font-semibold text-fg" : "font-medium text-muted hover:bg-surface-2 hover:text-fg",
                  )}
                >
                  {n.label}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <div className="mr-2 hidden items-center gap-1.5 sm:flex">
              {members.slice(0, 2).map((m) => (
                <StatusChip key={m.user_id} member={m} />
              ))}
            </div>
            <Tip content="Focus mode · F">
              <Link href="/focus" aria-label="Focus mode" className={iconBtn}>
                <Maximize2 size={18} strokeWidth={1.75} />
              </Link>
            </Tip>
            <Tip content="Scoreboard · B">
              <Link href="/scoreboard" aria-label="Ambient scoreboard" className={iconBtn}>
                <MonitorPlay size={18} strokeWidth={1.75} />
              </Link>
            </Tip>
            <button
              onClick={() => setPalette(true)}
              className={cn(
                "ml-1 flex h-10 items-center gap-2.5 rounded-full bg-surface-2 pl-3.5 pr-2 text-[14px] text-muted hover:bg-surface-3 hover:text-fg max-lg:w-10 max-lg:justify-center max-lg:p-0",
                pressable,
              )}
              aria-label="Open command palette"
            >
              <Search size={16} strokeWidth={2} />
              <span className="hidden pr-4 lg:inline">Search</span>
              <span className="hidden lg:inline-flex">
                <Kbd>⌘K</Kbd>
              </span>
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 pb-28 pt-6 sm:px-6 sm:pt-8 md:pb-16">{children}</main>
      <nav
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-border bg-bg/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl backdrop-saturate-150 md:hidden"
        aria-label="Main"
      >
        {NAV.map((n) => {
          const current = pathname === n.href;
          return (
            <Link
              key={n.href}
              href={n.href}
              aria-current={current ? "page" : undefined}
              className={cn(
                "flex h-[58px] flex-col items-center justify-center gap-1 text-[11px] transition-colors duration-150",
                current ? "font-semibold text-fg" : "font-medium text-faint",
              )}
            >
              <n.icon size={22} strokeWidth={current ? 2.25 : 1.75} />
              {n.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

function StatusChip({ member }: { member: Member }) {
  const { session, elapsed } = useLive(member.user_id);
  const color = useAccent(member);
  return (
    <span
      className={cn(
        "flex h-8 items-center gap-2 rounded-full px-3 text-[13px] font-medium transition-colors duration-200",
        session ? "bg-surface-2 text-fg" : "text-muted",
      )}
      title={`${member.display_name}: ${session ? "focusing" : "on a break"}`}
    >
      <Dot color={color} live={!!session} size={7} />
      <span className="max-w-[80px] truncate">{member.display_name}</span>
      {session && <span className="num font-semibold">{fmtClock(elapsed)}</span>}
    </span>
  );
}

export function PageHeader({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[28px] font-bold leading-[1.1] tracking-[-0.03em] sm:text-[32px]">{title}</h1>
        {sub && <p className="mt-1.5 text-[15px] text-muted">{sub}</p>}
      </div>
      {children}
    </div>
  );
}
