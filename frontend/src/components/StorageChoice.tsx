"use client";

import { HardDrive, RefreshCw, Server } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/format";
import { useApp } from "@/lib/store";

/**
 * Shows where data is kept. The choice is automatic: the NetPulse server when it runs on this
 * computer, otherwise this browser. Devices saved in the browser move to the server on first login.
 */
export function StorageChoice() {
  const { storage, setStorage, recheckServer, toast } = useApp();
  const [checking, setChecking] = useState(false);
  const onServer = storage === "server";

  async function recheck() {
    setChecking(true);
    const up = await recheckServer();
    setChecking(false);
    if (up && !onServer) { setStorage("server"); toast("الخادم شغال: تم الانتقال إليه", "ok"); }
    else if (!up && onServer) { setStorage("browser"); toast("الخادم غير شغال: سيتم الحفظ في هذا المتصفح", "info"); }
    else toast(up ? "الخادم شغال" : "الخادم غير شغال على هذا الجهاز", "info");
  }

  const Icon = onServer ? Server : HardDrive;
  return (
    <div className={cn("mt-6 flex items-start gap-3 rounded-md border p-3", onServer ? "border-ok/40 bg-ok/10" : "border-accent/40 bg-accent/10")}>
      <Icon className={cn("mt-0.5 size-5 shrink-0", onServer ? "text-ok" : "text-accent")} />
      <div className="min-w-0 flex-1 text-xs leading-5">
        <p className="text-sm font-bold">{onServer ? "متصل بخادم NetPulse على جهازك" : "الحفظ في هذا المتصفح"}</p>
        <p className="text-muted">
          {onServer
            ? "مراقبة حية وتحكم عن بُعد. أجهزتك المحفوظة في المتصفح تنتقل إلى الخادم تلقائياً."
            : "الخادم غير شغال، فتُحفظ أجهزتك هنا. عند تشغيل الخادم ينتقل الموقع إليه وتنتقل أجهزتك معه تلقائياً."}
        </p>
      </div>
      <button type="button" onClick={recheck} className="flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs font-semibold text-muted hover:bg-panel hover:text-ink">
        <RefreshCw className={cn("size-3.5", checking && "animate-spin")} /> فحص
      </button>
    </div>
  );
}
