"use client";

import { Loader2, X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { cn } from "@/lib/format";
import { STATUS_LABEL } from "@/lib/labels";
import type { DeviceStatus } from "@/lib/types";

type BtnVariant = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  variant = "secondary", size = "md", loading, className, children, ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "md"; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
        size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm",
        variant === "primary" && "bg-accent text-white hover:bg-accent/90",
        variant === "secondary" && "border border-line bg-panel hover:bg-sunken",
        variant === "ghost" && "text-muted hover:text-ink hover:bg-sunken",
        variant === "danger" && "bg-bad text-white hover:bg-bad/90",
        className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Panel({ title, actions, children, className, bodyClass }: {
  title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; bodyClass?: string;
}) {
  return (
    <section className={cn("rounded-panel border border-line bg-panel", className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-[15px] font-bold">{title}</h2>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn("p-4", bodyClass)}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-[70ch] text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const STATUS_TEXT: Record<DeviceStatus, string> = { online: "text-ok", offline: "text-bad", warning: "text-warn", unknown: "text-muted" };

export function StatusDot({ status, className }: { status: DeviceStatus; className?: string }) {
  return <span className={cn("led size-2.5 shrink-0", `led-${status}`, className)} aria-hidden />;
}

export function StatusPill({ status }: { status: DeviceStatus }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold", STATUS_TEXT[status])}>
      <StatusDot status={status} />
      {STATUS_LABEL[status]}
    </span>
  );
}

export function Badge({ tone = "neutral", children, className }: { tone?: "neutral" | "ok" | "bad" | "warn" | "accent"; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn(
      "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold",
      tone === "neutral" && "bg-sunken text-muted",
      tone === "ok" && "bg-ok/15 text-ok",
      tone === "bad" && "bg-bad/15 text-bad",
      tone === "warn" && "bg-warn/15 text-warn",
      tone === "accent" && "bg-accent/15 text-accent",
      className,
    )}>{children}</span>
  );
}

export function Field({ label, hint, children, error }: { label: string; hint?: React.ReactNode; children: React.ReactElement; error?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-semibold">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-muted">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-bad">{error}</span>}
    </label>
  );
}

const inputCls = "h-10 rounded-md border border-line bg-sunken/60 px-3 text-sm outline-none placeholder:text-muted/70 focus:border-accent focus:ring-2 focus:ring-accent/25";

/** Full width unless the caller sets an explicit width class. */
const widthOf = (cls?: string) => (cls && /(^|\s)w-/.test(cls) ? "" : "w-full");

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(inputCls, widthOf(props.className), props.className)} />;
}

export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...rest} className={cn(inputCls, "pe-8", widthOf(className), className)}>{children}</select>;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(inputCls, "h-auto min-h-20 w-full py-2", props.className)} />;
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange(v: boolean): void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50", checked ? "bg-accent" : "bg-line")}
    >
      <span className={cn("absolute size-5 rounded-full bg-white shadow transition-[inset-inline-start]", checked ? "start-[22px]" : "start-0.5")} />
    </button>
  );
}

export function Modal({ open, onClose, title, children, footer, width = "max-w-lg" }: {
  open: boolean; onClose(): void; title: string; children: React.ReactNode; footer?: React.ReactNode; width?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    ref.current?.querySelector<HTMLElement>("input,select,textarea,button:not([data-close])")?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-[8vh] backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal aria-labelledby={id} className={cn("w-full rounded-panel border border-line bg-panel shadow-2xl", width)}>
        <header className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 id={id} className="text-base font-bold">{title}</h2>
          <button data-close onClick={onClose} className="rounded p-1 text-muted hover:bg-sunken hover:text-ink" aria-label="إغلاق"><X className="size-5" /></button>
        </header>
        <div className="px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

export function Empty({ icon: Icon, title, children, action }: { icon: React.ComponentType<{ className?: string }>; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <Icon className="mb-3 size-9 text-muted/60" />
      <p className="font-bold">{title}</p>
      {children && <p className="mt-1 max-w-md text-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("size-5 animate-spin text-muted", className)} />;
}

export function Loading() {
  return <div className="flex justify-center py-16"><Spinner className="size-7" /></div>;
}

export function Mono({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("ltr font-mono text-[12.5px]", className)}>{children}</span>;
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange(v: T): void; options: { value: NoInfer<T>; label: React.ReactNode }[] }) {
  return (
    <div className="inline-flex rounded-md border border-line bg-sunken p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn("rounded px-3 py-1.5 text-[13px] font-semibold transition-colors", value === o.value ? "bg-panel text-ink shadow-sm" : "text-muted hover:text-ink")}
        >{o.label}</button>
      ))}
    </div>
  );
}

export function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <th className={cn("whitespace-nowrap px-4 py-2.5 text-start text-xs font-semibold text-muted", className)}>{children}</th>;
}
export function Td({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <td className={cn("px-4 py-3 align-middle", className)}>{children}</td>;
}
