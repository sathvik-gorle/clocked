// One shared ticking clock for the whole app. Components subscribe with
// useSyncExternalStore; nothing is counted — every tick just re-reads the
// wall clock (corrected by the server offset), so throttled background tabs,
// sleep and refreshes can never make a timer drift.
import { useSyncExternalStore } from "react";

let offset = 0; // server time − device time
let current = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

export const now = () => Date.now() + offset;

function tick() {
  current = Math.floor(now() / 1000) * 1000;
  listeners.forEach((l) => l());
}
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    tick();
    schedule();
  }, 1000 - (now() % 1000) + 4);
}
function wake() {
  if (listeners.size === 0) return;
  tick();
  schedule();
}

export function setServerOffset(ms: number) {
  offset = ms;
  wake();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  if (listeners.size === 1) {
    tick();
    schedule();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0) {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    }
  };
}

const COARSE = 20000;

/** Current time in epoch ms, updating every second. 0 on the server. */
export function useNow(): number {
  return useSyncExternalStore(
    subscribe,
    () => current || (current = Math.floor(now() / 1000) * 1000),
    () => 0,
  );
}

/** Same clock, but only changes every 20 seconds — for heavier derived data. */
export function useCoarseNow(): number {
  return useSyncExternalStore(
    subscribe,
    () => Math.floor((current || (current = Math.floor(now() / 1000) * 1000)) / COARSE) * COARSE,
    () => 0,
  );
}
