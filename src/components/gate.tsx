"use client";

import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import type { LocalBackend } from "@/lib/backend/local";
import { useCore } from "./app-provider";
import { Globals } from "./globals";
import { Button, cn, Field, Input, Label, Segmented, Select } from "./ui";

const INVITE_KEY = "clocked.invite";

export function timeZones(): string[] {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "UTC"];
  }
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("select-none font-mono font-bold tracking-[-0.06em]", className)}>
      clocked<span className="text-brand">.</span>
    </span>
  );
}

/** Everything behind this renders only once a signed-in user has a workspace. */
export function Gate({ children }: { children: ReactNode }) {
  const { status } = useCore();

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("invite");
    if (code) {
      sessionStorage.setItem(INVITE_KEY, code);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  if (status === "loading")
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Wordmark className="pulse-dot text-xl text-faint" />
      </div>
    );
  if (status === "signedOut")
    return (
      <Centered>
        <AuthScreen />
      </Centered>
    );
  if (status === "noWorkspace")
    return (
      <Centered>
        <Onboarding />
      </Centered>
    );
  return (
    <>
      {children}
      <Globals />
    </>
  );
}

function Centered({ children }: { children: ReactNode }) {
  const { toasts } = useCore();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 pb-[calc(3.5rem+env(safe-area-inset-bottom))] pt-[calc(3.5rem+env(safe-area-inset-top))]">
      <div className="fade-in w-full max-w-[380px]">
        <Wordmark className="text-[30px] leading-none" />
        {children}
      </div>
      <div className="fixed bottom-6 left-1/2 flex w-[calc(100vw-2rem)] max-w-sm -translate-x-1/2 flex-col items-center gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={cn(
              "toast-in flex items-center gap-2.5 rounded-2xl bg-fg px-4 py-3 text-[14px] font-medium text-bg shadow-pop",
            )}
          >
            {t.kind === "error" && <span aria-hidden className="size-2 shrink-0 rounded-full bg-danger" />}
            {t.message}
          </div>
        ))}
      </div>
    </main>
  );
}

function AuthScreen() {
  const { backend, toast } = useCore();
  // Only ever mounted in the browser, after the gate has resolved.
  const [invited] = useState(() => !!sessionStorage.getItem(INVITE_KEY));
  const [mode, setMode] = useState<"in" | "up">(invited ? "up" : "in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const local = backend.mode === "local";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setNotice(null);
    try {
      if (mode === "in") await backend.signIn(email, password);
      else {
        const { needsConfirmation } = await backend.signUp(email, password);
        if (needsConfirmation) setNotice("Check your inbox to confirm your email, then sign in.");
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not sign in.", "error");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <p className="mt-4 text-[17px] leading-snug text-muted">
        {invited ? "You've been invited to a workspace. Create an account to join." : "A shared stopwatch for focused work."}
      </p>
      <form onSubmit={submit} className="mt-9 flex flex-col gap-5">
        <Segmented
          label="Sign in or create account"
          className="w-full [&>button]:flex-1"
          options={[
            { id: "in", label: "Sign in" },
            { id: "up", label: "Create account" },
          ]}
          value={mode}
          onChange={setMode}
        />
        <Field label="Email">
          <Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@school.edu" />
        </Field>
        <Field label="Password">
          <Input
            type="password"
            required
            minLength={local ? 1 : 8}
            autoComplete={mode === "in" ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Button type="submit" variant="primary" size="lg" disabled={pending} className="mt-1 w-full">
          {mode === "in" ? "Sign in" : "Create account"}
        </Button>
        {notice && <p className="text-[14px] text-muted">{notice}</p>}
      </form>
      {local && (
        <div className="mt-9 border-t border-border pt-7">
          <div className="flex items-center gap-2">
            <span aria-hidden className="size-1.5 rounded-full bg-brand" />
            <Label className="text-fg">Local demo</Label>
          </div>
          <p className="mt-2 text-[14px] leading-relaxed text-muted">
            No Supabase project is configured, so accounts and data live only in this browser.
          </p>
          <Button size="lg" className="mt-5 w-full" onClick={() => void (backend as LocalBackend).seedSample()}>
            Explore with sample data
          </Button>
        </div>
      )}
    </>
  );
}

function Onboarding() {
  const { backend, user, toast, reload } = useCore();
  const [invite] = useState(() => sessionStorage.getItem(INVITE_KEY) ?? "");
  const [mode, setMode] = useState<"create" | "join">(invite ? "join" : "create");
  const [name, setName] = useState("");
  const [workspace, setWorkspace] = useState("");
  const [timezone, setTimezone] = useState("America/New_York");
  const [code, setCode] = useState(invite);
  const [zones] = useState(timeZones);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      if (mode === "create") await backend.createWorkspace(workspace, name, timezone);
      else await backend.joinWorkspace(code, name);
      sessionStorage.removeItem(INVITE_KEY);
      await reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not set up the workspace.", "error");
      setPending(false);
    }
  }

  return (
    <>
      <p className="mt-4 text-[17px] leading-snug text-muted">
        {mode === "create" ? "Set up a private workspace, then invite your roommate." : "Join your roommate's workspace."}
      </p>
      <form onSubmit={submit} className="mt-9 flex flex-col gap-5">
        <Segmented
          label="Create or join"
          className="w-full [&>button]:flex-1"
          options={[
            { id: "create", label: "New workspace" },
            { id: "join", label: "Have an invite" },
          ]}
          value={mode}
          onChange={setMode}
        />
        <Field label="Your name">
          <Input required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Sam" autoFocus />
        </Field>
        {mode === "create" ? (
          <>
            <Field label="Workspace name">
              <Input required maxLength={60} value={workspace} onChange={(e) => setWorkspace(e.target.value)} placeholder="Dorm 4B" />
            </Field>
            <Field label="Shared timezone" hint="Days and weeks are counted in this timezone for everyone.">
              <Select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z.replace(/_/g, " ")}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        ) : (
          <Field label="Invite code">
            <Input
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="XXXX-XXXX-XXXX"
              className="font-mono uppercase tracking-wider"
            />
          </Field>
        )}
        <Button type="submit" variant="primary" size="lg" disabled={pending} className="mt-1 w-full">
          {mode === "create" ? "Create workspace" : "Join workspace"}
        </Button>
      </form>
      <button onClick={() => void backend.signOut()} className="mt-7 rounded-full text-[14px] text-muted transition-colors hover:text-fg">
        Signed in as {user?.email} · Sign out
      </button>
    </>
  );
}
