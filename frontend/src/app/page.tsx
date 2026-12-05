"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useApp } from "@/lib/store";

export default function Home() {
  const { ready, session } = useApp();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    router.replace(!session ? "/login" : session.user.role === "superadmin" ? "/admin" : "/dashboard");
  }, [ready, session, router]);
  return null;
}
