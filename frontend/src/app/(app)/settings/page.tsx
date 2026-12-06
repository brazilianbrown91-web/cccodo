"use client";

import { Check, Copy, Download, HardDrive, KeyRound, Plus, RefreshCw, Trash2, Upload, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Badge, Button, Field, Input, Loading, Modal, Mono, PageHeader, Panel, Select, Switch, Td, Th } from "@/components/ui";
import { API_URL } from "@/lib/api";
import { BrowserApi } from "@/lib/local";
import { cn, dateTime, timeAgo } from "@/lib/format";
import { PLAN_INFO, ROLE_HINT, ROLE_LABEL, TENANT_STATUS_LABEL } from "@/lib/labels";
import { useApp, useCan, useLoad } from "@/lib/store";
import type { Branch, Role } from "@/lib/types";

function CopyBox({ text, multiline }: { text: string; multiline?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div dir="ltr" className="relative rounded-md border border-line bg-sunken">
      <pre className={cn("overflow-x-auto p-3 pe-24 font-mono text-[12.5px] leading-6", !multiline && "whitespace-nowrap")}>{text}</pre>
      <button onClick={() => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
        dir="rtl" className="absolute end-2 top-2 inline-flex items-center gap-1 rounded border border-line bg-panel px-2 py-1 text-xs font-semibold" aria-label="نسخ">
        {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}{copied ? "نُسخ" : "نسخ"}
      </button>
    </div>
  );
}

function AgentSection() {
  const { api, fail, toast } = useApp();
  const isOwner = useCan("owner");
  const t = useLoad((a) => a.tenant());
  const [newKey, setNewKey] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const server = API_URL || "https://api.your-domain.com";
  const key = newKey || "PASTE_YOUR_TENANT_API_KEY_HERE";

  async function regenerate() {
    setBusy(true);
    try {
      const r = await api.regenerateKey();
      setNewKey(r.api_key);
      setConfirm(false);
      t.reload();
      toast("صدر مفتاح جديد. حدّث config.json على الوكيل، فالمفتاح القديم توقف عن العمل.", "warn");
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  if (t.loading || !t.data) return <Panel title="الوكيل المحلي"><Loading /></Panel>;
  const a = t.data.agent;
  return (
    <Panel title="الوكيل المحلي ومفتاح API" className="scroll-mt-20">
      <div id="agent" className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <div className="space-y-4">
          <div className="rounded-md border border-line p-4">
            <p className="flex items-center gap-2 text-sm font-bold">
              <span className={cn("led size-2.5", a.online ? "led-online" : a.last_seen ? "led-offline" : "led-unknown")} />
              {a.online ? "متصل" : a.last_seen ? "غير متصل" : "لم يتصل بعد"}
            </p>
            <dl className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between gap-2"><dt className="text-muted">الجهاز</dt><dd className="truncate">{a.hostname || "—"}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">عنوان IP</dt><dd><Mono>{a.ip || "—"}</Mono></dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">الإصدار</dt><dd><Mono>{a.version || "—"}</Mono></dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">آخر اتصال</dt><dd>{timeAgo(a.last_seen)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">قناة الأوامر</dt><dd>{a.websocket ? "WebSocket مباشر" : "استطلاع REST"}</dd></div>
            </dl>
          </div>
          <div className="rounded-md border border-line p-4">
            <p className="flex items-center gap-2 text-sm font-bold"><KeyRound className="size-4 text-accent" /> TENANT_API_KEY</p>
            <p className="mt-2"><Mono>{t.data.tenant.api_key_prefix}••••••••••••</Mono></p>
            <p className="mt-2 text-xs leading-5 text-muted">يُخزّن المفتاح مشفّراً ولا يمكن عرضه مجدداً. إن فقدته أصدر مفتاحاً جديداً.</p>
            {isOwner && <Button size="sm" className="mt-3 w-full" onClick={() => setConfirm(true)}><RefreshCw className="size-4" /> إصدار مفتاح جديد</Button>}
          </div>
        </div>

        <div className="min-w-0 space-y-4 text-sm leading-7">
          {newKey && (
            <div className="rounded-md border border-ok/40 bg-ok/5 p-4">
              <p className="mb-2 font-bold text-ok">مفتاحك الجديد (يُعرض مرة واحدة)</p>
              <CopyBox text={newKey} />
            </div>
          )}
          <ol className="list-decimal space-y-4 ps-5 marker:font-bold marker:text-accent">
            <li>
              <p className="font-semibold">على ويندوز: شغّل <Mono>start.bat</Mono> وسيطلب الوكيل المفتاح أول مرة. على Raspberry Pi أو Linux انسخ مجلد <Mono>agent</Mono> وثبّت المتطلبات:</p>
              <CopyBox multiline text={`sudo apt install -y python3-venv arp-scan snmp\ncd agent && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`} />
            </li>
            <li>
              <p className="font-semibold">أنشئ <Mono>config.json</Mono> والصق المفتاح فيه:</p>
              <CopyBox multiline text={`{\n  "api_key": "${key}",\n  "server_url": "${server}"\n}`} />
            </li>
            <li>
              <p className="font-semibold">شغّل الوكيل (يحتاج صلاحية root لفحص ARP):</p>
              <CopyBox text="sudo .venv/bin/python agent.py" />
              <p className="mt-1 text-xs text-muted">للتشغيل الدائم عند الإقلاع استخدم ملف <Mono>netpulse-agent.service</Mono> المرفق.</p>
            </li>
          </ol>
          <p className="rounded-md bg-sunken p-3 text-xs leading-6 text-muted">
            يتصل الوكيل بالسحابة باتصال صادر فقط (HTTPS/WSS)، فلا حاجة لفتح منافذ على الراوتر. كلمات مرور SSH للأجهزة تُكتب في config.json على الوكيل ولا تُرسل إلى السحابة أبداً.
          </p>
        </div>
      </div>
      <Modal open={confirm} onClose={() => setConfirm(false)} title="إصدار مفتاح API جديد" footer={
        <><Button variant="ghost" onClick={() => setConfirm(false)}>إلغاء</Button><Button variant="danger" loading={busy} onClick={regenerate}>إصدار وإيقاف القديم</Button></>
      }>
        <p className="text-sm leading-6">سيتوقف المفتاح الحالي فوراً، وسينقطع الوكيل المحلي حتى تحدّث ملف config.json بالمفتاح الجديد.</p>
      </Modal>
    </Panel>
  );
}

function CompanySection() {
  const { api, fail, toast, session, setSession } = useApp();
  const isOwner = useCan("owner");
  const t = useLoad((a) => a.tenant());
  const [name, setName] = useState<string | null>(null);
  if (!t.data) return <Panel title="الشركة والاشتراك"><Loading /></Panel>;
  const { tenant, usage } = t.data;
  const plan = PLAN_INFO[tenant.plan];
  const pct = usage.limit ? Math.min(100, (usage.used / usage.limit) * 100) : 0;

  async function save() {
    try {
      const updated = await api.updateTenant(name!);
      if (session) setSession({ ...session, tenant: updated });
      toast("تم حفظ اسم الشركة");
      setName(null);
    } catch (e) { fail(e); }
  }

  return (
    <Panel title="الشركة والاشتراك">
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-3">
          <Field label="اسم الشركة">
            <div className="flex gap-2">
              <Input value={name ?? tenant.name} disabled={!isOwner} onChange={(e) => setName(e.target.value)} />
              {name !== null && name !== tenant.name && <Button variant="primary" onClick={save}>حفظ</Button>}
            </div>
          </Field>
          <p className="text-sm text-muted">عضو منذ {dateTime(tenant.created_at)}</p>
        </div>
        <div className="rounded-md border border-line p-4">
          <div className="flex items-center justify-between">
            <p className="font-bold">باقة {plan.name}</p>
            <Badge tone={tenant.status === "active" ? "ok" : tenant.status === "trial" ? "accent" : "bad"}>{TENANT_STATUS_LABEL[tenant.status]}</Badge>
          </div>
          <p className="mt-3 text-sm">
            <span className="text-2xl font-extrabold tabular-nums">{usage.used}</span>
            <span className="text-muted"> / {usage.limit ?? "غير محدود"} جهاز مسجل</span>
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken">
            <div className={cn("h-full rounded-full", pct >= 90 ? "bg-bad" : "bg-accent")} style={{ width: `${usage.limit ? pct : 6}%` }} />
          </div>
          {tenant.plan !== "enterprise" && (
            <p className="mt-3 text-xs leading-5 text-muted">
              للترقية إلى {tenant.plan === "basic" ? "الاحترافية (50 جهازاً)" : "المؤسسات (غير محدود)"} تواصل مع فريق المبيعات.
            </p>
          )}
        </div>
      </div>
    </Panel>
  );
}

function BranchesSection() {
  const { api, fail, toast } = useApp();
  const canEdit = useCan("admin");
  const b = useLoad((a) => a.branches());
  const [edit, setEdit] = useState<Partial<Branch> | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (edit?.id) await api.updateBranch(edit.id, edit.name!, edit.address || undefined);
      else await api.createBranch(edit!.name!, edit!.address || undefined);
      toast("تم حفظ الفرع");
      setEdit(null);
      b.reload();
    } catch (err) { fail(err); } finally { setBusy(false); }
  }
  async function remove(br: Branch) {
    try { await api.deleteBranch(br.id); b.reload(); toast("حُذف الفرع، وأصبحت أجهزته بدون فرع"); } catch (e) { fail(e); }
  }

  return (
    <Panel title="الفروع والمواقع" bodyClass="p-0" actions={canEdit && <Button size="sm" onClick={() => setEdit({ name: "", address: "" })}><Plus className="size-4" /> فرع جديد</Button>}>
      {!b.data ? <Loading /> : (
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-sunken/50"><tr><Th>الفرع</Th><Th>العنوان</Th><Th>الأجهزة</Th><Th /></tr></thead>
          <tbody className="divide-y divide-line">
            {b.data.map((br) => (
              <tr key={br.id}>
                <Td className="font-semibold">{br.name}</Td>
                <Td className="text-muted">{br.address || "—"}</Td>
                <Td><span className="tabular-nums">{br.online_count}/{br.device_count}</span> <span className="text-muted">متصل</span></Td>
                <Td>{canEdit && (
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setEdit(br)}>تعديل</Button>
                    <Button size="sm" variant="ghost" className="text-bad hover:text-bad" onClick={() => remove(br)} aria-label={`حذف ${br.name}`}><Trash2 className="size-4" /></Button>
                  </div>
                )}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "تعديل الفرع" : "فرع جديد"} footer={
        <><Button variant="ghost" onClick={() => setEdit(null)}>إلغاء</Button><Button variant="primary" type="submit" form="branch-form" loading={busy}>حفظ</Button></>
      }>
        <form id="branch-form" onSubmit={save} className="space-y-4">
          <Field label="اسم الفرع"><Input required value={edit?.name || ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="مثال: فرع الدمام" /></Field>
          <Field label="العنوان"><Input value={edit?.address || ""} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></Field>
        </form>
      </Modal>
    </Panel>
  );
}

function UsersSection() {
  const { api, fail, toast, session } = useApp();
  const canEdit = useCan("admin");
  const isOwner = useCan("owner");
  const u = useLoad((a) => a.users());
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ full_name: "", email: "", password: "", role: "operator" as Role });
  const [busy, setBusy] = useState(false);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createUser(form);
      toast(`أُضيف ${form.full_name}`);
      setAdding(false);
      setForm({ full_name: "", email: "", password: "", role: "operator" });
      u.reload();
    } catch (err) { fail(err); } finally { setBusy(false); }
  }
  async function update(id: number, input: { role?: Role; is_active?: boolean }) {
    try { await api.updateUser(id, input); u.reload(); } catch (e) { fail(e); }
  }
  async function remove(id: number) {
    try { await api.deleteUser(id); u.reload(); toast("حُذف المستخدم"); } catch (e) { fail(e); }
  }

  return (
    <Panel title="فريق العمل والصلاحيات" bodyClass="p-0" actions={canEdit && <Button size="sm" onClick={() => setAdding(true)}><UserPlus className="size-4" /> إضافة مستخدم</Button>}>
      {!u.data ? <Loading /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-line bg-sunken/50"><tr><Th>المستخدم</Th><Th>الصلاحية</Th><Th>آخر دخول</Th><Th>نشط</Th><Th /></tr></thead>
            <tbody className="divide-y divide-line">
              {u.data.map((x) => {
                const self = x.id === session?.user.id;
                const locked = self || !canEdit || (x.role === "owner" && !isOwner);
                return (
                  <tr key={x.id}>
                    <Td><p className="font-semibold">{x.full_name}{self && <span className="text-muted"> (أنت)</span>}</p><p className="ltr text-xs text-muted">{x.email}</p></Td>
                    <Td>
                      {locked ? ROLE_LABEL[x.role] : (
                        <Select className="h-8 w-32 text-[13px]" value={x.role} onChange={(e) => update(x.id, { role: e.target.value as Role })} aria-label="الصلاحية">
                          {(Object.keys(ROLE_HINT) as Role[]).filter((r) => r !== "owner" || isOwner).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                        </Select>
                      )}
                    </Td>
                    <Td className="text-muted">{timeAgo(x.last_login)}</Td>
                    <Td><Switch label="نشط" checked={x.is_active} disabled={locked} onChange={(v) => update(x.id, { is_active: v })} /></Td>
                    <Td>{isOwner && !self && <Button size="sm" variant="ghost" className="text-bad hover:text-bad" onClick={() => remove(x.id)} aria-label={`حذف ${x.full_name}`}><Trash2 className="size-4" /></Button>}</Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Modal open={adding} onClose={() => setAdding(false)} title="إضافة مستخدم" footer={
        <><Button variant="ghost" onClick={() => setAdding(false)}>إلغاء</Button><Button variant="primary" type="submit" form="user-form" loading={busy}>إضافة</Button></>
      }>
        <form id="user-form" onSubmit={add} className="space-y-4">
          <Field label="الاسم الكامل"><Input required minLength={2} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></Field>
          <Field label="البريد الإلكتروني"><Input type="email" dir="ltr" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="كلمة مرور مؤقتة" hint="8 أحرف على الأقل"><Input type="password" dir="ltr" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-semibold">الصلاحية</legend>
            <div className="space-y-1.5">
              {(["admin", "operator", "viewer"] as Role[]).map((r) => (
                <label key={r} className={cn("flex cursor-pointer items-center gap-3 rounded-md border p-2.5", form.role === r ? "border-accent bg-accent/5" : "border-line")}>
                  <input type="radio" name="role" checked={form.role === r} onChange={() => setForm({ ...form, role: r })} className="accent-[rgb(var(--accent))]" />
                  <span className="text-sm font-semibold">{ROLE_LABEL[r]}</span>
                  <span className="text-xs text-muted">{ROLE_HINT[r as keyof typeof ROLE_HINT]}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </form>
      </Modal>
    </Panel>
  );
}


function BrowserDataSection() {
  const { toast, fail, setStorage } = useApp();
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);

  function download() {
    const blob = new Blob([BrowserApi.exportData()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `netpulse-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast("تم تنزيل النسخة الاحتياطية");
  }

  async function restore(file: File) {
    try {
      BrowserApi.importData(await file.text());
      toast("تمت استعادة البيانات. سجّل الدخول من جديد.");
      setStorage("browser");
      router.replace("/login");
    } catch (e) { fail(e); }
  }

  return (
    <Panel title="مكان حفظ البيانات" className="scroll-mt-20">
      <div id="data" className="space-y-4 text-sm leading-7">
        <p className="flex items-start gap-2">
          <HardDrive className="mt-1 size-4 shrink-0 text-accent" />
          <span>بياناتك (الأجهزة والفروع والفريق) محفوظة <b>داخل هذا المتصفح على هذا الجهاز فقط</b>. لا تُرسل إلى أي خادم.
          إذا مسحت بيانات المتصفح أو فتحت الموقع من جهاز آخر فلن تظهر، لذلك نزّل نسخة احتياطية من وقت لآخر.</span>
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={download}><Download className="size-4" /> تنزيل نسخة احتياطية</Button>
          <Button onClick={() => fileRef.current?.click()}><Upload className="size-4" /> استعادة من نسخة</Button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) restore(f); e.target.value = ""; }} />
        </div>
        <p className="rounded-md bg-sunken p-3 text-xs leading-6 text-muted">
          المراقبة الحية (متصل / غير متصل) والتحكم عن بُعد (إعادة التشغيل، الإيقاف، Wake-on-LAN) تحتاج تشغيل خادم NetPulse
          والوكيل المحلي على جهاز داخل شبكتك. عندما تكون جاهزاً اختر «خادم NetPulse» من صفحة الدخول.
        </p>
      </div>
    </Panel>
  );
}

export default function SettingsPage() {
  const { storage } = useApp();
  return (
    <>
      <PageHeader title="الإعدادات" description="بيانات الشركة والاشتراك، تثبيت الوكيل المحلي، الفروع، وفريق العمل." />
      <div className="space-y-4">
        <CompanySection />
        {storage === "browser" ? <BrowserDataSection /> : <AgentSection />}
        <BranchesSection />
        <UsersSection />
      </div>
    </>
  );
}
