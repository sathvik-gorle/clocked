"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/components/app-provider";
import { Button, Segmented } from "@/components/ui";
import type { PushPrefs } from "@/lib/backend/types";
import {
  DEFAULT_PUSH_PREFS,
  disablePush,
  enablePush,
  getPushState,
  type PushState,
  updatePushPrefs,
  VAPID_PUBLIC_KEY,
} from "@/lib/push";

type OnOff = "on" | "off";
const ON_OFF: { id: OnOff; label: string }[] = [
  { id: "off", label: "Off" },
  { id: "on", label: "On" },
];

const Note = ({ children }: { children: React.ReactNode }) => (
  <p className="text-[14px] leading-relaxed text-muted">{children}</p>
);

/** Settings → Notifications. Lock-screen alerts when anyone clocks in or out. */
export function NotificationSettings() {
  const { backend } = useApp();
  const configured = backend.pushAvailable && VAPID_PUBLIC_KEY !== "";
  const [state, setState] = useState<PushState | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!configured) return;
    let live = true;
    void getPushState(backend).then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, [backend, configured]);

  if (!backend.pushAvailable) return <Note>Not available with sample data. Sign in to a real workspace to get notified.</Note>;
  if (!VAPID_PUBLIC_KEY) return <Note>Notifications aren&apos;t set up on this deployment yet.</Note>;
  if (!state) return <Note>Checking this device…</Note>;

  const act = async (fn: () => Promise<PushState>) => {
    setPending(true);
    setError(null);
    try {
      setState(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setPending(false);
    }
  };

  const errorLine = error && (
    <p role="alert" className="text-[13px] leading-snug text-danger">
      {error}
    </p>
  );

  if (state.support === "unsupported") return <Note>This browser can&apos;t show notifications.</Note>;
  if (state.support === "needs-install")
    return (
      <Note>
        On iPhone, notifications only work in the home-screen app. Add clocked. to your home screen first: Share, then Add to Home Screen. Then
        open it from there and come back to this page.
      </Note>
    );
  if (state.support === "denied")
    return (
      <Note>
        Notifications are blocked for clocked. on this device. Allow them in your system settings (on iPhone: Settings, then Notifications, then
        clocked.), then reopen the app.
      </Note>
    );

  if (!state.enabled) {
    return (
      <>
        <Note>Off on this device. Each phone or computer is turned on separately.</Note>
        <div>
          <Button variant="primary" disabled={pending} onClick={() => void act(() => enablePush(backend, DEFAULT_PUSH_PREFS))}>
            {pending ? "Turning on…" : "Turn on notifications"}
          </Button>
        </div>
        {errorLine}
      </>
    );
  }

  const prefs = state.prefs ?? DEFAULT_PUSH_PREFS;
  const setPref = (patch: Partial<PushPrefs>) => void act(() => updatePushPrefs(backend, { ...prefs, ...patch }));
  const rows: { label: string; key: keyof PushPrefs }[] = [
    { label: "When my roommate starts or stops", key: "notifyOthers" },
    { label: "When I start or stop", key: "notifySelf" },
  ];

  return (
    <>
      <div className="overflow-hidden rounded-2xl border border-border-strong">
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.key} className="flex min-h-14 flex-wrap items-center justify-between gap-3 px-4 py-2 text-[15px]">
              <span className="font-medium">{r.label}</span>
              <Segmented<OnOff>
                label={r.label}
                options={ON_OFF}
                value={prefs[r.key] ? "on" : "off"}
                onChange={(v) => !pending && (v === "on") !== prefs[r.key] && setPref({ [r.key]: v === "on" })}
              />
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
          <span className="text-[14px] text-muted">On for this device</span>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => void act(() => disablePush(backend))}>
            Turn off
          </Button>
        </div>
      </div>
      {errorLine}
    </>
  );
}
