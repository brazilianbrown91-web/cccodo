"use client";

import { Check, Copy, KeyRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/Shell";
import { StorageChoice } from "@/components/StorageChoice";
import { Button, Field, Input, Modal } from "@/components/ui";
import { cn } from "@/lib/format";
import { PLAN_INFO } from "@/lib/labels";
import { browserToken } from "@/components/BulkAdd";
import { BrowserApi } from "@/lib/local";
import { useApp } from "@/lib/store";
import type { Plan, Session } from "@/lib/types";

export default function RegisterPage() {
  const { api, setSession, fail } = useApp();
  const router = useRouter();
  const [form, setForm] = useState({ company_name: "", full_name: "", email: "", password: "", plan: "pro" as Plan });
  const { storage } = useApp();
  useEffect(() => {
    if (storage !== "server") return;
    const local = BrowserApi.load({ token: browserToken() });
    const owner = local.users.find((u) => u.role === "owner");
    if (local.tenant && owner) setForm((f) => ({ ...f, company_name: local.tenant!.name, full_name: owner.full_name, email: owner.email, plan: local.tenant!.plan }));
  }, [storage]);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ session: Session; key: string } | null>(null);
  const [copied, setCopied] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.register(form);
      if (!r.api_key) {
        setSession({ token: r.token, user: r.user, tenant: r.tenant });
        router.replace("/devices");
        return;
      }
      setCreated({ session: { token: r.token, user: r.user, tenant: r.tenant }, key: r.api_key || "" });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="min-h-screen px-4 py-8">
      <div className="mx-auto max-w-2xl">
        <Logo />
        <h1 className="mt-10 text-2xl font-extrabold">إنشاء حساب شركة</h1>
        <p className="mt-1 text-sm text-muted">أنشئ حساب شركتك، ثم سجّل أجهزتك بنفسك.</p>
        <div className="max-w-xl"><StorageChoice /></div>
        <form onSubmit={submit} className="mt-6 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="اسم الشركة"><Input required minLength={2} value={form.company_name} onChange={set("company_name")} /></Field>
            <Field label="اسمك الكامل"><Input required minLength={2} value={form.full_name} onChange={set("full_name")} /></Field>
            <Field label="البريد الإلكتروني"><Input type="email" dir="ltr" required value={form.email} onChange={set("email")} /></Field>
            <Field label="كلمة المرور" hint="8 أحرف على الأقل"><Input type="password" dir="ltr" required minLength={8} value={form.password} onChange={set("password")} /></Field>
          </div>
          <fieldset>
            <legend className="mb-2 text-[13px] font-semibold">الباقة</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              {(Object.keys(PLAN_INFO) as Plan[]).map((p) => (
                <label key={p} className={cn("cursor-pointer rounded-panel border p-4 transition-colors",
                  form.plan === p ? "border-accent bg-accent/5 ring-1 ring-accent" : "border-line bg-panel hover:border-muted")}>
                  <input type="radio" name="plan" value={p} checked={form.plan === p} onChange={() => setForm({ ...form, plan: p })} className="sr-only" />
                  <span className="block font-bold">{PLAN_INFO[p].name}</span>
                  <span className="mt-1 block text-2xl font-extrabold">${PLAN_INFO[p].price}<span className="text-sm font-semibold text-muted"> / شهرياً</span></span>
                  <span className="mt-2 block text-sm text-muted">{PLAN_INFO[p].limit ? `حتى ${PLAN_INFO[p].limit} جهاز` : "عدد أجهزة غير محدود"}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex items-center gap-4">
            <Button variant="primary" loading={busy}>إنشاء الحساب</Button>
            <Link href="/login" className="text-sm text-muted hover:text-ink">لديك حساب؟ سجّل الدخول</Link>
          </div>
        </form>
      </div>

      <Modal open={!!created} onClose={() => {}} title="تم إنشاء حسابك" footer={
        <Button variant="primary" onClick={() => { setSession(created!.session); router.replace("/settings#agent"); }}>متابعة إلى تثبيت الوكيل</Button>
      }>
        <div className="flex gap-3">
          <KeyRound className="mt-1 size-5 shrink-0 text-accent" />
          <div className="min-w-0 flex-1">
            <p className="text-sm leading-6">هذا مفتاح الوكيل المحلي (TENANT_API_KEY) الخاص بشركتك. انسخه الآن: لن يُعرض مرة أخرى، ويمكنك إصدار مفتاح جديد من الإعدادات.</p>
            <div className="mt-3 flex items-center gap-2 rounded-md border border-line bg-sunken p-2">
              <code className="ltr flex-1 truncate font-mono text-xs">{created?.key}</code>
              <Button size="sm" onClick={() => { navigator.clipboard.writeText(created!.key); setCopied(true); }}>
                {copied ? <Check className="size-4 text-ok" /> : <Copy className="size-4" />} {copied ? "تم النسخ" : "نسخ"}
              </Button>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
