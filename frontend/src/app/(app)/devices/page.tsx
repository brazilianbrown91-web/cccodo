"use client";

import { ListPlus, Plus, Search, Server, Star } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { BulkAddModal, ImportFromBrowser } from "@/components/BulkAdd";
import { DeviceDrawer } from "@/components/DeviceDrawer";
import { DeviceFormModal } from "@/components/DeviceForm";
import { DeviceIcon } from "@/components/DeviceIcon";
import { Button, Empty, Input, Loading, Mono, PageHeader, Select, StatusPill, Td, Th } from "@/components/ui";
import { cn, latency, timeAgo } from "@/lib/format";
import { CATEGORY_LABEL, METHOD_LABEL, STATUS_LABEL } from "@/lib/labels";
import { useCan, useLive, useLoad } from "@/lib/store";
import type { Category, Device, DeviceStatus } from "@/lib/types";

export default function DevicesPage() {
  const canEdit = useCan("admin");
  const [q, setQ] = useState("");
  const [branch, setBranch] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<Device | null>(null);
  const [adding, setAdding] = useState(false);
  const [bulk, setBulk] = useState(false);
  const devices = useLoad((api) => api.devices());
  const branches = useLoad((api) => api.branches());

  useLive((e) => {
    if (e.event === "devices") {
      devices.setData((list) => {
        if (!list) return list;
        const map = new Map(list.map((d) => [d.id, d]));
        e.data.forEach((d) => (d.is_registered ? map.set(d.id, d) : map.delete(d.id)));
        return [...map.values()];
      });
    }
    if (e.event === "device_deleted") devices.setData((l) => l?.filter((d) => d.id !== e.data.id) ?? l);
  });

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (devices.data || [])
      .filter((d) => !branch || String(d.branch_id ?? "none") === branch)
      .filter((d) => !category || d.category === category)
      .filter((d) => !status || d.status === status)
      .filter((d) => !term || [d.name, d.ip, d.mac, d.vendor, d.location, d.hostname].some((v) => v?.toLowerCase().includes(term)))
      .sort((a, b) => (a.name || "").localeCompare(b.name || "", "ar"));
  }, [devices.data, q, branch, category, status]);

  return (
    <>
      <PageHeader
        title="الأجهزة"
        description="كل الأجهزة المسجلة في حسابك. اضغط على أي جهاز لعرض تفاصيله والتحكم به عن بُعد."
        actions={canEdit && <>
          <Button onClick={() => setBulk(true)}><ListPlus className="size-4" /> إضافة عدة أجهزة</Button>
          <Button variant="primary" onClick={() => setAdding(true)}><Plus className="size-4" /> إضافة جهاز يدوياً</Button>
        </>}
      />

      {canEdit && <ImportFromBrowser onDone={() => devices.reload()} />}

      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input className="ps-9" placeholder="ابحث بالاسم أو IP أو MAC أو الشركة المصنّعة" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select className="w-44" value={branch} onChange={(e) => setBranch(e.target.value)} aria-label="الفرع">
          <option value="">كل الفروع</option>
          {(branches.data || []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          <option value="none">بدون فرع</option>
        </Select>
        <Select className="w-48" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="التصنيف">
          <option value="">كل التصنيفات</option>
          {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </Select>
        <Select className="w-36" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="الحالة">
          <option value="">كل الحالات</option>
          {(Object.keys(STATUS_LABEL) as DeviceStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </Select>
      </div>

      <div className="overflow-hidden rounded-panel border border-line bg-panel">
        {devices.loading ? <Loading /> : rows.length === 0 ? (
          <Empty icon={Server} title={devices.data?.length ? "لا توجد نتائج" : "لا توجد أجهزة مسجلة بعد"}
            action={!devices.data?.length && <Link href="/discovery" className="inline-flex h-10 items-center rounded-md border border-line bg-panel px-4 text-sm font-semibold hover:bg-sunken">عرض الأجهزة المكتشفة</Link>}>
            {devices.data?.length ? "جرّب تغيير كلمات البحث أو التصفية." : "سجّل الأجهزة التي اكتشفها الوكيل المحلي لتبدأ مراقبتها."}
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="border-b border-line bg-sunken/50">
                <tr><Th>الجهاز</Th><Th>الحالة</Th><Th>عنوان IP</Th><Th>عنوان MAC</Th><Th>الفرع / الموقع</Th><Th>التحكم</Th><Th>الاستجابة</Th><Th>آخر ظهور</Th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((d) => (
                  <tr key={d.id} onClick={() => setOpen(d)} className={cn("cursor-pointer hover:bg-sunken/60", d.status === "offline" && "bg-bad/[0.03]")}>
                    <Td>
                      <div className="flex items-center gap-3">
                        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-sunken text-muted"><DeviceIcon category={d.category} icon={d.icon} className="size-4" /></span>
                        <div className="min-w-0">
                          <button className="flex items-center gap-1.5 truncate text-start font-semibold hover:text-accent" onClick={(e) => { e.stopPropagation(); setOpen(d); }}>
                            {d.name}{d.is_critical && <Star className="size-3.5 shrink-0 fill-warn text-warn" aria-label="جهاز حرج" />}
                          </button>
                          <p className="truncate text-xs text-muted">{d.vendor || CATEGORY_LABEL[d.category]}</p>
                        </div>
                      </div>
                    </Td>
                    <Td><StatusPill status={d.status} /></Td>
                    <Td><Mono>{d.ip || "—"}</Mono></Td>
                    <Td><Mono className="text-muted">{d.mac}</Mono></Td>
                    <Td><p>{d.branch_name || "—"}</p><p className="text-xs text-muted">{d.location}</p></Td>
                    <Td className="text-muted">{METHOD_LABEL[d.control_method]}</Td>
                    <Td><Mono className={cn((d.latency_ms ?? 0) > 250 && "text-warn")}>{latency(d.latency_ms)}</Mono></Td>
                    <Td className="whitespace-nowrap text-muted">{timeAgo(d.last_seen)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {rows.length > 0 && <p className="mt-2 text-xs text-muted">{rows.length} من {devices.data?.length} جهاز</p>}

      <DeviceDrawer device={open} onClose={() => setOpen(null)} onChanged={() => devices.reload()} />
      <BulkAddModal open={bulk} onClose={() => setBulk(false)} onDone={() => devices.reload()} />
      <DeviceFormModal open={adding} onClose={() => setAdding(false)} mode="add" onSaved={() => devices.reload()} />
    </>
  );
}
