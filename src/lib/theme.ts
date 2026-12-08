"use client";

import { useSyncExternalStore } from "react";

export type ThemePref = "dark" | "light" | "system";
const KEY = "clocked.theme";
const listeners = new Set<() => void>();

const pref = (): ThemePref => (localStorage.getItem(KEY) as ThemePref | null) ?? "dark";
const resolve = (p: ThemePref): "dark" | "light" =>
  p === "system" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : p;

function apply() {
  const r = resolve(pref());
  document.documentElement.dataset.theme = r;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", r === "light" ? "#ffffff" : "#000000");
  listeners.forEach((l) => l());
}

export function setTheme(p: ThemePref) {
  localStorage.setItem(KEY, p);
  apply();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const mq = matchMedia("(prefers-color-scheme: light)");
  mq.addEventListener("change", apply);
  return () => {
    listeners.delete(cb);
    mq.removeEventListener("change", apply);
  };
}

export function useTheme(): { pref: ThemePref; resolved: "dark" | "light" } {
  const p = useSyncExternalStore(subscribe, pref, () => "dark" as ThemePref);
  const resolved = useSyncExternalStore(
    subscribe,
    () => resolve(pref()),
    () => "dark" as const,
  );
  return { pref: p, resolved };
}

/**
 * Member accent colours are picked for dark backgrounds. On light surfaces,
 * pull them toward black so thin lines and text keep their contrast.
 */
export function accent(hex: string, theme: "dark" | "light"): string {
  if (theme === "dark") return hex;
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c * 0.62);
  const [r, g, b] = [mix(n >> 16), mix((n >> 8) & 255), mix(n & 255)];
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}
