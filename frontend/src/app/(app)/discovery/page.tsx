"use client";

import Link from "next/link";
import { EyeOff, Plus, Radar, ScanLine } from "lucide-react";
import { useState } from "react";
import { DeviceFormModal } from "@/components/DeviceForm";
import { DeviceIcon } from "@/components/DeviceIcon";
import { Badge, Button, Empty, Loading, Mono, PageHeader, Td, Th } from "@/components/ui";
import { cn, latency, timeAgo } from "@/lib/format";
import { CATEGORY_LABEL } from "@/lib/labels";
import { useApp, useCan, useLive, useLoad } from "@/lib/store";
import type { Device } from "@/lib/types";

export default function DiscoveryPage() {
  const { api, toast, fail, storage } = useApp();
  const canEdit = useCan("admin");
  const list = useLoad((a) => a.discovered());
  const tenant = useLoad((a) => a.tenant());
  const [registering, setRegistering] = useState<Device | null>(null);
  const [scanning, setScanning] = useState(false);
  const [lastScan, setLastScan] = useState<string | null>(null);

  useLive((e) => {
    if (e.event === "devices") {
      list.setData((l) => {
        if (!l) return l;
        const map = new Map(l.map((d) => [d.id, d]));
        e.data.forEach((d) => (!d.is_registered && !d.is_ignored ? map.set(d.id, d) : map.delete(d.id)));
        return [...map.values()].sort((a, b) => b.first_seen.localeCompare(a.first_seen));
      });
    }
    if (e.event === "scan") setLastScan(e.data.at);
  });

  async function scan() {
    setScanning(true);
    try {
      const r = await api.scanNow();
      toast(r.sent ? "طُلب فحص فوري من الوكيل المحلي" : "الوكيل المحلي غير متصل عبر WebSocket، سيُجرى الفحص في الدورة القادمة", r.sent ? "info" : "warn");
    } catch (e) { fail(e); } finally { setScanning(false); }
  }

  async function ignore(d: Device) {
    try {
      await api.ignoreDevice(d.id);
      list.setData((l) => l?.filter((x) => x.id !== d.id) ?? l);
      toast("لن يظهر هذا الجهاز في قائمة الاكتشاف بعد الآن");
    } catch (e) { fail(e); }
  }

  const usage = tenant.data?.usage;
  const left = usage && usage.limit !== null ? usage.limit - usage.used : null;
  const fresh = (d: Device) => Date.now() - new Date(d.first_seen).getTime() < 10 * 60 * 1000;

  if (storage === "browser") {
    return (
      <>
        <PageHeader title="الاكتشاف التلقائي" description="رصد الأجهزة الجديدة على شبكتك تلقائياً." />
        <div className="rounded-panel border border-line bg-panel">
          <Empty icon={Radar} title="الاكتشاف التلقائي يحتاج الوكيل المحلي"
            action={<Link href="/devices" className="inline-flex h-10 items-center rounded-md bg-accent px-4 text-sm font-semibold text-white">أضف أجهزتك بالـ MAC</Link>}>
            بياناتك الآن محفوظة في المتصفح، والمتصفح لا يستطيع فحص شبكتك. أضف أجهزتك يدوياً بعنوان MAC من صفحة الأجهزة،
            أو شغّل خادم NetPulse والوكيل على جهازك ليكتشفها تلقائياً.
          </Empty>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="الاكتشاف التلقائي"
        description="أجهزة رصدها الوكيل المحلي على شبكتك ولم تُسجّل بعد. حدّد الشركة المصنّعة من عنوان MAC، ثم امنح الجهاز اسماً وطريقة تحكم."
        actions={<Button onClick={scan} loading={scanning}><ScanLine className="size-4" /> فحص الشبكة الآن</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-panel border border-line bg-panel px-4 py-3 text-sm">
        <span className="flex items-center gap-2"><Radar className={cn("size-4 text-accent", scanning && "animate-spin")} />
          آخر فحص: <b>{timeAgo(lastScan || tenant.data?.agent.last_seen)}</b></span>
        {usage && <span>الأجهزة المسجلة: <b className="tabular-nums">{usage.used} / {usage.limit ?? "∞"}</b>
          {left !== null && <span className={cn("ms-2", left <= 0 ? "text-bad" : "text-muted")}>{left <= 0 ? "وصلت للحد الأقصى، قم بترقية الباقة" : `يمكنك تسجيل ${left} أجهزة إضافية`}</span>}</span>}
      </div>

      <div className="overflow-hidden rounded-panel border border-line bg-panel">
        {list.loading ? <Loading /> : !list.data?.length ? (
          <Empty icon={Radar} title="لا توجد أجهزة جديدة" action={<Button onClick={scan} loading={scanning}>فحص الشبكة الآن</Button>}>
            كل الأجهزة التي رصدها الوكيل مسجلة أو متجاهلة. ستظهر هنا الأجهزة الجديدة فور اتصالها بالشبكة.
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="border-b border-line bg-sunken/50">
                <tr><Th>الشركة المصنّعة (OUI)</Th><Th>عنوان MAC</Th><Th>عنوان IP</Th><Th>اسم المضيف</Th><Th>الاستجابة</Th><Th>رُصد</Th><Th /></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.data.map((d) => (
                  <tr key={d.id} className="hover:bg-sunken/50">
                    <Td>
                      <div className="flex items-center gap-3">
                        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-sunken text-muted"><DeviceIcon category={d.category} className="size-4" /></span>
                        <div>
                          <p className="flex items-center gap-2 font-semibold">{d.vendor || "شركة غير معروفة"}{fresh(d) && <Badge tone="accent">جديد</Badge>}</p>
                          <p className="text-xs text-muted">تصنيف مقترح: {CATEGORY_LABEL[d.category]}</p>
                        </div>
                      </div>
                    </Td>
                    <Td><Mono>{d.mac}</Mono></Td>
                    <Td><Mono>{d.ip || "—"}</Mono></Td>
                    <Td>{d.hostname ? <Mono>{d.hostname}</Mono> : <span className="text-muted">—</span>}</Td>
                    <Td><Mono>{latency(d.latency_ms)}</Mono></Td>
                    <Td className="whitespace-nowrap text-muted">{timeAgo(d.first_seen)}</Td>
                    <Td>
                      {canEdit && (
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="primary" onClick={() => setRegistering(d)} disabled={left !== null && left <= 0}><Plus className="size-4" /> تسجيل</Button>
                          <Button size="sm" variant="ghost" onClick={() => ignore(d)} title="تجاهل"><EyeOff className="size-4" /> تجاهل</Button>
                        </div>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <DeviceFormModal open={!!registering} onClose={() => setRegistering(null)} device={registering} mode="register"
        onSaved={(d) => { list.setData((l) => l?.filter((x) => x.id !== d.id) ?? l); tenant.reload(); }} />
    </>
  );
}
