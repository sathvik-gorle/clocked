"use client";

import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import clsx from "clsx";
import { X } from "lucide-react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

export const cn = clsx;

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
};

/** Shared press feel: quick ease-out, a hair of scale on press. */
export const pressable =
  "transition-[background-color,border-color,color,opacity,transform,box-shadow] duration-150 ease-out active:scale-[0.98] motion-reduce:active:scale-100";

export function Button({ variant = "secondary", size = "md", className, type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold tracking-[-0.01em] disabled:pointer-events-none disabled:opacity-40",
        pressable,
        size === "sm" && "h-8 px-3.5 text-[13px] [&_svg]:size-3.5",
        size === "md" && "h-10 px-[18px] text-[14px] [&_svg]:size-4",
        size === "lg" && "h-12 px-6 text-[15px] [&_svg]:size-[18px]",
        variant === "primary" && "bg-fg text-bg hover:opacity-[0.88]",
        variant === "secondary" && "border border-border-strong bg-transparent text-fg hover:bg-surface-2",
        variant === "ghost" && "text-muted hover:bg-surface-2 hover:text-fg",
        variant === "danger" && "border border-border-strong bg-transparent text-danger hover:border-danger/50 hover:bg-danger/10",
        className,
      )}
      {...props}
    />
  );
}

const field =
  "h-11 w-full rounded-xl border border-border-strong bg-transparent px-3.5 text-[15px] text-fg placeholder:text-faint transition-[border-color,box-shadow] duration-150 ease-out hover:border-faint focus:border-fg focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--fg)_12%,transparent)] focus:outline-none disabled:opacity-50 disabled:hover:border-border-strong";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(field, className)} {...props} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="relative block w-full">
      <select className={cn(field, "appearance-none pr-9", className)} {...props}>
        {children}
      </select>
      <svg aria-hidden viewBox="0 0 12 12" className="pointer-events-none absolute right-3.5 top-1/2 size-3 -translate-y-1/2 text-faint">
        <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** Quiet caption for fields, stats and table headings. */
export function Label({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("text-[13px] font-medium tracking-[-0.003em] text-muted", className)}>{children}</span>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-2">
      <Label className="text-fg/90">{label}</Label>
      {children}
      {hint && <span className="text-[13px] leading-snug text-faint">{hint}</span>}
    </label>
  );
}

/** A titled block. Quiet surface, hairline edge, no inner chrome. */
export function Panel({
  title,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("flex flex-col rounded-[20px] border border-border bg-surface", className)}>
      {(title || action) && (
        <header className="flex min-h-14 items-center justify-between gap-3 px-5 pt-4 sm:px-6">
          <h2 className="text-[15px] font-semibold tracking-[-0.012em] text-fg">{title}</h2>
          {action}
        </header>
      )}
      <div className={cn("flex-1 px-5 pb-5 pt-3 sm:px-6 sm:pb-6", bodyClassName)}>{children}</div>
    </section>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
  label,
}: {
  options: { id: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
  label?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("inline-flex h-10 shrink-0 items-center gap-0.5 rounded-full bg-surface-2 p-1", className)}
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          onClick={() => onChange(o.id)}
          className={cn(
            "h-full whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium tracking-[-0.005em] transition-[background-color,color,box-shadow] duration-200 ease-out",
            o.id === value
              ? "bg-bg font-semibold text-fg shadow-[0_0_0_1px_var(--border-strong),0_1px_2px_rgb(0_0_0/0.2)]"
              : "text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  wide,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay-in fixed inset-0 z-40 bg-[var(--overlay)]" />
        <Dialog.Content
          className={cn(
            "dialog-in fixed left-1/2 top-1/2 z-50 max-h-[88vh] w-[calc(100vw-1.5rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl bg-elevated shadow-pop focus:outline-none",
            wide ? "max-w-xl" : "max-w-[440px]",
          )}
        >
          <div className="flex items-start justify-between gap-4 px-6 pb-1 pt-6">
            <div>
              <Dialog.Title className="text-[20px] font-bold leading-tight tracking-[-0.02em]">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-1.5 text-[14px] leading-snug text-muted">{description}</Dialog.Description>
              ) : (
                <Dialog.Description className="sr-only">{title}</Dialog.Description>
              )}
            </div>
            <Dialog.Close
              className={cn("-mr-2 -mt-1.5 flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-fg", pressable)}
              aria-label="Close"
            >
              <X size={18} />
            </Dialog.Close>
          </div>
          <div className="px-6 pb-6 pt-5">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Tip({ content, children }: { content: ReactNode; children: ReactNode }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content sideOffset={8} className="pop-in z-50 rounded-lg bg-fg px-2.5 py-1.5 text-[12px] font-medium text-bg">
          {content}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-border-strong px-1.5 font-mono text-[11px] font-medium leading-none text-muted">
      {children}
    </kbd>
  );
}

/** Status dot. Pulses while a session is running. */
export function Dot({ color, live, size = 8 }: { color: string; live?: boolean; size?: number }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block shrink-0 rounded-full", live && "pulse-dot")}
      style={{
        width: size,
        height: size,
        background: live ? color : "transparent",
        boxShadow: live ? `0 0 0 3px color-mix(in oklab, ${color} 20%, transparent)` : `inset 0 0 0 1.5px var(--faint)`,
      }}
    />
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-12 text-center">
      <p className="text-[15px] font-semibold">{title}</p>
      {children && <div className="max-w-sm text-[14px] leading-snug text-muted">{children}</div>}
    </div>
  );
}

/** Thin progress rail. */
export function Progress({ value, color, className }: { value: number; color: string; className?: string }) {
  return (
    <div className={cn("h-1 w-full overflow-hidden rounded-full bg-surface-3", className)}>
      <div
        className="h-full rounded-full transition-[width] duration-700 ease-out"
        style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color }}
      />
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <Label>{label}</Label>
      <div className="num mt-1 text-[26px] font-semibold leading-none tracking-[-0.03em]">{value}</div>
      {sub && <div className="mt-1 text-[13px] text-faint">{sub}</div>}
    </div>
  );
}
