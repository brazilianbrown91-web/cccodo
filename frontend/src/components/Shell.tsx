"use client";

import {
  Activity, Bell, Building2, HardDrive, LayoutDashboard, LogOut, Menu, Moon, Radar, ScrollText, Server, Settings,
  Sun, TerminalSquare, X, Crown,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { cn, timeAgo } from "@/lib/format";
import { ACTION_LABEL, ROLE_LABEL } from "@/lib/labels";
import { useApp, useLive } from "@/lib/store";
import { ImportFromBrowser } from "./BulkAdd";
import type { AgentStatus } from "@/lib/types";

const TENANT_NAV = [
  { href: "/dashboard", label: "لوحة التحكم", icon: LayoutDashboard },
  { href: "/devices", label: "الأجهزة", icon: Server },
  { href: "/discovery", label: "الاكتشاف التلقائي", icon: Radar, badge: "discovered" as const },
  { href: "/commands", label: "مركز الأوامر", icon: TerminalSquare },
  { href: "/alerts", label: "التنبيهات", icon: Bell, badge: "alerts" as const },
  { href: "/audit", label: "سجل العمليات", icon: ScrollText },
  { href: "/settings", label: "الإعدادات", icon: Settings },
];

const ADMIN_NAV = [{ href: "/admin", label: "لوحة مالك المنصة", icon: Crown }];

export function Logo({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span className="grid size-8 grid-cols-3 gap-[3px] rounded-md bg-accent/15 p-[6px]" aria-hidden>
        {["online", "online", "warning", "online", "offline", "online"].map((s, i) => (
          <span key={i} className={cn("led rounded-[1.5px]", `led-${s}`, s === "offline" && "!animate-none")} />
        ))}
      </span>
      <span className="text-lg font-extrabold tracking-tight">NetPulse</span>
    </div>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const { ready, session, api, storage, setStorage, serverUp, theme, toggleTheme, logout, liveConnected, toast } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState({ discovered: 0, alerts: 0 });
  const [agent, setAgent] = useState<AgentStatus | null>(null);
  const isAdmin = session?.user.role === "superadmin";

  useEffect(() => {
    if (ready && !session) router.replace("/login");
  }, [ready, session, router]);

  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!session) return;
    if (isAdmin && !pathname.startsWith("/admin")) router.replace("/admin");
    if (!isAdmin && pathname.startsWith("/admin")) router.replace("/dashboard");
  }, [session, isAdmin, pathname, router]);

  useEffect(() => {
    if (!session || isAdmin) return;
    let alive = true;
    const load = () => api.summary().then((s) => alive && (setCounts({ discovered: s.discovered, alerts: s.alerts }), setAgent(s.agent))).catch(() => {});
    load();
    const t = setInterval(load, 30000);
    return () => { alive = false; clearInterval(t); };
  }, [api, session, isAdmin]);

  useLive((e) => {
    if (e.event === "agent") setAgent(e.data);
    if (e.event === "command" && e.data.requested_by_name === session?.user.full_name) {
      if (e.data.status === "success") toast(`نجح «${ACTION_LABEL[e.data.action]}» على ${e.data.device_name}`, "ok");
      if (e.data.status === "failed" || e.data.status === "expired") toast(`فشل «${ACTION_LABEL[e.data.action]}» على ${e.data.device_name}: ${e.data.result || ""}`, "bad");
    }
    if (e.event === "alert" && !e.data.resolved_at && !e.data.acknowledged && e.data.severity === "critical") {
      toast(e.data.message, "bad");
    }
    if (e.event === "alert" || e.event === "devices" || e.event === "device_deleted") {
      api.summary().then((s) => setCounts({ discovered: s.discovered, alerts: s.alerts })).catch(() => {});
    }
  });

  if (!ready || !session) return null;
  const nav = isAdmin ? ADMIN_NAV : storage === "browser" ? TENANT_NAV.filter((i) => i.href !== "/commands") : TENANT_NAV;

  const sidebar = (
    <nav className="flex h-full flex-col">
      <div className="flex h-16 items-center justify-between px-5">
        <Logo />
        <button className="lg:hidden text-muted" onClick={() => setOpen(false)} aria-label="إغلاق القائمة"><X className="size-5" /></button>
      </div>
      {session.tenant && (
        <div className="mx-3 mb-3 flex items-center gap-2 rounded-md bg-sunken px-3 py-2.5 text-sm">
          <Building2 className="size-4 shrink-0 text-muted" />
          <span className="truncate font-semibold">{session.tenant.name}</span>
        </div>
      )}
      <ul className="flex-1 space-y-0.5 px-3">
        {nav.map((item) => {
          const active = pathname.startsWith(item.href);
          const badge = "badge" in item ? (item.badge as "discovered" | "alerts") : null;
          const n = badge ? counts[badge] : 0;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-semibold transition-colors",
                  active ? "bg-accent/10 text-accent" : "text-muted hover:bg-sunken hover:text-ink",
                )}
                aria-current={active ? "page" : undefined}
              >
                <item.icon className="size-[18px]" />
                <span className="flex-1">{item.label}</span>
                {n > 0 && (
                  <span className={cn("min-w-5 rounded-full px-1.5 text-center text-xs font-bold leading-5",
                    badge === "alerts" ? "bg-bad text-white" : "bg-accent text-white")}>{n}</span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-line p-3">
        <div className="flex items-center gap-3 px-2 py-1.5">
          <span className="grid size-9 place-items-center rounded-full bg-accent/15 text-sm font-bold text-accent">
            {session.user.full_name.slice(0, 1)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{session.user.full_name}</p>
            <p className="text-xs text-muted">{ROLE_LABEL[session.user.role]}</p>
          </div>
          <button onClick={() => { logout(); router.replace("/login"); }} className="rounded p-1.5 text-muted hover:bg-sunken hover:text-bad" aria-label="تسجيل الخروج" title="تسجيل الخروج">
            <LogOut className="size-[18px]" />
          </button>
        </div>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen lg:ps-64">
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-64 border-e border-line bg-panel lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 bg-black/50 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-72 border-e border-line bg-panel" onClick={(e) => e.stopPropagation()}>{sidebar}</aside>
        </div>
      )}

      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-canvas/85 px-4 backdrop-blur lg:px-8">
        <button className="lg:hidden text-muted" onClick={() => setOpen(true)} aria-label="فتح القائمة"><Menu className="size-6" /></button>

        {storage === "browser" && (
          <Link href="/settings#data" className="flex items-center gap-2 rounded-md border border-line bg-panel px-3 py-1.5 text-[13px]" title="البيانات محفوظة في هذا المتصفح فقط">
            <HardDrive className="size-4 text-accent" />
            <span className="font-semibold">محفوظ في المتصفح</span>
          </Link>
        )}
        {storage === "server" && agent && !isAdmin && (
          <Link href="/settings#agent" className="hidden items-center gap-2 rounded-md border border-line bg-panel px-3 py-1.5 text-[13px] sm:flex"
            title={agent.last_seen ? `آخر اتصال ${timeAgo(agent.last_seen)}` : "لم يتصل بعد"}>
            <span className={cn("led size-2", agent.online ? "led-online" : agent.last_seen ? "led-offline" : "led-unknown")} />
            <span className="font-semibold">الوكيل المحلي</span>
            <span className="text-muted">{agent.online ? "متصل" : agent.last_seen ? "منقطع" : "بانتظار التثبيت"}</span>
          </Link>
        )}
        {storage === "server" && (
          <span className="hidden items-center gap-1.5 text-xs text-muted md:flex" title="البث المباشر للتحديثات">
            <Activity className={cn("size-3.5", liveConnected ? "text-ok" : "text-muted")} />
            {liveConnected ? "تحديث مباشر" : "إعادة الاتصال…"}
          </span>
        )}

        <div className="ms-auto flex items-center gap-2">
          <button onClick={toggleTheme} className="grid size-9 place-items-center rounded-md border border-line bg-panel text-muted hover:text-ink"
            aria-label={theme === "dark" ? "الوضع الفاتح" : "الوضع الداكن"} title={theme === "dark" ? "الوضع الفاتح" : "الوضع الداكن"}>
            {theme === "dark" ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1400px] px-4 py-6 lg:px-8">
        {storage === "browser" && serverUp && (
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-panel border border-ok/40 bg-ok/10 px-4 py-3 text-sm">
            <Server className="size-5 text-ok" />
            <span className="flex-1">خادم NetPulse صار شغالاً على جهازك. انتقل إليه لتبدأ المراقبة الحية، وستنتقل أجهزتك معك.</span>
            <button className="rounded-md bg-ok px-3 py-1.5 text-sm font-semibold text-white" onClick={() => { setStorage("server"); router.replace("/login"); }}>الانتقال إلى الخادم</button>
          </div>
        )}
        {storage === "server" && serverUp === false && (
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-panel border border-warn/40 bg-warn/10 px-4 py-3 text-sm">
            <Server className="size-5 text-warn" />
            <span className="flex-1">الخادم على جهازك متوقف. شغّله من أيقونة NetPulse، أو تابع بالحفظ في هذا المتصفح.</span>
            <button className="rounded-md border border-line bg-panel px-3 py-1.5 text-sm font-semibold" onClick={() => { setStorage("browser"); router.replace("/login"); }}>الحفظ في المتصفح</button>
          </div>
        )}
        {!isAdmin && <ImportFromBrowser />}
        {children}
      </main>
    </div>
  );
}
