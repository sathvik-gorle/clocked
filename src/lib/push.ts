// Browser side of Web Push: support detection, subscribing and saving the
// subscription. The service worker (public/sw.js) shows the notifications;
// src/app/api/push/route.ts sends them.
import type { Backend, PushPrefs } from "./backend/types";
import { BackendError } from "./backend/types";

export type PushSupport = "unsupported" | "needs-install" | "denied" | "ready";
export type PushState = { support: PushSupport; enabled: boolean; prefs: PushPrefs | null };

export const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
export const DEFAULT_PUSH_PREFS: PushPrefs = { notifyOthers: true, notifySelf: true };

const SW_TIMEOUT_MS = 8000;

function isIOS(): boolean {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; touch points give it away.
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function pushSupport(): PushSupport {
  if (typeof window === "undefined") return "unsupported";
  // On iPhone and iPad, push exists only in the home-screen app (iOS 16.4+).
  if (isIOS() && !isStandalone()) return "needs-install";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  return "ready";
}

async function registration(timeoutMs = SW_TIMEOUT_MS): Promise<ServiceWorkerRegistration> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new BackendError("The app's background worker isn't running yet. Reload the page and try again.")),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([navigator.serviceWorker.ready, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function sameKey(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.byteLength) return false;
  const av = new Uint8Array(a);
  return av.every((x, i) => x === b[i]);
}

function keysOf(sub: PushSubscription) {
  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!json.endpoint || !p256dh || !auth) throw new BackendError("This browser returned an incomplete subscription.");
  return { endpoint: json.endpoint, p256dh, auth };
}

/** Current state for this device and the signed-in user. Never throws. */
export async function getPushState(backend: Backend): Promise<PushState> {
  const support = pushSupport();
  if (support !== "ready") return { support, enabled: false, prefs: null };
  try {
    const reg = await registration(3000);
    const sub = await reg.pushManager.getSubscription();
    if (!sub || Notification.permission !== "granted") return { support, enabled: false, prefs: null };
    const prefs = await backend.getPushSubscription(sub.endpoint);
    return { support, enabled: prefs !== null, prefs };
  } catch {
    return { support, enabled: false, prefs: null };
  }
}

/**
 * Call directly from a tap/click handler: Safari only shows the permission
 * prompt in response to a user gesture, so nothing is awaited before it.
 */
export async function enablePush(backend: Backend, prefs: PushPrefs): Promise<PushState> {
  if (!VAPID_PUBLIC_KEY) throw new BackendError("Notifications aren't set up on this deployment.");
  const support = pushSupport();
  if (support === "needs-install") throw new BackendError("Add clocked. to your home screen first.");
  if (support === "unsupported") throw new BackendError("This browser can't show notifications.");

  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") {
    return { support: permission === "denied" ? "denied" : "ready", enabled: false, prefs: null };
  }

  const reg = await registration();
  const appKey = keyBytes(VAPID_PUBLIC_KEY);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, appKey)) {
    // Subscribed under an older VAPID key: start over.
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
  await backend.savePushSubscription(keysOf(sub), prefs);
  return { support: "ready", enabled: true, prefs };
}

export async function updatePushPrefs(backend: Backend, prefs: PushPrefs): Promise<PushState> {
  const reg = await registration();
  const sub = await reg.pushManager.getSubscription();
  if (!sub) throw new BackendError("Notifications are off on this device. Turn them on again.");
  await backend.savePushSubscription(keysOf(sub), prefs);
  return { support: "ready", enabled: true, prefs };
}

export async function disablePush(backend: Backend): Promise<PushState> {
  const reg = await registration();
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await backend.deletePushSubscription(sub.endpoint);
    await sub.unsubscribe().catch(() => false);
  }
  return { support: pushSupport(), enabled: false, prefs: null };
}
