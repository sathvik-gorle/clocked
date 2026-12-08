import { useSyncExternalStore } from "react";
import type { Session } from "./types";

export type Entry =
  | null
  | { kind: "session"; session?: Session; day?: string }
  | { kind: "total"; day?: string };

type State = { entry: Entry; palette: boolean };
let state: State = { entry: null, palette: false };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
const server: State = { entry: null, palette: false };

export const openEntry = (entry: Entry) => set({ entry });
export const setPalette = (palette: boolean) => set({ palette });
export const useUi = () => useSyncExternalStore(subscribe, () => state, () => server);
