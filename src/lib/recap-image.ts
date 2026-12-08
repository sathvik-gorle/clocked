import type { Recap } from "./analytics";
import { fmtDay, fmtDuration, WEEKDAYS } from "./time";

export type RecapPerson = { id: string; name: string; color: string };

export const RECAP_W = 1200;
export const RECAP_H = 630;

const C = { bg: "#09090B", surface: "#111113", border: "#27272A", fg: "#FAFAFA", muted: "#A1A1AA", faint: "#63636B" };

export const pctText = (c: number | null) => (c === null ? null : `${c >= 0 ? "+" : "−"}${Math.abs(c * 100).toFixed(0)}%`);

export function recapRange(r: Recap): string {
  const sameYear = r.weekStart.slice(0, 4) === r.weekEnd.slice(0, 4);
  return `${fmtDay(r.weekStart, { month: "short", day: "numeric", year: sameYear ? undefined : "numeric" })} – ${fmtDay(r.weekEnd, { month: "short", day: "numeric", year: "numeric" })}`;
}

/**
 * Draw the weekly recap card. Always dark, whatever the app theme: it is an
 * artefact to share, in the style of a developer stats card.
 */
export function drawRecap(canvas: HTMLCanvasElement, recap: Recap, people: RecapPerson[], scale = 2) {
  canvas.width = RECAP_W * scale;
  canvas.height = RECAP_H * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  const root = getComputedStyle(document.documentElement);
  const sans = `${root.getPropertyValue("--font-geist-sans").trim() || "system-ui"}, system-ui, sans-serif`;
  const mono = `${root.getPropertyValue("--font-geist-mono").trim() || "ui-monospace"}, ui-monospace, monospace`;
  const text = (s: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = "left", spacing = "0px") => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.letterSpacing = spacing;
    ctx.fillText(s, x, y);
    return ctx.measureText(s).width;
  };
  const line = (x1: number, y1: number, x2: number, y2: number) => {
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x1, y1 + 0.5);
    ctx.lineTo(x2, y2 + 0.5);
    ctx.stroke();
  };
  const caps = (s: string, x: number, y: number, align: CanvasTextAlign = "left") => text(s.toUpperCase(), x, y, `500 12px ${mono}`, C.faint, align, "1.2px");

  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, RECAP_W, RECAP_H);
  ctx.strokeStyle = C.border;
  ctx.strokeRect(0.5, 0.5, RECAP_W - 1, RECAP_H - 1);

  const P = 56;
  // Header
  const w = text("clocked", P, 78, `600 28px ${mono}`, C.fg, "left", "-1.2px");
  text(".", P + w, 78, `600 28px ${mono}`, "#A3E635");
  caps("Weekly recap", RECAP_W - P, 62, "right");
  text(recapRange(recap), RECAP_W - P, 84, `500 15px ${mono}`, C.muted, "right");
  line(P, 112, RECAP_W - P, 112);

  // People
  const shown = recap.users.slice(0, 2);
  const colW = (RECAP_W - P * 2 - (shown.length > 1 ? 56 : 0)) / shown.length;
  const max = Math.max(3600, ...shown.flatMap((u) => u.days));
  shown.forEach((u, i) => {
    const person = people.find((p) => p.id === u.user);
    const color = person?.color ?? C.muted;
    const x = P + i * (colW + 56);
    if (i > 0) line(x - 28, 140, x - 28, 478);

    ctx.fillStyle = color;
    ctx.fillRect(x, 147, 11, 11);
    text(person?.name ?? "—", x + 21, 158, `500 19px ${sans}`, C.fg);

    text(fmtDuration(u.total), x, 236, `600 68px ${mono}`, C.fg, "left", "-3px");
    const delta = pctText(u.change);
    text(
      delta ? `${delta} vs previous week` : u.previous === 0 && u.total > 0 ? "No previous week to compare" : "—",
      x,
      266,
      `400 15px ${sans}`,
      C.muted,
    );

    // Mon–Sun bars
    const top = 300;
    const h = 96;
    const bw = Math.min(40, (colW * 0.62 - 6 * 10) / 7);
    u.days.forEach((d, k) => {
      const bx = x + k * (bw + 10);
      const bh = d > 0 ? Math.max(3, (d / max) * h) : 0;
      ctx.fillStyle = C.surface;
      ctx.fillRect(bx, top, bw, h);
      if (bh) {
        ctx.fillStyle = color;
        ctx.fillRect(bx, top + h - bh, bw, bh);
      }
      text(WEEKDAYS[k][0], bx + bw / 2, top + h + 20, `500 11px ${mono}`, C.faint, "center");
    });

    // Side stats
    const sx = x + colW * 0.66;
    const stat = (label: string, value: string, y: number) => {
      caps(label, sx, y);
      text(value, sx, y + 24, `500 17px ${mono}`, C.fg);
    };
    stat("Best day", u.bestDay ? `${fmtDay(u.bestDay.day, { weekday: "short" })} · ${fmtDuration(u.bestDay.seconds)}` : "—", 312);
    stat("Longest session", u.longestSession ? fmtDuration(u.longestSession) : "—", 368);
    stat("Weekly goal", u.goalSeconds > 0 ? `${Math.round((u.total / u.goalSeconds) * 100)}% of ${fmtDuration(u.goalSeconds)}` : "not set", 424);
  });

  // Footer
  line(P, 506, RECAP_W - P, 506);
  const foot: [string, string][] = [["Combined", fmtDuration(recap.combined)]];
  if (shown.length > 1) foot.push(["Focusing together", fmtDuration(recap.simultaneous)]);
  foot.push(["Shared goal", recap.sharedGoalSeconds > 0 ? `${Math.round((recap.combined / recap.sharedGoalSeconds) * 100)}% of ${fmtDuration(recap.sharedGoalSeconds)}` : "not set"]);
  const fw = (RECAP_W - P * 2) / foot.length;
  foot.forEach(([label, value], i) => {
    caps(label, P + i * fw, 546);
    text(value, P + i * fw, 580, `500 24px ${mono}`, C.fg, "left", "-0.5px");
  });
  ctx.letterSpacing = "0px";
}
