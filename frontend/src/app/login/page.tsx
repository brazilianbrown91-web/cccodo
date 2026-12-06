"use client";

import { Moon, Sun } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/Shell";
import { StorageChoice } from "@/components/StorageChoice";
import { Button, Field, Input } from "@/components/ui";
import { useApp } from "@/lib/store";
import type { Session } from "@/lib/types";

/** Decorative switch front panel: 24 ports cycling through states. */
function PortPanel() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1800);
    return () => clearInterval(t);
  }, []);
  const states = Array.from({ length: 24 }, (_, i) => {
    const v = (i * 7 + tick * 3) % 23;
    return v === 0 ? "offline" : v === 5 ? "warning" : v === 9 ? "unknown" : "online";
  });
  return (
    <div className="rounded-lg border border-line bg-sunken p-4" aria-hidden>
      <div className="grid grid-cols-12 gap-2">
        {states.map((s, i) => (
          <div key={i} className="flex flex-col items-center gap-1.5">
            <span className={`led h-1.5 w-full led-${s}`} />
            <span className="h-4 w-full rounded-sm border border-line bg-panel" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function LoginPage() {
  const { api, setSession, session, ready, fail, theme, toggleTheme } = useApp();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (ready && session) router.replace(session.user.role === "superadmin" ? "/admin" : "/dashboard");
  }, [ready, session, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const s = await api.login(email, password);
      setSession({ token: s.token, user: s.user, tenant: s.tenant } as Session);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <Logo />
          <button onClick={toggleTheme} className="rounded-md p-2 text-muted hover:text-ink" aria-label="تبديل المظهر">
            {theme === "dark" ? <Sun className="size-5" /> : <Moon className="size-5" />}
          </button>
        </div>
        <div className="mx-auto my-auto w-full max-w-sm py-10">
          <h1 className="text-2xl font-extrabold">تسجيل الدخول</h1>
          <p className="mt-1 text-sm text-muted">
            ادخل إلى لوحة تحكم شركتك.
          </p>
          <StorageChoice />
          <form onSubmit={submit} className="mt-6 space-y-4">
            <Field label="البريد الإلكتروني">
              <Input type="email" dir="ltr" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />
            </Field>
            <Field label="كلمة المرور">
              <Input type="password" dir="ltr" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Button variant="primary" className="w-full" loading={busy}>دخول</Button>
          </form>
          <p className="mt-5 text-sm text-muted">
            شركة جديدة؟ <Link href="/register" className="font-semibold text-accent hover:underline">سجّل شركتك الآن</Link>
          </p>

        </div>
      </div>

      <div className="relative hidden flex-col justify-center gap-8 overflow-hidden border-s border-line bg-panel px-14 lg:flex">
        <div className="max-w-lg">
          <h2 className="text-[34px] font-extrabold leading-[1.35]">كل جهاز في شبكتك،<br />منفذ واحد على لوحتك.</h2>
          <p className="mt-4 text-base leading-8 text-muted">
            وكيل صغير على Raspberry Pi داخل مكتبك يكتشف الأجهزة ويراقبها وينفّذ أوامرك عن بُعد، دون فتح أي منفذ على الراوتر.
          </p>
        </div>
        <div className="max-w-lg"><PortPanel /></div>
        <ul className="max-w-lg space-y-2 text-sm text-muted">
          <li>إعادة التشغيل والإيقاف وإعادة ضبط الطاقة وتشغيل الأجهزة عبر Wake-on-LAN</li>
          <li>تنبيهات فورية على تيليجرام والبريد عند انقطاع جهاز حرج</li>
          <li>سجل كامل لكل عملية ولكل انقطاع</li>
        </ul>
      </div>
    </div>
  );
}
