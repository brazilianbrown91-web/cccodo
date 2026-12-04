"use client";

import { Download, ScrollText, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Empty, Input, Loading, PageHeader, Select, Td, Th } from "@/components/ui";
import { dateTime } from "@/lib/format";
import { AUDIT_ACTION_LABEL, AUDIT_CATEGORY_LABEL } from "@/lib/labels";
import { useApp, useLive, useLoad } from "@/lib/store";
import type { AuditEntry } from "@/lib/types";

const PAGE = 50;

function details(e: AuditEntry): string {
  const d = e.details || {};
  const parts: string[] = [];
  if (d.ip) parts.push(`IP ${d.ip}`);
  if (d.from && d.to) parts.push(`${d.from} ← ${d.to}`);
  if (d.result) parts.push(String(d.result));
  if (d.reason) parts.push(String(d.reason));
  if (d.role) parts.push(String(d.role));
  if (d.plan) parts.push(`الباقة: ${d.plan}`);
  return parts.join("، ");
}

export default function AuditPage() {
  const { api, fail } = useApp();
  const [category, setCategory] = useState("");
  const [severity, setSeverity] = useState("");
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => { const t = setTimeout(() => { setTerm(q); setPage(0); }, 300); return () => clearTimeout(t); }, [q]);
  const log = useLoad((a) => a.audit({ category, severity, q: term, limit: PAGE, offset: page * PAGE }), [category, severity, term, page]);

  useLive((e) => {
    if (e.event !== "audit" || page !== 0) return;
    if ((category && e.data.category !== category) || (severity && e.data.severity !== severity)) return;
    log.setData((d) => (d ? { total: d.total + 1, items: [e.data, ...d.items].slice(0, PAGE) } : d));
  });

  async function exportCsv() {
    try {
      const all = await api.audit({ category, severity, q: term, limit: 500 });
      const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const csv = ["الوقت,التصنيف,الحدث,الهدف,المنفّذ,الأهمية,التفاصيل",
        ...all.items.map((e) => [dateTime(e.created_at), AUDIT_CATEGORY_LABEL[e.category] || e.category, AUDIT_ACTION_LABEL[e.action] || e.action,
          e.target, e.actor, e.severity, details(e)].map(esc).join(","))].join("\n");
      const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: `netpulse-audit-${new Date().toISOString().slice(0, 10)}.csv` });
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) { fail(e); }
  }

  const total = log.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <>
      <PageHeader title="سجل العمليات" description="كل ما قام به المستخدمون وكل انقطاع وعودة للأجهزة، بترتيب زمني."
        actions={<Button onClick={exportCsv}><Download className="size-4" /> تصدير CSV</Button>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input className="ps-9" placeholder="ابحث باسم الجهاز أو المستخدم" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select className="w-52" value={category} onChange={(e) => { setCategory(e.target.value); setPage(0); }} aria-label="التصنيف">
          <option value="">كل التصنيفات</option>
          {Object.entries(AUDIT_CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select className="w-36" value={severity} onChange={(e) => { setSeverity(e.target.value); setPage(0); }} aria-label="الأهمية">
          <option value="">كل المستويات</option><option value="info">معلومة</option><option value="warning">تحذير</option><option value="critical">حرج</option>
        </Select>
      </div>
      <div className="overflow-hidden rounded-panel border border-line bg-panel">
        {log.loading ? <Loading /> : !log.data?.items.length ? <Empty icon={ScrollText} title="لا توجد سجلات مطابقة" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="border-b border-line bg-sunken/50"><tr><Th>الوقت</Th><Th>الحدث</Th><Th>الهدف</Th><Th>المنفّذ</Th><Th>التفاصيل</Th></tr></thead>
              <tbody className="divide-y divide-line">
                {log.data.items.map((e) => (
                  <tr key={e.id}>
                    <Td className="whitespace-nowrap text-muted">{dateTime(e.created_at)}</Td>
                    <Td>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{AUDIT_ACTION_LABEL[e.action] || e.action}</span>
                        {e.severity !== "info" && <Badge tone={e.severity === "critical" ? "bad" : "warn"}>{e.severity === "critical" ? "حرج" : "تحذير"}</Badge>}
                      </div>
                      <p className="text-xs text-muted">{AUDIT_CATEGORY_LABEL[e.category] || e.category}</p>
                    </Td>
                    <Td>{e.target || "—"}</Td>
                    <Td className="text-muted">{e.actor}</Td>
                    <Td className="max-w-xs truncate text-xs text-muted">{details(e)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="mt-3 flex items-center justify-between text-sm text-muted">
        <span>{total} سجل</span>
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>السابق</Button>
          <span className="tabular-nums">{page + 1} / {pages}</span>
          <Button size="sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>التالي</Button>
        </div>
      </div>
    </>
  );
}
