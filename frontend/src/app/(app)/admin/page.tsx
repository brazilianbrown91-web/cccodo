"use client";

import { Building2, Check, Copy, KeyRound, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge, Button, Field, Input, Loading, Modal, Mono, PageHeader, Panel, Select, Td, Th } from "@/components/ui";
import { cn, dateTime, timeAgo } from "@/lib/format";
import { PLAN_INFO, TENANT_STATUS_LABEL } from "@/lib/labels";
import { useApp, useLoad } from "@/lib/store";
import type { AdminTenant, Plan, Tenant } from "@/lib/types";

function uptime(sec: number) {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d} يوم ${h} ساعة` : h ? `${h} ساعة ${m} دقيقة` : `${m} دقيقة`;
}

function TenantModal({ tenant, onClose, onSaved, onDeleted }: { tenant: AdminTenant | null; onClose(): void; onSaved(t: AdminTenant): void; onDeleted(id: number): void }) {
  const { api, fail, toast } = useApp();
  const [plan, setPlan] = useState<Plan>("basic");
  const [status, setStatus] = useState<Tenant["status"]>("active");
  const [override, setOverride] = useState("");
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [lastId, setLastId] = useState<number | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [deleting, setDeleting] = useState(false);
  if (tenant && tenant.id !== lastId) {
    setLastId(tenant.id);
    setPlan(tenant.plan);
    setStatus(tenant.status);
    setOverride(tenant.device_limit_override?.toString() ?? "");
    setKey(null);
    setConfirmName("");
  }
  if (!tenant && lastId !== null) setLastId(null);

  async function save() {
    setBusy(true);
    try {
      const t = await api.adminUpdateTenant(tenant!.id, {
        plan, status, ...(override.trim() ? { device_limit_override: Number(override) } : { clear_override: true }),
      });
      toast(`حُدّث اشتراك «${t.name}»`);
      onSaved(t);
      onClose();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function remove() {
    setDeleting(true);
    try {
      await api.adminDeleteTenant(tenant!.id);
      toast(`حُذفت شركة «${tenant!.name}» وكل بياناتها`, "warn");
      onDeleted(tenant!.id);
      onClose();
    } catch (e) { fail(e); } finally { setDeleting(false); }
  }
  async function resetKey() {
    try { setKey((await api.adminResetKey(tenant!.id)).api_key); } catch (e) { fail(e); }
  }

  return (
    <Modal open={!!tenant} onClose={onClose} title={tenant ? `إدارة اشتراك ${tenant.name}` : ""} footer={
      <><Button variant="ghost" onClick={onClose}>إلغاء</Button><Button variant="primary" loading={busy} onClick={save}>حفظ التغييرات</Button></>
    }>
      {tenant && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="الباقة">
              <Select value={plan} onChange={(e) => setPlan(e.target.value as Plan)}>
                {(Object.keys(PLAN_INFO) as Plan[]).map((p) => <option key={p} value={p}>{PLAN_INFO[p].name} ({PLAN_INFO[p].limit ?? "غير محدود"})</option>)}
              </Select>
            </Field>
            <Field label="الحالة">
              <Select value={status} onChange={(e) => setStatus(e.target.value as Tenant["status"])}>
                {Object.entries(TENANT_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="حد أجهزة مخصص (اختياري)" hint="يتجاوز حد الباقة لهذه الشركة فقط. اتركه فارغاً لاستخدام حد الباقة.">
            <Input type="number" min={0} dir="ltr" value={override} onChange={(e) => setOverride(e.target.value)} placeholder={String(PLAN_INFO[plan].limit ?? "∞")} />
          </Field>
          {status === "suspended" && tenant.status !== "suspended" && (
            <p className="rounded-md bg-bad/10 p-3 text-xs leading-5 text-bad">سيُرفض اتصال الوكيل المحلي وأوامر التحكم لهذه الشركة، ويبقى الاطلاع متاحاً لمستخدميها.</p>
          )}
          <div className="rounded-md border border-line p-3">
            <p className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="size-4" /> مفتاح الوكيل <Mono className="text-muted">{tenant.api_key_prefix}…</Mono></p>
            {key ? (
              <div className="mt-2 flex items-center gap-2 rounded bg-sunken p-2">
                <code className="ltr flex-1 truncate font-mono text-xs">{key}</code>
                <button onClick={() => { navigator.clipboard.writeText(key); setCopied(true); }} aria-label="نسخ">{copied ? <Check className="size-4 text-ok" /> : <Copy className="size-4" />}</button>
              </div>
            ) : (
              <Button size="sm" variant="ghost" className="mt-2" onClick={resetKey}>إصدار مفتاح جديد للعميل</Button>
            )}
          </div>
          <div className="rounded-md border border-bad/40 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-bad"><Trash2 className="size-4" /> حذف الشركة نهائياً</p>
            <p className="mt-1 text-xs leading-5 text-muted">يحذف الشركة ومستخدميها وأجهزتها وسجلاتها. لا يمكن التراجع. للتأكيد اكتب اسم الشركة: <b className="text-ink">{tenant.name}</b></p>
            <div className="mt-2 flex gap-2">
              <Input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} placeholder={tenant.name} aria-label="اسم الشركة للتأكيد" />
              <Button variant="danger" loading={deleting} disabled={confirmName.trim() !== tenant.name.trim()} onClick={remove}>حذف</Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function AdminPage() {
  const stats = useLoad((a) => a.adminStats());
  const tenants = useLoad((a) => a.adminTenants());
  const [q, setQ] = useState("");
  const [plan, setPlan] = useState("");
  const [editing, setEditing] = useState<AdminTenant | null>(null);

  const rows = useMemo(() => (tenants.data || [])
    .filter((t) => !plan || t.plan === plan)
    .filter((t) => !q || [t.name, t.owner_email].some((v) => v?.toLowerCase().includes(q.toLowerCase()))), [tenants.data, q, plan]);

  if (!stats.data || !tenants.data) return <Loading />;
  const s = stats.data;
  const kpis: [string, React.ReactNode, string?][] = [
    ["الشركات المشتركة", s.tenants, `${s.tenants_by_status.active} نشطة، ${s.tenants_by_status.trial} تجريبية، ${s.tenants_by_status.suspended} موقوفة`],
    ["الإيراد الشهري المتكرر", `$${s.mrr.toLocaleString("en")}`, "من الاشتراكات النشطة"],
    ["الأجهزة المراقبة", s.devices.toLocaleString("en"), `${s.devices_online} متصل الآن`],
    ["الوكلاء المتصلون", `${s.agents_online} / ${s.tenants}`, `${s.agents_ws} عبر WebSocket`],
    ["أوامر آخر 24 ساعة", s.commands_24h, `${s.commands_failed_24h} فشلت أو انتهت مهلتها`],
  ];

  return (
    <>
      <PageHeader title="لوحة مالك المنصة" description="الشركات المشتركة وباقاتها وحدود أجهزتها، وصحة النظام." />

      <div className="grid grid-cols-2 overflow-hidden rounded-panel border border-line bg-panel md:grid-cols-5">
        {kpis.map(([l, v, sub], i) => (
          <div key={l} className={cn("border-line px-5 py-4", i > 0 && "md:border-s", i % 2 === 1 && "border-s", i > 1 && "border-t md:border-t-0")}>
            <p className="text-[13px] font-semibold text-muted">{l}</p>
            <p className="mt-1 text-[28px] font-extrabold leading-none tabular-nums">{v}</p>
            {sub && <p className="mt-2 text-xs text-muted">{sub}</p>}
          </div>
        ))}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_300px] [&>*]:min-w-0">
        <Panel title="الشركات" bodyClass="p-0" actions={
          <div className="flex gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
              <Input className="h-8 w-52 ps-8 text-[13px]" placeholder="بحث بالاسم أو البريد" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <Select className="h-8 w-32 text-[13px]" value={plan} onChange={(e) => setPlan(e.target.value)} aria-label="الباقة">
              <option value="">كل الباقات</option>
              {(Object.keys(PLAN_INFO) as Plan[]).map((p) => <option key={p} value={p}>{PLAN_INFO[p].name}</option>)}
            </Select>
          </div>
        }>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-sm">
              <thead className="border-b border-line bg-sunken/50"><tr><Th>الشركة</Th><Th>الباقة</Th><Th>استخدام الأجهزة</Th><Th>الوكيل</Th><Th>الحالة</Th><Th>منذ</Th><Th /></tr></thead>
              <tbody className="divide-y divide-line">
                {rows.map((t) => {
                  const pct = t.usage.limit ? (t.usage.used / t.usage.limit) * 100 : 0;
                  return (
                    <tr key={t.id} onClick={() => setEditing(t)} className="cursor-pointer hover:bg-sunken/60" title="اضغط للإدارة أو الحذف">
                      <Td>
                        <div className="flex items-center gap-3">
                          <Building2 className="size-5 shrink-0 text-muted" />
                          <div className="min-w-0"><p className="truncate font-semibold">{t.name}</p><p className="ltr truncate text-xs text-muted">{t.owner_email}</p></div>
                        </div>
                      </Td>
                      <Td>{PLAN_INFO[t.plan].name}{t.device_limit_override !== null && <Badge tone="accent" className="ms-1.5">حد مخصص</Badge>}</Td>
                      <Td>
                        <p className="tabular-nums"><b>{t.usage.used}</b> <span className="text-muted">/ {t.usage.limit ?? "∞"}</span></p>
                        <div className="mt-1 h-1 w-28 overflow-hidden rounded-full bg-sunken">
                          <div className={cn("h-full", pct >= 90 ? "bg-bad" : pct >= 75 ? "bg-warn" : "bg-accent")} style={{ width: `${t.usage.limit ? Math.min(100, pct) : 5}%` }} />
                        </div>
                        {t.offline > 0 && <p className="mt-1 text-xs text-bad">{t.offline} جهاز منقطع</p>}
                      </Td>
                      <Td>
                        <span className="flex items-center gap-1.5">
                          <span className={cn("led size-2", t.agent.online ? "led-online" : t.agent.last_seen ? "led-offline" : "led-unknown")} />
                          <span className="text-xs text-muted">{t.agent.online ? "متصل" : t.agent.last_seen ? timeAgo(t.agent.last_seen) : "لم يُثبّت"}</span>
                        </span>
                      </Td>
                      <Td><Badge tone={t.status === "active" ? "ok" : t.status === "trial" ? "accent" : "bad"}>{TENANT_STATUS_LABEL[t.status]}</Badge></Td>
                      <Td className="whitespace-nowrap text-muted" ><span title={dateTime(t.created_at)}>{timeAgo(t.created_at)}</span></Td>
                      <Td><Button size="sm" onClick={(e) => { e.stopPropagation(); setEditing(t); }}>إدارة / حذف</Button></Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        <div className="space-y-4">
          <Panel title="صحة النظام">
            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between"><dt className="text-muted">الحالة</dt><dd className="flex items-center gap-1.5 font-semibold text-ok"><span className="led led-online size-2" />تعمل</dd></div>
              <div className="flex justify-between"><dt className="text-muted">قاعدة البيانات</dt><dd><Mono>{s.health.db}</Mono></dd></div>
              <div className="flex justify-between"><dt className="text-muted">زمن استجابة القاعدة</dt><dd><Mono>{s.health.db_latency_ms} ms</Mono></dd></div>
              <div className="flex justify-between"><dt className="text-muted">مدة التشغيل</dt><dd>{uptime(s.health.uptime_seconds)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">مراقب الانقطاع</dt><dd>{s.health.monitor_enabled ? "مفعّل" : "متوقف"}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">لوحات متصلة مباشرة</dt><dd className="tabular-nums">{s.dashboards_ws}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">تنبيهات مفتوحة</dt><dd className="tabular-nums">{s.active_alerts}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">المستخدمون</dt><dd className="tabular-nums">{s.users}</dd></div>
            </dl>
          </Panel>
          <Panel title="توزيع الباقات">
            <ul className="space-y-3">
              {(Object.keys(PLAN_INFO) as Plan[]).map((p) => {
                const n = s.tenants_by_plan[p] || 0;
                return (
                  <li key={p}>
                    <div className="flex justify-between text-sm"><span>{PLAN_INFO[p].name} <span className="text-muted">(${PLAN_INFO[p].price})</span></span><b className="tabular-nums">{n}</b></div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken"><div className="h-full bg-accent" style={{ width: `${s.tenants ? (n / s.tenants) * 100 : 0}%` }} /></div>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </div>
      </div>

      <TenantModal tenant={editing} onClose={() => setEditing(null)} onSaved={(t) => tenants.setData((l) => l?.map((x) => (x.id === t.id ? t : x)) ?? l)}
        onDeleted={(id) => { tenants.setData((l) => l?.filter((x) => x.id !== id) ?? l); stats.reload(); }} />
    </>
  );
}
