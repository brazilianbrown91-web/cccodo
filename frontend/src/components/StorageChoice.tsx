"use client";

import { HardDrive, Server } from "lucide-react";
import { cn } from "@/lib/format";
import { useApp } from "@/lib/store";

/** Lets the user pick where data is kept: this browser (no install) or the NetPulse server. */
export function StorageChoice() {
  const { storage, setStorage } = useApp();
  const options = [
    { value: "browser" as const, icon: HardDrive, title: "في هذا المتصفح", hint: "بدون تثبيت أي شيء. سجّل أجهزتك بالـ MAC ونظّمها." },
    { value: "server" as const, icon: Server, title: "خادم NetPulse", hint: "مراقبة حية وتحكم عن بُعد. يحتاج تشغيل الخادم والوكيل على جهازك." },
  ];
  return (
    <fieldset className="mt-6">
      <legend className="mb-2 text-[13px] font-semibold">أين تُحفظ بياناتك؟</legend>
      <div className="grid grid-cols-2 gap-2">
        {options.map((o) => (
          <button key={o.value} type="button" onClick={() => setStorage(o.value)} aria-pressed={storage === o.value}
            className={cn("rounded-md border p-3 text-start transition-colors",
              storage === o.value ? "border-accent bg-accent/10" : "border-line bg-panel hover:bg-sunken")}>
            <span className="flex items-center gap-2 text-sm font-bold">
              <o.icon className={cn("size-4", storage === o.value ? "text-accent" : "text-muted")} />{o.title}
            </span>
            <span className="mt-1 block text-xs leading-5 text-muted">{o.hint}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}
