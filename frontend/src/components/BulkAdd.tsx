"use client";

import { HardDriveUpload, ListPlus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ApiError } from "@/lib/api";
import { CATEGORY_LABEL } from "@/lib/labels";
import { BrowserApi } from "@/lib/local";
import { useApp } from "@/lib/store";
import type { Branch, Category } from "@/lib/types";
import { Button, Field, Modal, Select, Textarea } from "./ui";

const MAC_TOKEN = /^[0-9a-f]{2}([:-]?[0-9a-f]{2}){5}$|^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i;
const IP_TOKEN = /^(\d{1,3}\.){3}\d{1,3}$/;

interface Line { mac: string; ip?: string; name: string }

/** "AA:BB:CC:DD:EE:FF  192.168.1.5  Office printer" → one device per line; IP and name are optional. */
export function parseLines(text: string): { rows: Line[]; bad: string[] } {
  const rows: Line[] = [];
  const bad: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const tokens = line.split(/[\s,;\t]+/).filter(Boolean);
    const mac = tokens.find((t) => MAC_TOKEN.test(t));
    if (!mac) { bad.push(line); continue; }
    const ip = tokens.find((t) => IP_TOKEN.test(t));
    const name = tokens.filter((t) => t !== mac && t !== ip).join(" ").trim();
    rows.push({ mac, ip, name: name || mac.toUpperCase() });
  }
  return { rows, bad };
}

/** Paste many MAC addresses (one per line) and register them all at once. */
export function BulkAddModal({ open, onClose, onDone }: { open: boolean; onClose(): void; onDone(): void }) {
  const { api, toast } = useApp();
  const [text, setText] = useState("");
  const [category, setCategory] = useState<Category>("other");
  const [branchId, setBranchId] = useState("");
  const [branches, setBranches] = useState<Branch[]>([]);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<string[]>([]);
  const parsed = useMemo(() => parseLines(text), [text]);

  useEffect(() => {
    if (open) { api.branches().then(setBranches).catch(() => {}); setReport([]); }
  }, [open, api]);

  async function save() {
    setBusy(true);
    const errors: string[] = parsed.bad.map((l) => `«${l}»: لا يحتوي عنوان MAC صالح`);
    let ok = 0;
    for (const r of parsed.rows) {
      try {
        await api.addDevice({ mac: r.mac, ip: r.ip, name: r.name, category, branch_id: branchId ? Number(branchId) : null });
        ok++;
      } catch (e) {
        errors.push(`${r.mac}: ${e instanceof ApiError || e instanceof Error ? e.message : "خطأ"}`);
      }
    }
    setBusy(false);
    if (ok) { toast(`تمت إضافة ${ok} جهاز`); onDone(); }
    if (errors.length) setReport(errors);
    else { setText(""); onClose(); }
  }

  return (
    <Modal open={open} onClose={onClose} title="إضافة عدة أجهزة" width="max-w-2xl" footer={
      <>
        <Button onClick={onClose}>إغلاق</Button>
        <Button variant="primary" loading={busy} disabled={!parsed.rows.length} onClick={save}>
          <ListPlus className="size-4" /> إضافة {parsed.rows.length || ""} جهاز
        </Button>
      </>
    }>
      <div className="space-y-4">
        <Field label="عناوين MAC (جهاز في كل سطر)" hint="يمكنك كتابة IP والاسم بعد العنوان في نفس السطر. مثال: B8:27:EB:12:34:56  192.168.1.20  طابعة المكتب">
          <Textarea dir="ltr" rows={8} value={text} onChange={(e) => setText(e.target.value)}
            placeholder={"B8:27:EB:12:34:56  192.168.1.20  Printer\nA0-D3-C1-11-22-33  Camera\n3C2AF4556677"} className="font-mono text-[13px]" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="التصنيف لكل الأجهزة">
            <Select value={category} onChange={(e) => setCategory(e.target.value as Category)}>
              {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            </Select>
          </Field>
          <Field label="الفرع">
            <Select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">بدون فرع</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </Field>
        </div>
        <p className="text-sm text-muted">
          جاهز للإضافة: <b className="text-ink">{parsed.rows.length}</b>
          {parsed.bad.length > 0 && <span className="ms-3 text-warn">أسطر بدون MAC صالح: {parsed.bad.length}</span>}
        </p>
        {report.length > 0 && (
          <ul className="max-h-40 space-y-1 overflow-y-auto rounded-md bg-bad/10 p-3 text-xs leading-5 text-bad">
            {report.map((r, i) => <li key={i}>{r}</li>)}
          </ul>
        )}
      </div>
    </Modal>
  );
}

const IMPORTED_KEY = "netpulse-browser-imported";

/** In server mode: offer to copy devices saved earlier in browser mode to the server, once. */
export function ImportFromBrowser({ onDone }: { onDone(): void }) {
  const { api, storage, toast, fail } = useApp();
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (storage !== "server" || localStorage.getItem(IMPORTED_KEY)) return setCount(0);
    setCount(BrowserApi.load().devices.filter((d) => d.is_registered).length);
  }, [storage]);

  if (!count) return null;

  async function run() {
    setBusy(true);
    try {
      const local = BrowserApi.load();
      const server = await api.branches();
      const branchMap = new Map<number, number>();
      for (const b of local.branches) {
        const found = server.find((s) => s.name === b.name) || (await api.createBranch(b.name, b.address || undefined));
        branchMap.set(b.id, found.id);
      }
      let ok = 0, skipped = 0;
      for (const d of local.devices.filter((x) => x.is_registered)) {
        try {
          await api.addDevice({
            mac: d.mac, ip: d.ip || undefined, name: d.name || d.mac, category: d.category, icon: d.icon, location: d.location,
            branch_id: d.branch_id ? branchMap.get(d.branch_id) ?? null : null, is_critical: d.is_critical, notes: d.notes,
          });
          ok++;
        } catch (e) {
          if (e instanceof ApiError && e.status === 409) skipped++;
          else throw e;
        }
      }
      localStorage.setItem(IMPORTED_KEY, new Date().toISOString());
      setCount(0);
      toast(`تم نقل ${ok} جهاز إلى الخادم${skipped ? ` (${skipped} موجودة مسبقاً)` : ""}`);
      onDone();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-panel border border-accent/40 bg-accent/10 px-4 py-3 text-sm">
      <HardDriveUpload className="size-5 text-accent" />
      <span className="flex-1">لديك <b>{count}</b> جهاز محفوظ في هذا المتصفح من قبل. انقلها إلى الخادم لتبدأ مراقبتها.</span>
      <Button size="sm" onClick={() => { localStorage.setItem(IMPORTED_KEY, "dismissed"); setCount(0); }}>لاحقاً</Button>
      <Button size="sm" variant="primary" loading={busy} onClick={run}>نقل الأجهزة</Button>
    </div>
  );
}
