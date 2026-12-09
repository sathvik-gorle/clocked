"use client";

import { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/app-provider";
import { Button } from "@/components/ui";
import type { ApiToken } from "@/lib/backend/types";

const Note = ({ children }: { children: React.ReactNode }) => (
  <p className="text-[14px] leading-relaxed text-muted">{children}</p>
);

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** A fresh device token and its SHA-256. Only the hash leaves this browser. */
async function newToken(): Promise<{ token: string; hash: string }> {
  const token = "clk_" + hex(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return { token, hash: hex(new Uint8Array(digest)) };
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** Settings → Akasa. Off until a token is created; revoking one cuts Akasa off at once. */
export function AkasaSettings() {
  const { backend, workspace } = useApp();
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setTokens(await backend.listApiTokens(workspace.id));
    } catch (e) {
      setTokens([]);
      setError(e instanceof Error ? e.message : "Could not load tokens.");
    }
  }, [backend, workspace.id]);

  useEffect(() => {
    if (!backend.pushAvailable) return;
    let live = true;
    void backend.listApiTokens(workspace.id).then(
      (t) => live && setTokens(t),
      () => live && setTokens([]),
    );
    return () => {
      live = false;
    };
  }, [backend, workspace.id]);

  if (!backend.pushAvailable) return <Note>Not available with sample data. Sign in to a real workspace to connect Akasa.</Note>;

  const act = async (fn: () => Promise<void>) => {
    setPending(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setPending(false);
    }
  };

  const create = () =>
    act(async () => {
      const { token, hash } = await newToken();
      await backend.createApiToken(workspace.id, "Akasa", hash);
      setFresh(token);
      setCopied(false);
    });

  const copy = async () => {
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(fresh);
      setCopied(true);
    } catch {
      setError("Could not copy. Select the token and copy it by hand.");
    }
  };

  return (
    <>
      <Note>
        {tokens && tokens.length > 0
          ? "Connected. Sessions logged in either app show up in both."
          : "Off. Create a token and paste it into Akasa to connect. Sessions logged in either app then show up in both."}
      </Note>

      {fresh && (
        <div className="rounded-2xl border border-border-strong p-4">
          <p className="text-[14px] font-medium">Your Akasa token</p>
          <p className="mt-1 text-[13px] leading-snug text-muted">Copy it now. It is shown once and can&apos;t be recovered.</p>
          <code className="mt-3 block select-all break-all rounded-lg border border-border px-3 py-2 font-mono text-[13px]">{fresh}</code>
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="primary" onClick={() => void copy()}>
              {copied ? "Copied" : "Copy token"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setFresh(null)}>
              Done
            </Button>
          </div>
        </div>
      )}

      {tokens && tokens.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-border-strong">
          <ul className="divide-y divide-border">
            {tokens.map((t) => (
              <li key={t.id} className="flex min-h-14 flex-wrap items-center justify-between gap-3 px-4 py-2 text-[15px]">
                <span>
                  <span className="font-medium">{t.name}</span>
                  <span className="ml-2 text-[13px] text-muted">
                    Created {day(t.createdAt)} · {t.lastUsedAt ? `last used ${day(t.lastUsedAt)}` : "never used"}
                  </span>
                </span>
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => void act(() => backend.revokeApiToken(t.id))}>
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <Button variant={tokens && tokens.length > 0 ? "ghost" : "primary"} disabled={pending || tokens === null} onClick={() => void create()}>
          {tokens && tokens.length > 0 ? "Create another token" : "Create Akasa token"}
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-[13px] leading-snug text-danger">
          {error}
        </p>
      )}
    </>
  );
}
