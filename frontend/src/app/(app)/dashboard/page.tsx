"use client";

import { ArrowUpRight, Bell, CircleOff, Radar, Wifi } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { DeviceDrawer } from "@/components/DeviceDrawer";
import { DeviceIcon } from "@/components/DeviceIcon";
import { Loading, Mono, PageHeader, Panel, Select, StatusDot, StatusPill } from "@/components/ui";
import { cn, timeAgo } from "@/lib/format";
import { AUDIT_ACTION_LABEL, CATEGORY_LABEL, STATUS_LABEL } from "@/lib/labels";
import { useApp, useLive, useLoad } from "@/lib/store";
import type { AuditEntry, Category, Device, Summary } from "@/lib/types";

const CATEGORY_ORDER: Category[] = ["router", "switch", "ap", "server", "sbc", "computer", "printer", "camera", "iot", "other"];

function KpiStrip({ devices, summary }: { devices: Device[]; summary: Summary }) {
  const count = (s: Device["status"]) => devices.filter((d) => d.status === s).length;
  const { used, limit } = summary.usage;
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const cells: { label: string; value: React.ReactNode; tone: string; sub?: React.ReactNode }[] = [
    { label: "إجمالي الأجهزة", value: devices.length, tone: "text-ink" },
    { label: "متصل", value: count("online"), tone: "text-ok" },
    { label: "غير متصل", value: count("offline"), tone: "text-bad" },
    { label: "تنبيهات وتحذيرات", value: summary.alerts + count("warning"), tone: "text-warn",
      sub: <span>{count("warning")} بطء استجابة · {summary.alerts} تنبيه مفتوح</span> },
  ];
  return (
    <div className="grid grid-cols-2 overflow-hidden rounded-panel border border-line bg-panel md:grid-cols-5">
      {cells.map((c, i) => (
        <div key={c.label} className={cn("px-5 py-4", i > 0 && "md:border-s", i % 2 === 1 && "border-s md:border-s", i > 1 && "border-t md:border-t-0", "border-line")}>
          <p className="text-[13px] font-semibold text-muted">{c.label}</p>
          <p className={cn("mt-1 text-[32px] font-extrabold leading-none tabular-nums", c.tone)}>{c.value}</p>
          {c.sub && <p className="mt-2 text-xs text-muted">{c.sub}</p>}
        </div>
      ))}
      <div className="col-span-2 border-t border-line px-5 py-4 md:col-span-1 md:border-s md:border-t-0">
        <p className="text-[13px] font-semibold text-muted">استخدام الباقة</p>
        <p className="mt-1 text-[32px] font-extrabold leading-none tabular-nums">
          {used}<span className="text-lg text-muted"> / {limit ?? "∞"}</span>
        </p>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-sunken">
          <div className={cn("h-full rounded-full", pct >= 90 ? "bg-bad" : pct >= 75 ? "bg-warn" : "bg-accent")} style={{ width: `${limit ? pct : 8}%` }} />
        </div>
      </div>
    </div>
  );
}

/** The signature element: each registered device is a port LED, grouped by branch. */
function PortMap({ devices, branches, onOpen }: { devices: Device[]; branches: { id: number | null; name: string }[]; onOpen(d: Device): void }) {
  const rows = branches
    .map((b) => ({ ...b, devices: devices.filter((d) => d.branch_id === b.id).sort((a, z) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(z.category)) }))
    .filter((r) => r.devices.length);
  if (!rows.length) return <p className="py-8 text-center text-sm text-muted">لا توجد أجهزة مطابقة للتصفية الحالية.</p>;
  return (
    <div className="space-y-5">
      {rows.map((r) => {
        const off = r.devices.filter((d) => d.status === "offline").length;
        return (
          <div key={r.id ?? "none"}>
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <h3 className="text-sm font-bold">{r.name}</h3>
              <p className="text-xs text-muted">
                <span className="tabular-nums">{r.devices.length - off}/{r.devices.length}</span> متصل
                {off > 0 && <span className="ms-2 font-semibold text-bad">{off} منقطع</span>}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 rounded-md border border-line bg-sunken p-3">
              {r.devices.map((d) => (
                <button key={d.id} onClick={() => onOpen(d)} title={`${d.name} — ${STATUS_LABEL[d.status]} — ${d.ip || ""}`}
                  aria-label={`${d.name}: ${STATUS_LABEL[d.status]}`}
                  className="group flex w-[84px] flex-col items-center gap-1.5 rounded-md p-1.5 hover:bg-panel">
                  <span className={cn("led h-1.5 w-full", `led-${d.status}`)} />
                  <span className="grid h-9 w-full place-items-center rounded-[5px] border border-line bg-panel text-muted group-hover:border-accent group-hover:text-accent">
                    <DeviceIcon category={d.category} icon={d.icon} className="size-4" />
                  </span>
                  <span className="w-full truncate text-center text-[10.5px] leading-3 text-muted">{d.name}</span>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function EventRow({ e }: { e: AuditEntry }) {
  const tone = e.severity === "critical" ? "bg-bad" : e.severity === "warning" ? "bg-warn" : e.category === "command" ? "bg-accent" : "bg-muted/50";
  return (
    <li className="flex gap-3 py-2.5">
      <span className={cn("mt-2 size-1.5 shrink-0 rounded-full", tone)} />
      <div className="min-w-0 flex-1">
        <p className="text-sm"><span className="font-semibold">{AUDIT_ACTION_LABEL[e.action] || e.action}</span>{e.target && <span className="text-muted">: {e.target}</span>}</p>
        <p className="text-xs text-muted">{e.actor} · {timeAgo(e.created_at)}</p>
      </div>
    </li>
  );
}

export default function DashboardPage() {
  const { session } = useApp();
  const [branch, setBranch] = useState<string>("");
  const [category, setCategory] = useState<Category | "">("");
  const [open, setOpen] = useState<Device | null>(null);
  const sum = useLoad((api) => api.summary());
  const dev = useLoad((api) => api.devices());

  useLive((e) => {
    if (e.event === "devices") {
      dev.setData((list) => {
        if (!list) return list;
        const map = new Map(list.map((d) => [d.id, d]));
        for (const d of e.data) {
          if (d.is_registered) map.set(d.id, d);
          else map.delete(d.id);
        }
        return [...map.values()];
      });
    }
    if (e.event === "device_deleted") dev.setData((l) => l?.filter((d) => d.id !== e.data.id) ?? l);
    if (e.event === "audit") sum.setData((s) => (s ? { ...s, recent_events: [e.data, ...s.recent_events].slice(0, 12) } : s));
    if (e.event === "alert" || e.event === "scan") sum.reload();
  });

  const filtered = useMemo(
    () => (dev.data || []).filter((d) => (!branch || String(d.branch_id ?? "none") === branch) && (!category || d.category === category)),
    [dev.data, branch, category],
  );

  if (sum.loading || dev.loading || !sum.data || !dev.data) return <Loading />;
  const s = sum.data;
  const branchRows = [...s.branches.map((b) => ({ id: b.id as number | null, name: b.name })), { id: null, name: "بدون فرع" }];
  const attention = filtered.filter((d) => d.status === "offline" || d.status === "warning")
    .sort((a, b) => (a.status === "offline" ? 0 : 1) - (b.status === "offline" ? 0 : 1) || Number(b.is_critical) - Number(a.is_critical));
  const presentCats = CATEGORY_ORDER.filter((c) => (dev.data || []).some((d) => d.category === c));

  return (
    <>
      <PageHeader
        title={`مرحباً، ${session?.user.full_name.split(" ")[0]}`}
        description={s.agent.online ? `الوكيل المحلي متصل، آخر فحص ${timeAgo(s.agent.last_seen)}.` : "الوكيل المحلي غير متصل، الحالات المعروضة قد لا تكون محدّثة."}
        actions={
          <Select value={branch} onChange={(e) => setBranch(e.target.value)} className="w-48" aria-label="تصفية حسب الفرع">
            <option value="">كل الفروع</option>
            {s.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            <option value="none">بدون فرع</option>
          </Select>
        }
      />

      <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="تصفية حسب التصنيف">
        {[["", "كل التصنيفات"] as const, ...presentCats.map((c) => [c, CATEGORY_LABEL[c]] as const)].map(([v, l]) => (
          <button key={v || "all"} onClick={() => setCategory(v as Category | "")} aria-pressed={category === v}
            className={cn("flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-semibold transition-colors",
              category === v ? "border-accent bg-accent text-white" : "border-line bg-panel text-muted hover:text-ink")}>
            {v && <DeviceIcon category={v as Category} className="size-3.5" />}{l}
          </button>
        ))}
      </div>

      <KpiStrip devices={filtered} summary={s} />

      {!s.agent.last_seen && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-panel border border-accent/40 bg-accent/5 px-5 py-4">
          <div>
            <p className="font-bold">الخطوة التالية: ثبّت الوكيل المحلي</p>
            <p className="text-sm text-muted">شغّل agent.py على Raspberry Pi أو أي جهاز داخل مكتبك والصق مفتاح شركتك ليبدأ اكتشاف الأجهزة.</p>
          </div>
          <Link href="/settings#agent" className="inline-flex h-10 items-center rounded-md bg-accent px-4 text-sm font-semibold text-white">طريقة التثبيت</Link>
        </div>
      )}

      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_340px] [&>*]:min-w-0">
        <Panel title="خريطة المنافذ" actions={
          <div className="flex items-center gap-3 text-xs text-muted">
            {(["online", "warning", "offline"] as const).map((st) => <span key={st} className="flex items-center gap-1.5"><StatusDot status={st} />{STATUS_LABEL[st]}</span>)}
          </div>
        }>
          <PortMap devices={filtered} branches={branch ? branchRows.filter((b) => String(b.id ?? "none") === branch) : branchRows} onOpen={setOpen} />
        </Panel>

        <div className="space-y-4">
          <Panel title="تحتاج انتباهك" bodyClass="p-0" actions={attention.length > 0 && <span className="text-xs font-bold text-bad">{attention.length}</span>}>
            {attention.length === 0 ? (
              <div className="flex items-center gap-3 px-4 py-5 text-sm text-muted"><Wifi className="size-5 text-ok" /> كل الأجهزة تعمل بشكل طبيعي.</div>
            ) : (
              <ul className="max-h-72 divide-y divide-line overflow-y-auto">
                {attention.map((d) => (
                  <li key={d.id}>
                    <button onClick={() => setOpen(d)} className="flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-sunken">
                      <DeviceIcon category={d.category} icon={d.icon} className="text-muted" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{d.name}</p>
                        <p className="text-xs text-muted"><Mono>{d.ip}</Mono>{d.branch_name && ` · ${d.branch_name}`}</p>
                      </div>
                      <StatusPill status={d.status} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <div className="grid grid-cols-2 gap-4">
            <Link href="/discovery" className="rounded-panel border border-line bg-panel p-4 hover:border-accent">
              <Radar className="size-5 text-accent" />
              <p className="mt-2 text-2xl font-extrabold tabular-nums">{s.discovered}</p>
              <p className="flex items-center gap-1 text-xs text-muted">جهاز مكتشف جديد <ArrowUpRight className="size-3" /></p>
            </Link>
            <Link href="/alerts" className="rounded-panel border border-line bg-panel p-4 hover:border-warn">
              <Bell className="size-5 text-warn" />
              <p className="mt-2 text-2xl font-extrabold tabular-nums">{s.alerts}</p>
              <p className="flex items-center gap-1 text-xs text-muted">تنبيه مفتوح <ArrowUpRight className="size-3" /></p>
            </Link>
          </div>

          <Panel title="آخر الأحداث" bodyClass="py-1" actions={<Link href="/audit" className="text-xs font-semibold text-accent hover:underline">السجل الكامل</Link>}>
            {s.recent_events.length ? (
              <ul className="divide-y divide-line">{s.recent_events.slice(0, 7).map((e) => <EventRow key={e.id} e={e} />)}</ul>
            ) : (
              <p className="flex items-center gap-2 py-4 text-sm text-muted"><CircleOff className="size-4" /> لا توجد أحداث بعد.</p>
            )}
          </Panel>
        </div>
      </div>

      <DeviceDrawer device={open} onClose={() => setOpen(null)} />
    </>
  );
}
