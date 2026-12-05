"use client";

import { TerminalSquare, XCircle } from "lucide-react";
import { useState } from "react";
import { CommandProgress } from "@/components/DeviceDrawer";
import { Button, Empty, Loading, PageHeader, Segmented, Td, Th } from "@/components/ui";
import { dateTime, timeAgo } from "@/lib/format";
import { ACTION_LABEL } from "@/lib/labels";
import { useApp, useCan, useLive, useLoad } from "@/lib/store";
import type { Command } from "@/lib/types";

type Filter = "all" | "active" | "failed";

export default function CommandsPage() {
  const { api, fail, toast } = useApp();
  const canRun = useCan("operator");
  const [filter, setFilter] = useState<Filter>("all");
  const cmds = useLoad((a) => a.commands());

  useLive((e) => {
    if (e.event !== "command") return;
    cmds.setData((l) => {
      const list = l || [];
      return list.some((c) => c.id === e.data.id) ? list.map((c) => (c.id === e.data.id ? e.data : c)) : [e.data, ...list];
    });
  });

  async function cancel(c: Command) {
    try {
      await api.cancelCommand(c.id);
      toast("أُلغي الأمر");
    } catch (e) { fail(e); }
  }

  const all = cmds.data || [];
  const active = all.filter((c) => ["pending", "sent", "running"].includes(c.status));
  const day = all.filter((c) => Date.now() - new Date(c.created_at).getTime() < 86400000);
  const rows = filter === "active" ? active : filter === "failed" ? all.filter((c) => ["failed", "expired"].includes(c.status)) : all;

  return (
    <>
      <PageHeader title="مركز الأوامر" description="طابور الأوامر المرسلة إلى الوكيل المحلي وحالة تنفيذها لحظة بلحظة. لتنفيذ أمر جديد افتح الجهاز من صفحة الأجهزة." />

      <div className="mb-4 grid grid-cols-3 overflow-hidden rounded-panel border border-line bg-panel">
        {[
          ["قيد التنفيذ الآن", active.length, "text-accent"],
          ["نجحت خلال 24 ساعة", day.filter((c) => c.status === "success").length, "text-ok"],
          ["فشلت خلال 24 ساعة", day.filter((c) => ["failed", "expired"].includes(c.status)).length, "text-bad"],
        ].map(([l, v, t], i) => (
          <div key={l as string} className={`px-5 py-4 ${i ? "border-s border-line" : ""}`}>
            <p className="text-[13px] font-semibold text-muted">{l}</p>
            <p className={`mt-1 text-3xl font-extrabold tabular-nums ${t}`}>{v}</p>
          </div>
        ))}
      </div>

      <div className="mb-3">
        <Segmented<Filter> value={filter} onChange={setFilter} options={[
          { value: "all", label: "كل الأوامر" }, { value: "active", label: `الجارية (${active.length})` }, { value: "failed", label: "الفاشلة" },
        ]} />
      </div>

      <div className="overflow-hidden rounded-panel border border-line bg-panel">
        {cmds.loading ? <Loading /> : rows.length === 0 ? (
          <Empty icon={TerminalSquare} title="لا توجد أوامر">افتح أي جهاز من صفحة الأجهزة واختر إجراءً من مركز التحكم.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="border-b border-line bg-sunken/50">
                <tr><Th>الجهاز</Th><Th>الإجراء</Th><Th className="w-[34%]">الحالة</Th><Th>بواسطة</Th><Th>الوقت</Th><Th /></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((c) => (
                  <tr key={c.id}>
                    <Td className="font-semibold">{c.device_name}</Td>
                    <Td>{ACTION_LABEL[c.action]}</Td>
                    <Td><CommandProgress cmd={c} /></Td>
                    <Td className="text-muted">{c.requested_by_name || "النظام"}</Td>
                    <Td className="whitespace-nowrap text-muted" ><span title={dateTime(c.created_at)}>{timeAgo(c.created_at)}</span></Td>
                    <Td>{canRun && ["pending", "sent"].includes(c.status) && (
                      <Button size="sm" variant="ghost" onClick={() => cancel(c)}><XCircle className="size-4" /> إلغاء</Button>
                    )}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
