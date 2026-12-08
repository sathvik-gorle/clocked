import { createLocalBackend } from "./local";
import { createSupabaseBackend } from "./supabase";
import type { Backend } from "./types";

let instance: Backend | null = null;

/** Supabase when configured; otherwise the local in-browser demo store. Browser only. */
export function getBackend(): Backend {
  if (!instance) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    instance = url && key ? createSupabaseBackend(url, key) : createLocalBackend();
  }
  return instance;
}

export const isLocalMode = !(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
