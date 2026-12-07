"use client";

import { AlertTriangle, Pencil, Power, PowerOff, RefreshCw, Star, Trash2, Unlink, X, Zap } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { cn, dateTime, latency, timeAgo } from "@/lib/format";
import { ACTION_LABEL, ACTION_METHODS, CATEGORY_LABEL, COMMAND_STATUS_LABEL, METHOD_LABEL } from "@/lib/labels";
import { useApp, useCan, useLive } from "@/lib/store";
import type { Action, Command, Device } from "@/lib/types";
import { DeviceFormModal } from "./DeviceForm";
import { DeviceIcon } from "./DeviceIcon";
import { Badge, Button, Input, Modal, Mono, Spinner, StatusPill } from "./ui";

const ACTIONS: { action: Action; icon: React.ComponentType<{ className?: string }>; danger: boolean; desc: string }[] = [
  { action: "reboot", icon: RefreshCw, danger: false, desc: "إعادة تشغيل نظام الجهاز بأمان" },
  { action: "shutdown", icon: PowerOff, danger: true, desc: "إطفاء الجهاز حتى يُشغّل يدوياً أو عبر WoL" },
  { action: "power_cycle", icon: Zap, danger: true, desc: "فصل الكهرباء وإعادتها عبر المقبس الذكي" },
  { action: "wol", icon: Power, danger: false, desc: "إرسال Magic Packet إلى عنوان MAC" },
];

const STEPS: Command["status"][] = ["pending", "sent", "running", "success"];

export function CommandProgress({ cmd }: { cmd: Command }) {
  const failed = cmd.status === "failed" || cmd.status === "expired";
  const idx = failed ? 3 : STEPS.indexOf(cmd.status);
  return (
    <div>
      <div className="flex items-center gap-1.5" aria-label={COMMAND_STATUS_LABEL[cmd.status]}>
        {STEPS.map((s, i) => (
          <span key={s} className={cn("h-1.5 flex-1 rounded-full transition-colors duration-500",
            i <= idx ? (failed && i === 3 ? "bg-bad" : i === 3 ? "bg-ok" : "bg-accent") : "bg-line",
            i === idx + 1 && !failed && cmd.status !== "success" && "animate-pulse bg-accent/40")} />
        ))}
      </div>
      <p className={cn("mt-1.5 text-xs font-semibold", failed ? "text-bad" : cmd.status === "success" ? "text-ok" : "text-accent")}>
        {COMMAND_STATUS_LABEL[cmd.status]}{cmd.result ? `: ${cmd.result}` : ""}
      </p>
    </div>
  );
}

export function ActionCenter({ device, commands, onCommand }: { device: Device; commands: Command[]; onCommand(c: Command): void }) {
  const { api, fail, toast } = useApp();
  const canRun = useCan("operator");
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const active = commands.find((c) => ["pending", "sent", "running"].includes(c.status));
  const latest = commands[0];
  const label = device.name || device.mac;

  function reason(a: Action): string | null {
    if (!canRun) return "صلاحيتك لا تسمح بتنفيذ الأوامر";
    if (!ACTION_METHODS[a].includes(device.control_method)) return `غير متاح عبر ${METHOD_LABEL[device.control_method]}`;
    if (a === "wol" && device.status === "online") return "الجهاز متصل بالفعل";
    if (a !== "wol" && device.status === "offline") return "الجهاز غير متصل";
    if (active) return "يوجد أمر قيد التنفيذ";
    return null;
  }

  async function run(a: Action) {
    setBusy(true);
    try {
      const c = await api.runCommand(device.id, a);
      onCommand(c);
      toast(`أُرسل أمر «${ACTION_LABEL[a]}» إلى ${label}`, "info");
      setConfirm(null);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const needsTyping = confirm && device.is_critical && confirm !== "wol";
  const meta = ACTIONS.find((x) => x.action === confirm);

  return (
    <div>
      <div className="grid grid-cols-2 gap-2">
        {ACTIONS.map(({ action, icon: Icon, danger, desc }) => {
          const why = reason(action);
          return (
            <button key={action} disabled={!!why} title={why || desc}
              onClick={() => (action === "wol" ? run(action) : (setTyped(""), setConfirm(action)))}
              className={cn("group flex flex-col items-start gap-1 rounded-md border border-line p-3 text-start transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                danger ? "hover:border-bad/60 hover:bg-bad/5" : "hover:border-accent/60 hover:bg-accent/5")}>
              <Icon className={cn("size-5", danger ? "text-bad" : "text-accent")} />
              <span className="text-sm font-bold">{ACTION_LABEL[action]}</span>
              <span className="text-[11.5px] leading-4 text-muted">{why || desc}</span>
            </button>
          );
        })}
      </div>
      {latest && (
        <div className="mt-3 rounded-md bg-sunken p-3">
          <p className="mb-2 text-xs text-muted">آخر أمر: <span className="font-semibold text-ink">{ACTION_LABEL[latest.action]}</span> · {timeAgo(latest.created_at)}</p>
          <CommandProgress cmd={latest} />
        </div>
      )}

      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={`تأكيد ${confirm ? ACTION_LABEL[confirm] : ""}`} footer={
        <>
          <Button variant="ghost" onClick={() => setConfirm(null)}>إلغاء</Button>
          <Button variant={meta?.danger ? "danger" : "primary"} loading={busy} disabled={!!needsTyping && typed.trim() !== label}
            onClick={() => confirm && run(confirm)}>{confirm ? ACTION_LABEL[confirm] : ""}</Button>
        </>
      }>
        <div className="flex gap-3">
          <AlertTriangle className={cn("mt-0.5 size-6 shrink-0", meta?.danger ? "text-bad" : "text-warn")} />
          <div className="space-y-3 text-sm leading-6">
            <p>سيتم تنفيذ <b>{confirm && ACTION_LABEL[confirm]}</b> على الجهاز <b>«{label}»</b> (<Mono>{device.ip || device.mac}</Mono>) عبر الوكيل المحلي.</p>
            {confirm === "shutdown" && <p className="text-muted">لن يعود الجهاز للعمل إلا بتشغيله يدوياً أو عبر Wake-on-LAN إن كان يدعمه.</p>}
            {confirm === "power_cycle" && <p className="text-muted">قطع الكهرباء المفاجئ قد يتسبب بفقدان البيانات غير المحفوظة على الجهاز.</p>}
            {needsTyping && (
              <div>
                <p className="mb-1.5 font-semibold text-bad">هذا جهاز حرج. اكتب اسمه للتأكيد:</p>
                <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={label} />
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}

export function DeviceDrawer({ device, onClose, onChanged }: { device: Device | null; onClose(): void; onChanged?(d: Device | null): void }) {
  const { api, fail, toast, storage } = useApp();
  const canEdit = useCan("admin");
  const [d, setD] = useState<Device | null>(device);
  const [commands, setCommands] = useState<Command[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => setD(device), [device]);
  const id = device?.id;
  const load = useCallback(() => {
    if (id) api.deviceCommands(id).then(setCommands).catch(() => setCommands([]));
  }, [api, id]);
  useEffect(() => { setCommands(null); load(); }, [load]);
  useEffect(() => {
    if (!device) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !editing && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [device, editing, onClose]);

  useLive((e) => {
    if (!d) return;
    if (e.event === "devices") {
      const u = e.data.find((x) => x.id === d.id);
      if (u) setD(u);
    }
    if (e.event === "command" && e.data.device_id === d.id) {
      setCommands((cs) => {
        const list = cs || [];
        return list.some((c) => c.id === e.data.id) ? list.map((c) => (c.id === e.data.id ? e.data : c)) : [e.data, ...list];
      });
    }
  });

  if (!device || !d) return null;

  async function unregister() {
    try {
      await api.unregisterDevice(d!.id);
      toast("أُعيد الجهاز إلى قائمة الأجهزة المكتشفة");
      onChanged?.(null);
      onClose();
    } catch (e) { fail(e); }
  }

  async function remove() {
    try {
      await api.deleteDevice(d!.id);
      toast("تم حذف الجهاز");
      onChanged?.(null);
      onClose();
    } catch (e) { fail(e); }
  }

  const facts: [string, React.ReactNode][] = [
    ["عنوان IP", <Mono key="ip">{d.ip || "—"}</Mono>],
    ["عنوان MAC", <Mono key="mac">{d.mac}</Mono>],
    ["الشركة المصنّعة", d.vendor || "غير معروفة"],
    ["التصنيف", CATEGORY_LABEL[d.category]],
    ["الفرع", d.branch_name || "—"],
    ["الموقع", d.location || "—"],
    ["طريقة التحكم", METHOD_LABEL[d.control_method]],
    ["زمن الاستجابة", <Mono key="lat">{latency(d.latency_ms)}</Mono>],
    ["آخر ظهور", timeAgo(d.last_seen)],
    ["آخر تغيير للحالة", timeAgo(d.last_status_change)],
    ["اكتُشف في", dateTime(d.first_seen)],
    ["اسم المضيف", d.hostname ? <Mono key="h">{d.hostname}</Mono> : "—"],
  ];

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside role="dialog" aria-label={d.name || d.mac} className="flex h-full w-full max-w-[460px] flex-col border-s border-line bg-panel shadow-2xl">
        <header className="flex items-start gap-3 border-b border-line p-5">
          <span className="grid size-11 shrink-0 place-items-center rounded-md bg-sunken text-muted"><DeviceIcon category={d.category} icon={d.icon} className="size-6" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 truncate text-lg font-extrabold">
              {d.name || d.hostname || d.mac}
              {d.is_critical && <Star className="size-4 shrink-0 fill-warn text-warn" aria-label="جهاز حرج" />}
            </h2>
            <div className="mt-1"><StatusPill status={d.status} /></div>
          </div>
          <button onClick={onClose} className="rounded p-1 text-muted hover:bg-sunken hover:text-ink" aria-label="إغلاق"><X className="size-5" /></button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          <section>
            <h3 className="mb-3 text-sm font-bold">مركز التحكم عن بُعد</h3>
            {storage === "browser" ? (
              <p className="rounded-md bg-sunken p-3 text-xs leading-6 text-muted">
                إعادة التشغيل والإيقاف والتشغيل عن بُعد ومعرفة حالة الجهاز (متصل / غير متصل) تعمل عند تشغيل خادم NetPulse
                على جهاز داخل شبكتك. الآن يمكنك حفظ بيانات الجهاز وتنظيمه.
              </p>
            ) : (
              <ActionCenter device={d} commands={commands || []} onCommand={(c) => setCommands((cs) => [c, ...(cs || [])])} />
            )}
          </section>

          <section>
            <h3 className="mb-2 text-sm font-bold">معلومات الجهاز</h3>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              {facts.map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-xs text-muted">{k}</dt>
                  <dd className="mt-0.5 truncate font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
            {d.notes && <p className="mt-3 rounded-md bg-sunken p-3 text-sm">{d.notes}</p>}
          </section>

          {storage === "server" && <section>
            <h3 className="mb-2 text-sm font-bold">سجل الأوامر</h3>
            {commands === null ? <Spinner /> : commands.length === 0 ? (
              <p className="text-sm text-muted">لم تُنفّذ أي أوامر على هذا الجهاز بعد.</p>
            ) : (
              <ol className="space-y-2">
                {commands.slice(0, 8).map((c) => (
                  <li key={c.id} className="flex items-start justify-between gap-3 border-b border-line pb-2 text-sm last:border-0">
                    <div className="min-w-0">
                      <p className="font-semibold">{ACTION_LABEL[c.action]}</p>
                      <p className="truncate text-xs text-muted">{c.requested_by_name || "النظام"} · {dateTime(c.created_at)}</p>
                    </div>
                    <Badge tone={c.status === "success" ? "ok" : ["failed", "expired"].includes(c.status) ? "bad" : "accent"}>{COMMAND_STATUS_LABEL[c.status]}</Badge>
                  </li>
                ))}
              </ol>
            )}
          </section>}
        </div>

        {canEdit && (
          <footer className="flex flex-wrap gap-2 border-t border-line p-4">
            <Button size="sm" onClick={() => setEditing(true)}><Pencil className="size-4" /> تعديل</Button>
            <Button size="sm" variant="ghost" onClick={unregister}><Unlink className="size-4" /> إلغاء التسجيل</Button>
            <Button size="sm" variant="ghost" className="ms-auto text-bad hover:text-bad" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" /> حذف</Button>
          </footer>
        )}
      </aside>

      <DeviceFormModal open={editing} onClose={() => setEditing(false)} device={d} mode="edit" onSaved={(u) => { setD(u); onChanged?.(u); }} />
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="حذف الجهاز" footer={
        <><Button variant="ghost" onClick={() => setConfirmDelete(false)}>إلغاء</Button><Button variant="danger" onClick={remove}>حذف نهائياً</Button></>
      }>
        <p className="text-sm leading-6">سيُحذف «{d.name || d.mac}» وسجل أوامره. إذا ظهر الجهاز في الفحص القادم سيعود إلى قائمة الأجهزة المكتشفة.</p>
      </Modal>
    </div>
  );
}
