"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/format";
import { CATEGORY_LABEL, METHOD_HINT, METHOD_LABEL } from "@/lib/labels";
import { useApp } from "@/lib/store";
import type { Branch, Category, ControlMethod, Device, DeviceInput } from "@/lib/types";
import { DeviceIcon, ICONS, ICON_LABEL } from "./DeviceIcon";
import { Button, Field, Input, Modal, Mono, Select, Switch, Textarea } from "./ui";

type FormState = Required<Pick<DeviceInput, "category" | "control_method" | "is_critical">> & {
  name: string; icon: string; location: string; branch_id: string; notes: string; config: Record<string, string>;
  mac: string; ip: string;
};

function initial(d?: Device | null): FormState {
  const cfg = Object.fromEntries(Object.entries(d?.control_config || {}).map(([k, v]) => [k, String(v ?? "")]));
  return {
    name: d?.name || d?.hostname || "", category: d?.category || "other", icon: d?.icon || "", location: d?.location || "",
    branch_id: d?.branch_id ? String(d.branch_id) : "", control_method: d?.control_method || "none", is_critical: d?.is_critical || false,
    notes: d?.notes || "", config: cfg, mac: d?.mac || "", ip: d?.ip || "",
  };
}

const CONFIG_FIELDS: Record<ControlMethod, { key: string; label: string; placeholder?: string; hint?: string; ltr?: boolean }[]> = {
  none: [],
  wol: [{ key: "broadcast", label: "عنوان البث (اختياري)", placeholder: "192.168.1.255", ltr: true, hint: "اتركه فارغاً لاستخدام بث الشبكة المحلية تلقائياً" }],
  ssh: [
    { key: "username", label: "اسم المستخدم", placeholder: "admin", ltr: true },
    { key: "port", label: "المنفذ", placeholder: "22", ltr: true },
    { key: "os", label: "نظام التشغيل", placeholder: "linux / windows / routeros / cisco", ltr: true },
  ],
  snmp: [
    { key: "community", label: "Community", placeholder: "private", ltr: true },
    { key: "oid", label: "OID لأمر التحكم", placeholder: "1.3.6.1.4.1.318.1.1.4.4.2.1.3.1", ltr: true },
    { key: "off_value", label: "قيمة الإطفاء", placeholder: "2", ltr: true },
    { key: "on_value", label: "قيمة التشغيل", placeholder: "1", ltr: true },
  ],
  webhook: [
    { key: "off_url", label: "رابط فصل الطاقة", placeholder: "http://192.168.1.50/relay/0?turn=off", ltr: true },
    { key: "on_url", label: "رابط إعادة الطاقة", placeholder: "http://192.168.1.50/relay/0?turn=on", ltr: true },
    { key: "delay", label: "مدة الانتظار بين الفصل والتشغيل (ثانية)", placeholder: "5", ltr: true },
  ],
};

export function DeviceFormModal({ open, onClose, device, mode, onSaved }: {
  open: boolean; onClose(): void; device?: Device | null; mode: "register" | "edit" | "add"; onSaved?(d: Device): void;
}) {
  const { api, fail, toast } = useApp();
  const [f, setF] = useState<FormState>(initial(device));
  const [branches, setBranches] = useState<Branch[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setF(initial(device));
    api.branches().then(setBranches).catch(() => {});
  }, [open, device, api]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const config = Object.fromEntries(
      CONFIG_FIELDS[f.control_method].filter((x) => f.config[x.key]?.trim()).map((x) => [x.key, /^\d+$/.test(f.config[x.key]) ? Number(f.config[x.key]) : f.config[x.key].trim()]),
    );
    const input: DeviceInput & { name: string } = {
      name: f.name.trim(), category: f.category, icon: f.icon || null, location: f.location || null,
      branch_id: f.branch_id ? Number(f.branch_id) : null, control_method: f.control_method, control_config: config,
      is_critical: f.is_critical, notes: f.notes || null,
    };
    try {
      const d = mode === "register" ? await api.registerDevice(device!.id, input)
        : mode === "edit" ? await api.updateDevice(device!.id, input)
        : await api.addDevice({ ...input, mac: f.mac, ip: f.ip || undefined });
      toast(mode === "edit" ? "تم حفظ التعديلات" : `تم تسجيل «${d.name}»`);
      onSaved?.(d);
      onClose();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "register" ? "تسجيل جهاز مكتشف" : mode === "edit" ? "تعديل الجهاز" : "إضافة جهاز يدوياً";

  return (
    <Modal open={open} onClose={onClose} title={title} width="max-w-2xl" footer={
      <>
        <Button variant="ghost" onClick={onClose}>إلغاء</Button>
        <Button variant="primary" loading={busy} type="submit" form="device-form">{mode === "edit" ? "حفظ التعديلات" : "تسجيل الجهاز"}</Button>
      </>
    }>
      <form id="device-form" onSubmit={save} className="space-y-5">
        {device && mode !== "add" && (
          <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-md bg-sunken px-3 py-2.5 text-sm">
            <span className="text-muted">MAC <Mono className="text-ink">{device.mac}</Mono></span>
            <span className="text-muted">IP <Mono className="text-ink">{device.ip || "—"}</Mono></span>
            <span className="text-muted">الشركة المصنّعة <span className="text-ink">{device.vendor || "غير معروفة"}</span></span>
          </div>
        )}
        {mode === "add" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="عنوان MAC"><Input required dir="ltr" placeholder="AA:BB:CC:DD:EE:FF" value={f.mac} onChange={(e) => set("mac", e.target.value)} /></Field>
            <Field label="عنوان IP (اختياري)"><Input dir="ltr" placeholder="192.168.1.20" value={f.ip} onChange={(e) => set("ip", e.target.value)} /></Field>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="الاسم الظاهر"><Input required maxLength={120} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="مثال: طابعة المحاسبة" /></Field>
          <Field label="التصنيف">
            <Select value={f.category} onChange={(e) => set("category", e.target.value as Category)}>
              {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            </Select>
          </Field>
          <Field label="الفرع">
            <Select value={f.branch_id} onChange={(e) => set("branch_id", e.target.value)}>
              <option value="">بدون فرع</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </Field>
          <Field label="الموقع داخل الفرع"><Input value={f.location} onChange={(e) => set("location", e.target.value)} placeholder="مثال: غرفة الخوادم" /></Field>
        </div>

        <div>
          <span className="mb-1.5 block text-[13px] font-semibold">الأيقونة</span>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(ICONS) as (keyof typeof ICONS)[]).map((k) => (
              <button type="button" key={k} title={ICON_LABEL[k]} aria-label={ICON_LABEL[k]} aria-pressed={f.icon === k}
                onClick={() => set("icon", f.icon === k ? "" : k)}
                className={cn("grid size-9 place-items-center rounded-md border transition-colors",
                  f.icon === k ? "border-accent bg-accent/10 text-accent" : "border-line text-muted hover:text-ink")}>
                <DeviceIcon category="other" icon={k} />
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-[13px] font-semibold">طريقة التحكم</span>
          <div className="grid gap-2 sm:grid-cols-5">
            {(Object.keys(METHOD_LABEL) as ControlMethod[]).map((m) => (
              <button type="button" key={m} onClick={() => set("control_method", m)} aria-pressed={f.control_method === m}
                className={cn("rounded-md border px-2 py-2 text-[13px] font-semibold transition-colors",
                  f.control_method === m ? "border-accent bg-accent/10 text-accent" : "border-line text-muted hover:text-ink")}>
                {METHOD_LABEL[m]}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs leading-5 text-muted">{METHOD_HINT[f.control_method]}</p>
          {CONFIG_FIELDS[f.control_method].length > 0 && (
            <div className="mt-3 grid gap-3 rounded-md border border-line p-3 sm:grid-cols-2">
              {CONFIG_FIELDS[f.control_method].map((x) => (
                <Field key={x.key} label={x.label} hint={x.hint}>
                  <Input dir={x.ltr ? "ltr" : undefined} placeholder={x.placeholder} value={f.config[x.key] || ""}
                    onChange={(e) => set("config", { ...f.config, [x.key]: e.target.value })} />
                </Field>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-start justify-between gap-4 rounded-md border border-line p-3">
          <div>
            <p className="text-sm font-semibold">جهاز حرج</p>
            <p className="text-xs text-muted">ترسل التنبيهات الفورية عند انقطاعه، ويُطلب تأكيد إضافي قبل الأوامر الخطرة.</p>
          </div>
          <Switch label="جهاز حرج" checked={f.is_critical} onChange={(v) => set("is_critical", v)} />
        </div>

        <Field label="ملاحظات"><Textarea rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </form>
    </Modal>
  );
}
