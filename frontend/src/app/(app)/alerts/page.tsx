"use client";

import { BellRing, Check, Mail, Pencil, Plus, Send, Trash2, Webhook } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, Panel, Segmented, Switch } from "@/components/ui";
import { cn, dateTime, timeAgo } from "@/lib/format";
import { ALERT_EVENT_LABEL } from "@/lib/labels";
import { useApp, useCan, useLive, useLoad } from "@/lib/store";
import type { Alert, Channel, ChannelInput } from "@/lib/types";

const TYPE_META = {
  telegram: { label: "بوت تيليجرام", icon: Send },
  webhook: { label: "Webhook", icon: Webhook },
  email: { label: "البريد الإلكتروني", icon: Mail },
} as const;

const CONFIG: Record<Channel["type"], { key: string; label: string; placeholder: string; hint?: string }[]> = {
  telegram: [
    { key: "bot_token", label: "رمز البوت (Bot Token)", placeholder: "123456:ABC-DEF…", hint: "أنشئ بوتاً عبر @BotFather وانسخ الرمز" },
    { key: "chat_id", label: "معرّف المحادثة (Chat ID)", placeholder: "-1001234567890", hint: "أضف البوت إلى المجموعة ثم استخدم @userinfobot لمعرفة المعرّف" },
  ],
  webhook: [
    { key: "url", label: "عنوان URL", placeholder: "https://hooks.example.com/netpulse" },
    { key: "secret", label: "مفتاح سري (اختياري)", placeholder: "يُرسل في الترويسة X-NetPulse-Secret" },
  ],
  email: [{ key: "to", label: "البريد المستلم", placeholder: "it@company.com" }],
};

const EMPTY: ChannelInput = { type: "telegram", name: "", config: {}, events: ["device_offline", "device_online", "agent_offline"], critical_only: true, enabled: true };

function ChannelModal({ open, onClose, channel, onSaved }: { open: boolean; onClose(): void; channel: Channel | null; onSaved(): void }) {
  const { api, fail, toast } = useApp();
  const [f, setF] = useState<ChannelInput>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [lastOpen, setLastOpen] = useState(false);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) setF(channel ? { type: channel.type, name: channel.name, config: { ...channel.config }, events: [...channel.events], critical_only: channel.critical_only, enabled: channel.enabled } : EMPTY);
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (channel) await api.updateChannel(channel.id, f); else await api.createChannel(f);
      toast("تم حفظ قناة الإشعارات");
      onSaved();
      onClose();
    } catch (err) { fail(err); } finally { setBusy(false); }
  }
  return (
    <Modal open={open} onClose={onClose} title={channel ? "تعديل قناة الإشعارات" : "إضافة قناة إشعارات"} footer={
      <><Button variant="ghost" onClick={onClose}>إلغاء</Button><Button variant="primary" type="submit" form="ch-form" loading={busy}>حفظ</Button></>
    }>
      <form id="ch-form" onSubmit={save} className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {(Object.keys(TYPE_META) as Channel["type"][]).map((t) => {
            const Icon = TYPE_META[t].icon;
            return (
              <button type="button" key={t} aria-pressed={f.type === t} onClick={() => setF({ ...f, type: t, config: {} })}
                className={cn("flex flex-col items-center gap-1.5 rounded-md border p-3 text-[13px] font-semibold",
                  f.type === t ? "border-accent bg-accent/10 text-accent" : "border-line text-muted hover:text-ink")}>
                <Icon className="size-5" />{TYPE_META[t].label}
              </button>
            );
          })}
        </div>
        <Field label="اسم القناة"><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="مثال: مجموعة الدعم الفني" /></Field>
        {CONFIG[f.type].map((c) => (
          <Field key={c.key} label={c.label} hint={c.hint}>
            <Input dir="ltr" required={c.key !== "secret"} placeholder={c.placeholder} value={f.config[c.key] || ""}
              onChange={(e) => setF({ ...f, config: { ...f.config, [c.key]: e.target.value } })} />
          </Field>
        ))}
        <fieldset>
          <legend className="mb-2 text-[13px] font-semibold">الأحداث التي تُرسل</legend>
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(ALERT_EVENT_LABEL).map(([k, l]) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-[rgb(var(--accent))]" checked={f.events.includes(k)}
                  onChange={(e) => setF({ ...f, events: e.target.checked ? [...f.events, k] : f.events.filter((x) => x !== k) })} />
                {l}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex items-center justify-between rounded-md border border-line p-3">
          <div><p className="text-sm font-semibold">الأجهزة الحرجة فقط</p><p className="text-xs text-muted">تجاهل انقطاع الأجهزة غير المصنّفة كحرجة</p></div>
          <Switch label="الأجهزة الحرجة فقط" checked={f.critical_only} onChange={(v) => setF({ ...f, critical_only: v })} />
        </div>
      </form>
    </Modal>
  );
}

export default function AlertsPage() {
  const { api, fail, toast } = useApp();
  const canAck = useCan("operator");
  const canEdit = useCan("admin");
  const [view, setView] = useState<"open" | "history">("open");
  const alerts = useLoad((a) => a.alerts(view === "open"), [view]);
  const channels = useLoad((a) => a.channels());
  const [editing, setEditing] = useState<Channel | null | "new">(null);
  const [testing, setTesting] = useState<number | null>(null);

  useLive((e) => {
    if (e.event !== "alert") return;
    alerts.setData((l) => {
      const list = l || [];
      const next = list.some((a) => a.id === e.data.id) ? list.map((a) => (a.id === e.data.id ? e.data : a)) : [e.data, ...list];
      return view === "open" ? next.filter((a) => !a.resolved_at) : next;
    });
  });

  async function ack(a: Alert) {
    try { await api.ackAlert(a.id); alerts.setData((l) => l?.map((x) => (x.id === a.id ? { ...x, acknowledged: true } : x)) ?? l); } catch (e) { fail(e); }
  }
  async function test(c: Channel) {
    setTesting(c.id);
    try {
      const r = await api.testChannel(c.id);
      toast(r.ok ? `أُرسلت رسالة الاختبار. ${r.info}` : `فشل الإرسال: ${r.info}`, r.ok ? "ok" : "bad");
    } catch (e) { fail(e); } finally { setTesting(null); }
  }
  async function toggle(c: Channel, enabled: boolean) {
    try { await api.updateChannel(c.id, { type: c.type, name: c.name, config: c.config, events: c.events, critical_only: c.critical_only, enabled }); channels.reload(); } catch (e) { fail(e); }
  }
  async function remove(c: Channel) {
    try { await api.deleteChannel(c.id); channels.reload(); toast("حُذفت القناة"); } catch (e) { fail(e); }
  }

  const sevTone = { critical: "bad", warning: "warn", info: "accent" } as const;

  return (
    <>
      <PageHeader title="التنبيهات والإشعارات" description="الانقطاعات والتحذيرات الحالية، والقنوات التي تصلك عبرها التنبيهات فور حدوثها." />
      <div className="grid gap-4 xl:grid-cols-[1fr_400px] [&>*]:min-w-0">
        <Panel title="التنبيهات" bodyClass="p-0" actions={
          <Segmented<"open" | "history"> value={view} onChange={setView} options={[{ value: "open", label: "المفتوحة" }, { value: "history", label: "السجل" }]} />
        }>
          {alerts.loading ? <Loading /> : !alerts.data?.length ? (
            <Empty icon={Check} title={view === "open" ? "لا توجد تنبيهات مفتوحة" : "لا يوجد سجل تنبيهات"}>كل الأجهزة المراقبة تعمل كما ينبغي.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {alerts.data.map((a) => (
                <li key={a.id} className={cn("flex items-start gap-3 px-4 py-3", a.acknowledged && !a.resolved_at && "opacity-70")}>
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", a.resolved_at ? "bg-ok" : a.severity === "critical" ? "bg-bad" : "bg-warn")} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{a.message}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {dateTime(a.created_at)}
                      {a.resolved_at ? <span className="text-ok"> · حُلّ {timeAgo(a.resolved_at)}</span> : a.acknowledged && " · تم الاطلاع"}
                    </p>
                  </div>
                  <Badge tone={sevTone[a.severity]}>{a.severity === "critical" ? "حرج" : a.severity === "warning" ? "تحذير" : "معلومة"}</Badge>
                  {canAck && !a.resolved_at && !a.acknowledged && <Button size="sm" variant="ghost" onClick={() => ack(a)}>تم الاطلاع</Button>}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="قنوات الإشعارات" actions={canEdit && <Button size="sm" onClick={() => setEditing("new")}><Plus className="size-4" /> إضافة</Button>}>
          {channels.loading ? <Loading /> : !channels.data?.length ? (
            <Empty icon={BellRing} title="لا توجد قنوات بعد">أضف بوت تيليجرام أو بريداً إلكترونياً ليصلك تنبيه فور انقطاع جهاز حرج.</Empty>
          ) : (
            <ul className="space-y-3">
              {channels.data.map((c) => {
                const Icon = TYPE_META[c.type].icon;
                return (
                  <li key={c.id} className="rounded-md border border-line p-3">
                    <div className="flex items-center gap-3">
                      <Icon className="size-5 text-accent" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold">{c.name}</p>
                        <p className="text-xs text-muted">{TYPE_META[c.type].label}{c.critical_only && " · الأجهزة الحرجة فقط"}</p>
                      </div>
                      <Switch label="تفعيل القناة" checked={c.enabled} onChange={(v) => toggle(c, v)} disabled={!canEdit} />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">{c.events.map((e) => <Badge key={e}>{ALERT_EVENT_LABEL[e] || e}</Badge>)}</div>
                    {canEdit && (
                      <div className="mt-3 flex gap-1.5">
                        <Button size="sm" onClick={() => test(c)} loading={testing === c.id}><Send className="size-4" /> رسالة اختبار</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(c)}><Pencil className="size-4" /> تعديل</Button>
                        <Button size="sm" variant="ghost" className="ms-auto text-bad hover:text-bad" onClick={() => remove(c)} aria-label="حذف"><Trash2 className="size-4" /></Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
      <ChannelModal open={editing !== null} onClose={() => setEditing(null)} channel={editing === "new" ? null : editing} onSaved={() => channels.reload()} />
    </>
  );
}
