import { Camera, Cctv, Cpu, HardDrive, Laptop, Monitor, Network, Plug, Printer, Radio, Router, Server, Smartphone, Thermometer, Tv, Wifi, HelpCircle } from "lucide-react";
import type { Category } from "@/lib/types";
import { cn } from "@/lib/format";

export const ICONS = {
  computer: Monitor, laptop: Laptop, server: Server, nas: HardDrive, printer: Printer, router: Router, switch: Network,
  ap: Wifi, sbc: Cpu, iot: Radio, plug: Plug, sensor: Thermometer, camera: Cctv, webcam: Camera, tv: Tv, phone: Smartphone, other: HelpCircle,
} as const;

export const ICON_LABEL: Record<keyof typeof ICONS, string> = {
  computer: "كمبيوتر مكتبي", laptop: "لابتوب", server: "خادم", nas: "وحدة تخزين NAS", printer: "طابعة", router: "راوتر", switch: "سويتش",
  ap: "نقطة وصول", sbc: "لوحة Pi", iot: "جهاز IoT", plug: "مقبس ذكي", sensor: "مستشعر", camera: "كاميرا مراقبة", webcam: "كاميرا", tv: "شاشة عرض", phone: "هاتف", other: "أخرى",
};

const DEFAULT: Record<Category, keyof typeof ICONS> = {
  computer: "computer", server: "server", printer: "printer", router: "router", switch: "switch", ap: "ap", sbc: "sbc", iot: "iot", camera: "camera", other: "other",
};

export function DeviceIcon({ category, icon, className }: { category: Category; icon?: string | null; className?: string }) {
  const Icon = ICONS[(icon as keyof typeof ICONS) || DEFAULT[category]] || ICONS[DEFAULT[category]];
  return <Icon className={cn("size-[18px]", className)} />;
}
