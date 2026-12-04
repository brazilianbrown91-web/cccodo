"use client";

import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/format";

const ICON = { ok: CheckCircle2, bad: XCircle, warn: AlertTriangle, info: Info };
const TONE = { ok: "text-ok", bad: "text-bad", warn: "text-warn", info: "text-accent" };

export function Toaster() {
  const { toasts, dismiss } = useApp();
  return (
    <div aria-live="polite" className="pointer-events-none fixed bottom-4 start-4 z-[60] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2">
      {toasts.map((t) => {
        const Icon = ICON[t.kind];
        return (
          <div key={t.id} className="pointer-events-auto flex items-start gap-3 rounded-panel border border-line bg-panel px-4 py-3 shadow-xl">
            <Icon className={cn("mt-0.5 size-5 shrink-0", TONE[t.kind])} />
            <p className="flex-1 text-sm leading-6">{t.text}</p>
            <button onClick={() => dismiss(t.id)} className="text-muted hover:text-ink" aria-label="إغلاق"><X className="size-4" /></button>
          </div>
        );
      })}
    </div>
  );
}
