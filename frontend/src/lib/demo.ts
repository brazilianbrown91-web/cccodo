/**
 * Demo / Home Test Mode.
 *
 * A complete in-browser implementation of the `Api` interface: seeded company data,
 * a simulated local agent (status changes, latency jitter, new devices appearing),
 * and a simulated command queue (pending → sent → running → success/failed) with
 * realistic side effects on device status. State persists in localStorage.
 */
import type { Api, AuditQuery, DeviceQuery, RegisterInput } from "./api";
import { ApiError } from "./api";
import { ACTION_LABEL, ACTION_METHODS, PLAN_INFO } from "./labels";
import type {
  Action, AdminStats, AdminTenant, AgentStatus, Alert, AuditEntry, Branch, Category, Channel, ChannelInput,
  Command, ControlMethod, Device, DeviceInput, LiveEvent, Plan, Role, Session, Summary, Tenant, User,
} from "./types";

const KEY = "netpulse-demo-v1";
const now = () => new Date().toISOString();
const ago = (sec: number) => new Date(Date.now() - sec * 1000).toISOString();
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms + Math.random() * 150));
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

const VENDORS: Record<string, string> = {
  "B8:27:EB": "Raspberry Pi Foundation", "02:81:1A": "Xunlong (Orange Pi)", "4C:5E:0C": "MikroTik",
  "00:1B:54": "Cisco", "24:5A:4C": "Ubiquiti", "00:11:32": "Synology", "3C:2A:F4": "Brother",
  "3C:D9:2B": "HP Inc.", "F8:BC:12": "Dell", "3C:18:A0": "Lenovo", "4C:BD:8F": "Hikvision",
  "E8:94:F6": "TP-Link", "54:EE:75": "Lenovo", "00:26:AB": "Seiko Epson", "24:0A:C4": "Espressif (ESP32/ESP8266)",
  "E8:AB:FA": "Shelly (Allterco)", "3C:EF:8C": "Dahua", "B0:83:FE": "Dell", "D8:F1:5B": "Tuya Smart",
  "A0:D3:C1": "HP Inc.", "F0:18:9D": "Apple", "34:CE:00": "Xiaomi", "64:EB:8C": "Seiko Epson",
};

function vendorOf(mac: string): string | null {
  const v = VENDORS[mac.slice(0, 8).toUpperCase()];
  if (v) return v;
  return parseInt(mac.slice(0, 2), 16) & 2 ? "عنوان MAC عشوائي (خصوصية)" : null;
}

function guessCategory(vendor: string | null): Category {
  const t = (vendor || "").toLowerCase();
  if (/raspberry|orange/.test(t)) return "sbc";
  if (/brother|epson|hp inc|canon/.test(t)) return "printer";
  if (/hikvision|dahua/.test(t)) return "camera";
  if (/mikrotik|cisco|tp-link/.test(t)) return "router";
  if (/espressif|tuya|shelly|xiaomi/.test(t)) return "iot";
  if (/dell|lenovo|apple/.test(t)) return "computer";
  return "other";
}

function randomMac(prefix?: string): string {
  const p = prefix || pick(["D8:F1:5B", "A0:D3:C1", "F0:18:9D", "34:CE:00", "64:EB:8C", "DA:A1:19"]);
  const hex = () => Math.floor(Math.random() * 256).toString(16).padStart(2, "0").toUpperCase();
  return `${p}:${hex()}:${hex()}:${hex()}`;
}

interface State {
  seq: number;
  tenant: Tenant;
  users: (User & { password: string })[];
  branches: Omit<Branch, "device_count" | "online_count">[];
  devices: Device[];
  commands: (Command & { _tick?: number })[];
  alerts: Alert[];
  channels: Channel[];
  audit: AuditEntry[];
  otherTenants: AdminTenant[];
}

function seed(): State {
  let seq = 1000;
  const id = () => ++seq;
  const branches = [
    { id: 1, name: "الفرع الرئيسي", address: "الرياض — حي العليا", created_at: ago(86400 * 90) },
    { id: 2, name: "فرع جدة", address: "جدة — طريق الملك", created_at: ago(86400 * 60) },
    { id: 3, name: "المستودع", address: "الرياض — المنطقة الصناعية", created_at: ago(86400 * 45) },
  ];
  const rows: [string, string, string, Category, number, ControlMethod, boolean, string, Device["status"]][] = [
    ["راوتر الإنترنت الرئيسي", "4C:5E:0C:10:20:01", "192.168.1.1", "router", 1, "ssh", true, "غرفة الخوادم", "online"],
    ["سويتش الطابق الأول", "00:1B:54:33:12:02", "192.168.1.2", "switch", 1, "snmp", true, "غرفة الخوادم", "online"],
    ["نقطة وصول الاستقبال", "24:5A:4C:8A:11:03", "192.168.1.5", "ap", 1, "ssh", false, "الاستقبال", "online"],
    ["خادم الملفات NAS", "00:11:32:AA:BB:04", "192.168.1.10", "server", 1, "ssh", true, "غرفة الخوادم", "online"],
    ["طابعة المحاسبة", "3C:2A:F4:55:66:05", "192.168.1.40", "printer", 1, "snmp", false, "قسم المحاسبة", "warning"],
    ["طابعة الإدارة الملونة", "3C:D9:2B:77:88:06", "192.168.1.41", "printer", 1, "webhook", false, "مكتب المدير", "online"],
    ["حاسب المدير العام", "F8:BC:12:01:02:07", "192.168.1.101", "computer", 1, "ssh", false, "مكتب المدير", "online"],
    ["حاسب الاستقبال", "3C:18:A0:03:04:08", "192.168.1.102", "computer", 1, "wol", false, "الاستقبال", "offline"],
    ["Raspberry Pi — الوكيل المحلي", "B8:27:EB:12:34:09", "192.168.1.250", "sbc", 1, "ssh", true, "غرفة الخوادم", "online"],
    ["كاميرا المدخل", "4C:BD:8F:21:22:0A", "192.168.1.60", "camera", 1, "webhook", false, "المدخل الرئيسي", "online"],
    ["راوتر فرع جدة", "E8:94:F6:31:32:0B", "192.168.2.1", "router", 2, "ssh", true, "غرفة الشبكة", "online"],
    ["حاسب خدمة العملاء 1", "54:EE:75:41:42:0C", "192.168.2.20", "computer", 2, "wol", false, "صالة العملاء", "online"],
    ["حاسب خدمة العملاء 2", "54:EE:75:41:42:0D", "192.168.2.21", "computer", 2, "ssh", false, "صالة العملاء", "offline"],
    ["طابعة فرع جدة", "00:26:AB:51:52:0E", "192.168.2.40", "printer", 2, "snmp", false, "صالة العملاء", "online"],
    ["Orange Pi — شاشة العرض", "02:81:1A:61:62:0F", "192.168.2.70", "sbc", 2, "ssh", false, "الواجهة", "online"],
    ["مستشعر حرارة المستودع", "24:0A:C4:71:72:10", "192.168.3.30", "iot", 3, "webhook", true, "منطقة التخزين", "online"],
    ["مقبس ذكي — الثلاجة", "E8:AB:FA:81:82:11", "192.168.3.31", "iot", 3, "webhook", false, "منطقة التبريد", "online"],
    ["كاميرا المستودع", "3C:EF:8C:91:92:12", "192.168.3.60", "camera", 3, "webhook", false, "البوابة", "online"],
    ["حاسب أمين المستودع", "B0:83:FE:A1:A2:13", "192.168.3.20", "computer", 3, "wol", false, "مكتب المستودع", "online"],
  ];
  const devices: Device[] = rows.map(([name, mac, ip, category, b, method, critical, location, status]) => ({
    id: id(), mac, ip, hostname: null, vendor: vendorOf(mac), name, category, icon: null, location,
    branch_id: b, branch_name: branches[b - 1].name, is_registered: true, is_critical: critical, is_ignored: false,
    control_method: method,
    control_config: method === "ssh" ? { port: 22, username: "admin" } : method === "webhook"
      ? { off_url: "http://192.168.1.200/relay/0?turn=off", on_url: "http://192.168.1.200/relay/0?turn=on", delay: 5 }
      : method === "snmp" ? { community: "private", oid: "1.3.6.1.4.1.9.2.9.9.0" } : {},
    status, latency_ms: status === "offline" ? null : status === "warning" ? rand(280, 420) : rand(1, 30),
    first_seen: ago(86400 * 30), last_seen: status === "offline" ? ago(3 * 3600) : ago(20),
    last_status_change: ago(rand(600, 40000)), notes: null,
  }));
  for (const [mac, ip, host] of [["D8:F1:5B:B1:B2:14", "192.168.1.77", "tuya-plug"], ["A0:D3:C1:C1:C2:15", "192.168.1.88", "HP-LaserJet-M404"],
    ["F0:18:9D:D1:D2:16", "192.168.1.120", "MacBook-Pro"], ["DA:A1:19:E1:E2:17", "192.168.1.133", null]] as const) {
    const vendor = vendorOf(mac);
    devices.push({
      id: id(), mac, ip, hostname: host, vendor, name: null, category: guessCategory(vendor), icon: null, location: null,
      branch_id: null, branch_name: null, is_registered: false, is_critical: false, is_ignored: false, control_method: "none",
      control_config: {}, status: "online", latency_ms: rand(2, 20), first_seen: ago(rand(60, 7200)), last_seen: ago(15),
      last_status_change: null, notes: null,
    });
  }
  const offline = devices.filter((d) => d.is_registered && d.status === "offline");
  const alerts: Alert[] = [
    ...offline.map((d) => ({ id: id(), device_id: d.id, device_name: d.name, type: "device_offline", severity: (d.is_critical ? "critical" : "warning") as Alert["severity"],
      message: `الجهاز «${d.name}» غير متصل`, acknowledged: false, created_at: d.last_status_change!, resolved_at: null })),
    { id: id(), device_id: devices[4].id, device_name: devices[4].name, type: "high_latency", severity: "warning",
      message: `زمن استجابة مرتفع للجهاز «${devices[4].name}» (312ms)`, acknowledged: false, created_at: ago(1500), resolved_at: null },
  ];
  const audit: AuditEntry[] = [];
  const hist: [number, string, string, string | null, AuditEntry["severity"], string][] = [
    [86400 * 2, "auth", "login", "demo@netpulse.local", "info", "أحمد المدير"],
    [86400 * 2 - 600, "device", "device_registered", "كاميرا المستودع", "info", "أحمد المدير"],
    [86400 - 300, "command", "command_reboot", "طابعة المحاسبة", "info", "سارة الفنية"],
    [86400 - 280, "command", "command_success", "طابعة المحاسبة", "info", "النظام"],
    [40000, "device", "device_offline", "حاسب خدمة العملاء 2", "warning", "النظام"],
    [20000, "agent", "agent_online", "raspberrypi", "info", "النظام"],
    [9000, "command", "command_wol", "حاسب الاستقبال", "info", "سارة الفنية"],
    [8950, "command", "command_failed", "حاسب الاستقبال", "warning", "النظام"],
    [3 * 3600, "device", "device_offline", "حاسب الاستقبال", "warning", "النظام"],
    [3000, "device", "device_discovered", "DA:A1:19:E1:E2:17", "info", "النظام"],
    [1500, "device", "device_discovered", "F0:18:9D:D1:D2:16", "info", "النظام"],
  ];
  for (const [s, category, action, target, severity, actor] of hist.sort((a, b) => b[0] - a[0])) {
    audit.unshift({ id: id(), actor, category, action, target, severity, details: {}, created_at: ago(s) });
  }
  const commands: Command[] = [
    { id: id(), device_id: devices[4].id, device_name: devices[4].name, action: "reboot", status: "success", result: "تم تنفيذ أمر SNMP",
      requested_by_name: "سارة الفنية", created_at: ago(86400 - 300), sent_at: ago(86400 - 299), completed_at: ago(86400 - 280) },
    { id: id(), device_id: devices[7].id, device_name: devices[7].name, action: "wol", status: "failed", result: "لم يستجب الجهاز بعد إرسال Magic Packet",
      requested_by_name: "سارة الفنية", created_at: ago(9000), sent_at: ago(8999), completed_at: ago(8950) },
  ];
  const tenant: Tenant = {
    id: 1, name: "شركة الأفق للتقنية", slug: "alofuq-demo", plan: "pro", status: "active", device_limit_override: null,
    api_key_prefix: "np_live_DeMo", agent_last_seen: now(), agent_version: "1.0.0", agent_hostname: "raspberrypi (محاكاة)",
    agent_ip: "192.168.1.250", created_at: ago(86400 * 90),
  };
  const mk = (i: number, name: string, plan: Plan, status: Tenant["status"], used: number, owner: string, days: number, agentUp = true): AdminTenant => ({
    id: i, name, slug: `t${i}`, plan, status, device_limit_override: null, api_key_prefix: `np_live_${i}x`,
    agent_last_seen: agentUp ? ago(30) : ago(86400), agent_version: "1.0.0", agent_hostname: `agent-${i}`, agent_ip: null,
    created_at: ago(86400 * days), usage: { plan, used, limit: PLAN_INFO[plan].limit },
    agent: { online: agentUp, websocket: agentUp, last_seen: agentUp ? ago(30) : ago(86400), hostname: `agent-${i}`, version: "1.0.0", ip: null },
    owner_email: owner, owner_name: owner.split("@")[0], users: Math.ceil(used / 8), offline: Math.floor(used * 0.08),
    mrr: status === "active" ? PLAN_INFO[plan].price : 0,
  });
  return {
    seq, tenant, branches, devices, commands, alerts, audit,
    users: [
      { id: 1, tenant_id: 1, email: "demo@netpulse.local", full_name: "أحمد المدير", role: "owner", is_active: true, last_login: now(), created_at: ago(86400 * 90), password: "Demo1234!" },
      { id: 2, tenant_id: 1, email: "tech@netpulse.local", full_name: "سارة الفنية", role: "operator", is_active: true, last_login: ago(7200), created_at: ago(86400 * 40), password: "Demo1234!" },
      { id: 3, tenant_id: 1, email: "viewer@netpulse.local", full_name: "خالد المتابع", role: "viewer", is_active: true, last_login: null, created_at: ago(86400 * 10), password: "Demo1234!" },
    ],
    channels: [
      { id: 1, type: "telegram", name: "مجموعة الدعم الفني", config: { bot_token: "••••AbCd", chat_id: "-1001234567890" },
        events: ["device_offline", "device_online", "agent_offline"], critical_only: true, enabled: true, created_at: ago(86400 * 20) },
    ],
    otherTenants: [
      mk(2, "مجموعة النخبة الطبية", "enterprise", "active", 124, "it@nukhba-med.sa", 210),
      mk(3, "مدارس الرواد الأهلية", "pro", "active", 41, "admin@rowad.edu.sa", 150),
      mk(4, "مطاعم السنبلة", "basic", "active", 13, "owner@sunbula.sa", 95),
      mk(5, "مكتب الدقة للمحاسبة", "basic", "trial", 6, "info@diqqa.sa", 6),
      mk(6, "مصنع الخليج للبلاستيك", "pro", "active", 47, "ops@gulfplast.sa", 300, false),
      mk(7, "صيدليات الشفاء", "pro", "suspended", 22, "it@shifa.sa", 120, false),
    ],
  };
}

export class DemoApi implements Api {
  readonly mode = "demo" as const;
  private s: State;
  private handlers = new Set<(e: LiveEvent) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private userId: number;

  constructor(private role: "tenant" | "admin" = "tenant") {
    this.s = DemoApi.load();
    this.userId = role === "admin" ? 0 : 1;
  }

  static load(): State {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(KEY);
        if (raw) return JSON.parse(raw);
      } catch {
        /* corrupted: reseed */
      }
    }
    return seed();
  }

  /** Synchronous session for instant entry into demo mode. */
  static quickSession(role: "tenant" | "admin" = "tenant"): Session {
    const d = new DemoApi(role);
    d.save();
    return { token: `demo:${role}:${d.userId}`, user: d.current, tenant: role === "admin" ? null : d.s.tenant };
  }

  static reset() {
    if (typeof window !== "undefined") localStorage.removeItem(KEY);
  }

  private save() {
    if (typeof window !== "undefined") localStorage.setItem(KEY, JSON.stringify(this.s));
  }

  private id() {
    return ++this.s.seq;
  }

  private emit(e: LiveEvent) {
    this.handlers.forEach((h) => h(e));
  }

  private get current(): User {
    if (this.role === "admin") {
      return { id: 0, tenant_id: null, email: "owner@netpulse.local", full_name: "مالك المنصة", role: "superadmin",
        is_active: true, last_login: now(), created_at: ago(86400 * 365) };
    }
    const { password: _p, ...u } = this.s.users.find((x) => x.id === this.userId) || this.s.users[0];
    return u;
  }

  private guard(min: Role) {
    const rank: Record<Role, number> = { viewer: 0, operator: 1, admin: 2, owner: 3, superadmin: 4 };
    if (rank[this.current.role] < rank[min]) throw new ApiError(403, "ليست لديك صلاحية لتنفيذ هذا الإجراء");
  }

  private log(category: string, action: string, target: string | null, severity: AuditEntry["severity"] = "info", actor?: string) {
    const entry: AuditEntry = { id: this.id(), actor: actor || "النظام", category, action, target, severity, details: {}, created_at: now() };
    this.s.audit.unshift(entry);
    this.s.audit = this.s.audit.slice(0, 500);
    this.emit({ event: "audit", data: entry });
  }

  private label(d: Device) {
    return d.name || d.hostname || d.mac;
  }

  private openAlert(type: string, message: string, severity: Alert["severity"], d?: Device) {
    if (this.s.alerts.some((a) => a.type === type && a.device_id === (d?.id ?? null) && !a.resolved_at)) return;
    const a: Alert = { id: this.id(), device_id: d?.id ?? null, device_name: d ? this.label(d) : null, type, severity, message,
      acknowledged: false, created_at: now(), resolved_at: null };
    this.s.alerts.unshift(a);
    this.emit({ event: "alert", data: a });
  }

  private resolve(type: string, d?: Device) {
    for (const a of this.s.alerts) {
      if (a.type === type && a.device_id === (d?.id ?? null) && !a.resolved_at) {
        a.resolved_at = now();
        this.emit({ event: "alert", data: a });
      }
    }
  }

  private setStatus(d: Device, status: Device["status"]) {
    const old = d.status;
    if (old === status) return;
    d.status = status;
    d.last_status_change = now();
    if (status !== "offline") {
      d.last_seen = now();
      d.latency_ms = status === "warning" ? rand(270, 450) : rand(1, 30);
    } else d.latency_ms = null;
    if (d.is_registered && !d.is_ignored) {
      if (status === "offline") {
        this.log("device", "device_offline", this.label(d), d.is_critical ? "critical" : "warning");
        this.openAlert("device_offline", `الجهاز «${this.label(d)}» غير متصل`, d.is_critical ? "critical" : "warning", d);
      } else if (old === "offline" || old === "unknown") {
        this.log("device", "device_online", this.label(d));
        this.resolve("device_offline", d);
      }
      if (status === "warning") this.openAlert("high_latency", `زمن استجابة مرتفع للجهاز «${this.label(d)}» (${Math.round(d.latency_ms!)}ms)`, "warning", d);
      else if (old === "warning") this.resolve("high_latency", d);
    }
    this.emit({ event: "devices", data: [d] });
  }

  /** One simulator step: device flaps, latency jitter, new discoveries, command progress. */
  private tick = () => {
    const reg = this.s.devices.filter((d) => d.is_registered && !this.s.commands.some((c) => c.device_id === d.id && ["pending", "sent", "running"].includes(c.status)));
    for (const d of this.s.devices) {
      if (d.status !== "offline") {
        d.last_seen = now();
        if (d.status === "online") d.latency_ms = Math.max(0.6, (d.latency_ms ?? 5) + rand(-3, 3));
      }
    }
    if (Math.random() < 0.18 && reg.length) {
      const d = pick(reg);
      const r = Math.random();
      if (d.status === "online") this.setStatus(d, r < 0.5 ? "warning" : "offline");
      else if (d.status === "offline" && d.control_method !== "wol") this.setStatus(d, "online");
      else if (d.status === "warning") this.setStatus(d, "online");
    }
    if (Math.random() < 0.06 && this.s.devices.filter((d) => !d.is_registered).length < 9) this.discover();
    this.s.tenant.agent_last_seen = now();
    this.emit({ event: "agent", data: this.agent() });
    this.emit({ event: "devices", data: this.s.devices.filter((d) => d.is_registered && d.status !== "offline").slice(0, 40) });
    this.save();
  };

  private discover() {
    const mac = randomMac();
    const vendor = vendorOf(mac);
    const used = new Set(this.s.devices.map((d) => d.ip));
    let ip = "";
    do ip = `192.168.${pick([1, 1, 2, 3])}.${Math.floor(rand(100, 240))}`; while (used.has(ip));
    const d: Device = {
      id: this.id(), mac, ip, hostname: pick([null, "android-phone", "DESKTOP-7Q2K", "ESP_3A11F0", "iPhone"]), vendor, name: null,
      category: guessCategory(vendor), icon: null, location: null, branch_id: null, branch_name: null, is_registered: false,
      is_critical: false, is_ignored: false, control_method: "none", control_config: {}, status: "online", latency_ms: rand(2, 25),
      first_seen: now(), last_seen: now(), last_status_change: null, notes: null,
    };
    this.s.devices.push(d);
    this.log("device", "device_discovered", mac);
    this.emit({ event: "devices", data: [d] });
    this.emit({ event: "scan", data: { count: this.s.devices.length, created: 1, at: now() } });
    return d;
  }

  private agent(): AgentStatus {
    return { online: true, websocket: true, last_seen: this.s.tenant.agent_last_seen, hostname: this.s.tenant.agent_hostname,
      version: this.s.tenant.agent_version, ip: this.s.tenant.agent_ip };
  }

  private usage() {
    const limit = this.s.tenant.device_limit_override ?? PLAN_INFO[this.s.tenant.plan].limit;
    return { plan: this.s.tenant.plan, used: this.s.devices.filter((d) => d.is_registered).length, limit };
  }

  private dev(id: number) {
    const d = this.s.devices.find((x) => x.id === id);
    if (!d) throw new ApiError(404, "الجهاز غير موجود");
    return d;
  }

  private apply(d: Device, input: DeviceInput) {
    Object.assign(d, Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)));
    d.branch_name = this.s.branches.find((b) => b.id === d.branch_id)?.name ?? null;
  }

  private capacity() {
    const u = this.usage();
    if (u.limit !== null && u.used >= u.limit)
      throw new ApiError(402, `وصلت إلى الحد الأقصى لباقتك (${u.used} / ${u.limit} جهاز). قم بترقية الباقة لإضافة المزيد.`);
  }

  // ------------------------------------------------------------------ auth
  async login(email: string, _password: string): Promise<Session> {
    await wait(400);
    if (email.trim().toLowerCase() === "owner@netpulse.local") this.role = "admin";
    else {
      this.role = "tenant";
      this.userId = this.s.users.find((u) => u.email === email.trim().toLowerCase())?.id ?? 1;
    }
    this.log("auth", "login", this.current.email, "info", this.current.full_name);
    this.save();
    return { token: `demo:${this.role}:${this.userId}`, user: this.current, tenant: this.role === "admin" ? null : this.s.tenant };
  }

  async register(input: RegisterInput) {
    await wait(500);
    this.s = seed();
    this.s.tenant.name = input.company_name;
    this.s.tenant.plan = input.plan;
    this.s.tenant.status = "trial";
    this.s.users[0].full_name = input.full_name;
    this.s.users[0].email = input.email.toLowerCase();
    this.role = "tenant";
    this.userId = 1;
    this.save();
    return { token: "demo:tenant:1", user: this.current, tenant: this.s.tenant, api_key: "np_live_DeMo_" + Math.random().toString(36).slice(2, 14) };
  }

  setSession(token: string) {
    const [, role, uid] = token.split(":");
    this.role = role === "admin" ? "admin" : "tenant";
    this.userId = Number(uid) || 1;
  }

  async me() {
    await wait(50);
    return { user: this.current, tenant: this.role === "admin" ? null : this.s.tenant, usage: this.role === "admin" ? null : this.usage() };
  }

  // ------------------------------------------------------------------ dashboard & devices
  async summary(): Promise<Summary> {
    await wait(150);
    const reg = this.s.devices.filter((d) => d.is_registered);
    const count = (st: string) => reg.filter((d) => d.status === st).length;
    const by_category: Record<string, number> = {};
    reg.forEach((d) => (by_category[d.category] = (by_category[d.category] || 0) + 1));
    return {
      total: reg.length, online: count("online"), offline: count("offline"), warning: count("warning"), unknown: count("unknown"),
      alerts: this.s.alerts.filter((a) => !a.resolved_at && !a.acknowledged).length,
      discovered: this.s.devices.filter((d) => !d.is_registered && !d.is_ignored).length,
      commands_24h: this.s.commands.filter((c) => Date.now() - +new Date(c.created_at) < 86400000).length,
      by_category,
      branches: this.s.branches.map((b) => {
        const own = reg.filter((d) => d.branch_id === b.id);
        return { id: b.id, name: b.name, total: own.length, online: own.filter((d) => d.status !== "offline").length, offline: own.filter((d) => d.status === "offline").length };
      }),
      usage: this.usage(), agent: this.agent(), recent_events: this.s.audit.slice(0, 12),
    };
  }

  async devices(q: DeviceQuery = {}) {
    await wait(120);
    const term = q.q?.toLowerCase();
    return this.s.devices
      .filter((d) => d.is_registered)
      .filter((d) => !q.branch_id || d.branch_id === q.branch_id)
      .filter((d) => !q.category || d.category === q.category)
      .filter((d) => !q.status || d.status === q.status)
      .filter((d) => !term || [d.name, d.ip, d.mac, d.vendor, d.location, d.hostname].some((v) => v?.toLowerCase().includes(term)))
      .sort((a, b) => (a.name || "").localeCompare(b.name || "", "ar"));
  }

  async discovered() {
    await wait(120);
    return this.s.devices.filter((d) => !d.is_registered && !d.is_ignored).sort((a, b) => b.first_seen.localeCompare(a.first_seen));
  }

  async addDevice(input: DeviceInput & { mac: string; ip?: string; name: string }) {
    await wait();
    this.guard("admin");
    const mac = input.mac.toUpperCase().replace(/-/g, ":");
    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac)) throw new ApiError(400, "عنوان MAC غير صالح");
    if (this.s.devices.some((d) => d.mac === mac && d.is_registered)) throw new ApiError(409, "الجهاز مسجل مسبقاً");
    this.capacity();
    let d = this.s.devices.find((x) => x.mac === mac);
    if (!d) {
      d = { id: this.id(), mac, ip: input.ip || null, hostname: null, vendor: vendorOf(mac), name: null, category: "other", icon: null,
        location: null, branch_id: null, branch_name: null, is_registered: true, is_critical: false, is_ignored: false, control_method: "none",
        control_config: {}, status: "unknown", latency_ms: null, first_seen: now(), last_seen: null, last_status_change: null, notes: null };
      this.s.devices.push(d);
    }
    this.apply(d, input);
    d.is_registered = true;
    this.log("device", "device_registered", this.label(d), "info", this.current.full_name);
    this.emit({ event: "devices", data: [d] });
    this.save();
    setTimeout(() => this.setStatus(d!, "online"), 4000);
    return d;
  }

  async updateDevice(id: number, input: DeviceInput) {
    await wait();
    this.guard("admin");
    const d = this.dev(id);
    this.apply(d, input);
    this.log("device", "device_updated", this.label(d), "info", this.current.full_name);
    this.emit({ event: "devices", data: [d] });
    this.save();
    return d;
  }

  async registerDevice(id: number, input: DeviceInput & { name: string }) {
    await wait();
    this.guard("admin");
    const d = this.dev(id);
    if (d.is_registered) throw new ApiError(409, "الجهاز مسجل مسبقاً");
    this.capacity();
    this.apply(d, input);
    d.is_registered = true;
    d.is_ignored = false;
    this.log("device", "device_registered", this.label(d), "info", this.current.full_name);
    this.emit({ event: "devices", data: [d] });
    this.save();
    return d;
  }

  async ignoreDevice(id: number) {
    await wait();
    this.guard("admin");
    const d = this.dev(id);
    d.is_ignored = true;
    this.log("device", "device_ignored", d.mac, "info", this.current.full_name);
    this.emit({ event: "devices", data: [d] });
    this.save();
    return d;
  }

  async unregisterDevice(id: number) {
    await wait();
    this.guard("admin");
    const d = this.dev(id);
    d.is_registered = false;
    this.resolve("device_offline", d);
    this.resolve("high_latency", d);
    this.log("device", "device_unregistered", this.label(d), "warning", this.current.full_name);
    this.emit({ event: "devices", data: [d] });
    this.save();
    return d;
  }

  async deleteDevice(id: number) {
    await wait();
    this.guard("admin");
    const d = this.dev(id);
    this.s.devices = this.s.devices.filter((x) => x.id !== id);
    this.log("device", "device_deleted", this.label(d), "warning", this.current.full_name);
    this.emit({ event: "device_deleted", data: { id } });
    this.save();
  }

  async scanNow() {
    await wait(900);
    const n = 1 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n; i++) this.discover();
    this.save();
    return { sent: true };
  }

  // ------------------------------------------------------------------ commands
  async runCommand(deviceId: number, action: Action) {
    await wait();
    this.guard("operator");
    const d = this.dev(deviceId);
    if (!d.is_registered) throw new ApiError(400, "يجب تسجيل الجهاز قبل التحكم به");
    if (!ACTION_METHODS[action].includes(d.control_method))
      throw new ApiError(400, `إجراء «${ACTION_LABEL[action]}» غير مدعوم لطريقة التحكم الحالية (${d.control_method})`);
    if (action === "wol" && d.status === "online") throw new ApiError(409, "الجهاز متصل بالفعل");
    if (this.s.commands.some((c) => c.device_id === d.id && ["pending", "sent", "running"].includes(c.status)))
      throw new ApiError(409, "يوجد أمر قيد التنفيذ لهذا الجهاز");
    const cmd: Command = { id: this.id(), device_id: d.id, device_name: this.label(d), action, status: "pending", result: null,
      requested_by_name: this.current.full_name, created_at: now(), sent_at: null, completed_at: null };
    this.s.commands.unshift(cmd);
    this.log("command", `command_${action}`, this.label(d), ["shutdown", "power_cycle"].includes(action) ? "warning" : "info", this.current.full_name);
    this.save();
    this.simulateCommand(cmd, d);
    return { ...cmd };
  }

  private simulateCommand(cmd: Command, d: Device) {
    const step = (status: Command["status"], result: string | null, delay: number, then?: () => void) =>
      setTimeout(() => {
        if (["success", "failed", "expired"].includes(cmd.status)) return;
        cmd.status = status;
        if (status === "sent") cmd.sent_at = now();
        if (status === "success" || status === "failed") {
          cmd.completed_at = now();
          cmd.result = result;
          this.log("command", `command_${status}`, this.label(d), status === "success" ? "info" : "warning");
          if (status === "failed") this.openAlert("command_failed", `فشل تنفيذ «${ACTION_LABEL[cmd.action]}» على «${this.label(d)}»`, "warning", d);
        }
        this.emit({ event: "command", data: { ...cmd } });
        this.save();
        then?.();
      }, delay);
    const fails = Math.random() < 0.1;
    const results: Record<Action, string> = {
      reboot: d.control_method === "ssh" ? "تم إرسال الأمر عبر SSH (linux)" : d.control_method === "snmp" ? "تم تنفيذ أمر SNMP" : "تم إرسال طلب إعادة التشغيل للمقبس",
      shutdown: d.control_method === "ssh" ? "تم إرسال الأمر عبر SSH (linux)" : "تم تنفيذ الأمر",
      power_cycle: "تم فصل الطاقة وإعادتها",
      wol: "magic packet sent",
    };
    step("sent", null, 500, () =>
      step("running", null, 900, () =>
        step(fails ? "failed" : "success", fails ? "SSH error: Authentication failed (محاكاة)" : results[cmd.action], rand(1500, 3000), () => {
          if (fails) return;
          if (cmd.action === "shutdown") this.setStatus(d, "offline");
          if (cmd.action === "reboot" || cmd.action === "power_cycle") {
            this.setStatus(d, "offline");
            setTimeout(() => { this.setStatus(d, "online"); this.save(); }, cmd.action === "reboot" ? 8000 : 11000);
          }
          if (cmd.action === "wol") setTimeout(() => { this.setStatus(d, "online"); this.save(); }, 6000);
        }),
      ),
    );
  }

  async deviceCommands(deviceId: number) {
    await wait(80);
    return this.s.commands.filter((c) => c.device_id === deviceId).map((c) => ({ ...c }));
  }

  async commands() {
    await wait(100);
    return this.s.commands.slice(0, 100).map((c) => ({ ...c }));
  }

  async cancelCommand(id: number) {
    await wait();
    const c = this.s.commands.find((x) => x.id === id);
    if (!c) throw new ApiError(404, "الأمر غير موجود");
    if (!["pending", "sent"].includes(c.status)) throw new ApiError(409, "لا يمكن إلغاء أمر قيد التنفيذ أو منتهٍ");
    Object.assign(c, { status: "failed", completed_at: now(), result: "أُلغي بواسطة المستخدم" });
    this.emit({ event: "command", data: { ...c } });
    this.save();
    return { ...c };
  }

  // ------------------------------------------------------------------ branches
  async branches(): Promise<Branch[]> {
    await wait(80);
    return this.s.branches.map((b) => {
      const own = this.s.devices.filter((d) => d.is_registered && d.branch_id === b.id);
      return { ...b, device_count: own.length, online_count: own.filter((d) => d.status !== "offline").length };
    });
  }

  async createBranch(name: string, address?: string) {
    await wait();
    this.guard("admin");
    const b = { id: this.id(), name, address: address || null, created_at: now() };
    this.s.branches.push(b);
    this.log("user", "branch_created", name, "info", this.current.full_name);
    this.save();
    return { ...b, device_count: 0, online_count: 0 };
  }

  async updateBranch(id: number, name: string, address?: string) {
    await wait();
    this.guard("admin");
    const b = this.s.branches.find((x) => x.id === id);
    if (!b) throw new ApiError(404, "الفرع غير موجود");
    Object.assign(b, { name, address: address || null });
    this.s.devices.filter((d) => d.branch_id === id).forEach((d) => (d.branch_name = name));
    this.log("user", "branch_updated", name, "info", this.current.full_name);
    this.save();
    return { ...b, device_count: 0, online_count: 0 };
  }

  async deleteBranch(id: number) {
    await wait();
    this.guard("admin");
    const b = this.s.branches.find((x) => x.id === id);
    this.s.branches = this.s.branches.filter((x) => x.id !== id);
    this.s.devices.filter((d) => d.branch_id === id).forEach((d) => Object.assign(d, { branch_id: null, branch_name: null }));
    this.log("user", "branch_deleted", b?.name ?? null, "warning", this.current.full_name);
    this.save();
  }

  // ------------------------------------------------------------------ alerts & channels
  async alerts(active = true) {
    await wait(80);
    return this.s.alerts.filter((a) => !active || !a.resolved_at).slice(0, 200);
  }

  async ackAlert(id: number) {
    await wait();
    this.guard("operator");
    const a = this.s.alerts.find((x) => x.id === id);
    if (!a) throw new ApiError(404, "التنبيه غير موجود");
    a.acknowledged = true;
    this.log("user", "alert_acknowledged", a.message, "info", this.current.full_name);
    this.emit({ event: "alert", data: a });
    this.save();
    return a;
  }

  async channels() {
    await wait(80);
    return this.s.channels;
  }

  private mask(cfg: Record<string, string>) {
    return Object.fromEntries(Object.entries(cfg).map(([k, v]) => [k, ["bot_token", "secret"].includes(k) && v && !v.startsWith("••••") ? "••••" + v.slice(-4) : v]));
  }

  async createChannel(input: ChannelInput) {
    await wait();
    this.guard("admin");
    if (input.type === "webhook" && this.s.tenant.plan === "basic") throw new ApiError(402, "إشعارات Webhook متاحة في الباقة الاحترافية وما فوق");
    const ch: Channel = { ...input, config: this.mask(input.config), id: this.id(), created_at: now() };
    this.s.channels.push(ch);
    this.log("user", "channel_created", `${ch.type}: ${ch.name}`, "info", this.current.full_name);
    this.save();
    return ch;
  }

  async updateChannel(id: number, input: ChannelInput) {
    await wait();
    this.guard("admin");
    const ch = this.s.channels.find((c) => c.id === id);
    if (!ch) throw new ApiError(404, "قناة الإشعارات غير موجودة");
    Object.assign(ch, input, { config: this.mask(input.config) });
    this.log("user", "channel_updated", `${ch.type}: ${ch.name}`, "info", this.current.full_name);
    this.save();
    return ch;
  }

  async deleteChannel(id: number) {
    await wait();
    this.guard("admin");
    this.s.channels = this.s.channels.filter((c) => c.id !== id);
    this.save();
  }

  async testChannel(_id: number) {
    await wait(900);
    return { ok: true, info: "وضع التجربة: لم تُرسل رسالة فعلية. اربط الخادم الحقيقي لإرسال الإشعارات." };
  }

  // ------------------------------------------------------------------ audit & users & tenant
  async audit(q: AuditQuery = {}) {
    await wait(100);
    const term = q.q?.toLowerCase();
    const all = this.s.audit
      .filter((a) => !q.category || a.category === q.category)
      .filter((a) => !q.severity || a.severity === q.severity)
      .filter((a) => !term || [a.target, a.actor, a.action].some((v) => v?.toLowerCase().includes(term)));
    const off = q.offset || 0;
    return { total: all.length, items: all.slice(off, off + (q.limit || 50)) };
  }

  async users() {
    await wait(80);
    return this.s.users.map(({ password: _p, ...u }) => u);
  }

  async createUser(input: { full_name: string; email: string; password: string; role: Role }) {
    await wait();
    this.guard("admin");
    if (this.s.users.some((u) => u.email === input.email.toLowerCase())) throw new ApiError(409, "البريد الإلكتروني مسجل مسبقاً");
    const u = { id: this.id(), tenant_id: 1, email: input.email.toLowerCase(), full_name: input.full_name, role: input.role,
      is_active: true, last_login: null, created_at: now(), password: input.password };
    this.s.users.push(u);
    this.log("user", "user_created", u.email, "info", this.current.full_name);
    this.save();
    const { password: _p, ...out } = u;
    return out;
  }

  async updateUser(id: number, input: { full_name?: string; role?: Role; is_active?: boolean }) {
    await wait();
    this.guard("admin");
    const u = this.s.users.find((x) => x.id === id);
    if (!u) throw new ApiError(404, "المستخدم غير موجود");
    if (u.id === this.userId && (input.is_active === false || (input.role && input.role !== u.role)))
      throw new ApiError(400, "لا يمكنك تعطيل حسابك أو تغيير صلاحيتك");
    Object.assign(u, input);
    this.log("user", "user_updated", u.email, "info", this.current.full_name);
    this.save();
    const { password: _p, ...out } = u;
    return out;
  }

  async deleteUser(id: number) {
    await wait();
    this.guard("owner");
    if (id === this.userId) throw new ApiError(400, "لا يمكنك حذف حسابك");
    this.s.users = this.s.users.filter((u) => u.id !== id);
    this.save();
  }

  async tenant() {
    await wait(80);
    return { tenant: this.s.tenant, usage: this.usage(), agent: this.agent() };
  }

  async updateTenant(name: string) {
    await wait();
    this.guard("owner");
    this.s.tenant.name = name;
    this.save();
    return this.s.tenant;
  }

  async regenerateKey() {
    await wait(500);
    this.guard("owner");
    const key = "np_live_DeMo" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    this.s.tenant.api_key_prefix = key.slice(0, 12);
    this.log("agent", "api_key_regenerated", this.s.tenant.api_key_prefix, "warning", this.current.full_name);
    this.save();
    return { api_key: key, prefix: this.s.tenant.api_key_prefix };
  }

  // ------------------------------------------------------------------ super admin
  private demoTenantRow(): AdminTenant {
    const t = this.s.tenant;
    const reg = this.s.devices.filter((d) => d.is_registered);
    return { ...t, usage: this.usage(), agent: this.agent(), owner_email: this.s.users[0].email, owner_name: this.s.users[0].full_name,
      users: this.s.users.length, offline: reg.filter((d) => d.status === "offline").length,
      mrr: t.status === "active" ? PLAN_INFO[t.plan].price : 0 };
  }

  async adminStats(): Promise<AdminStats> {
    await wait(150);
    const all = [this.demoTenantRow(), ...this.s.otherTenants];
    const by_plan: Record<string, number> = { basic: 0, pro: 0, enterprise: 0 };
    const by_status: Record<string, number> = { trial: 0, active: 0, suspended: 0 };
    all.forEach((t) => { by_plan[t.plan]++; by_status[t.status]++; });
    const devices = all.reduce((s, t) => s + t.usage.used, 0);
    return {
      tenants: all.length, tenants_by_plan: by_plan, tenants_by_status: by_status, mrr: all.reduce((s, t) => s + t.mrr, 0),
      devices, devices_online: devices - all.reduce((s, t) => s + t.offline, 0), agents_online: all.filter((t) => t.agent.online).length,
      agents_ws: all.filter((t) => t.agent.websocket).length, dashboards_ws: 3, commands_24h: 37 + this.s.commands.length, commands_failed_24h: 2,
      active_alerts: this.s.alerts.filter((a) => !a.resolved_at).length + 5, users: all.reduce((s, t) => s + t.users, 0),
      health: { status: "ok", db: "demo (localStorage)", db_latency_ms: 0.4, uptime_seconds: Math.floor(performance.now() / 1000) + 86400 * 3, monitor_enabled: true },
    };
  }

  async adminTenants() {
    await wait(150);
    return [this.demoTenantRow(), ...this.s.otherTenants];
  }

  async adminUpdateTenant(id: number, input: { plan?: Plan; status?: Tenant["status"]; device_limit_override?: number | null; clear_override?: boolean }) {
    await wait();
    const target: Tenant | AdminTenant | undefined = id === this.s.tenant.id ? this.s.tenant : this.s.otherTenants.find((t) => t.id === id);
    if (!target) throw new ApiError(404, "الشركة غير موجودة");
    const { clear_override, ...rest } = input;
    Object.assign(target, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)));
    if (clear_override) target.device_limit_override = null;
    if (id !== this.s.tenant.id) {
      const t = target as AdminTenant;
      t.usage = { plan: t.plan, used: t.usage.used, limit: t.device_limit_override ?? PLAN_INFO[t.plan].limit };
      t.mrr = t.status === "active" ? PLAN_INFO[t.plan].price : 0;
    }
    this.log("admin", "subscription_updated", target.name, "warning", "مالك المنصة");
    this.save();
    return id === this.s.tenant.id ? this.demoTenantRow() : (target as AdminTenant);
  }

  async adminResetKey(_id: number) {
    await wait(400);
    return { api_key: "np_live_DeMo" + Math.random().toString(36).slice(2), prefix: "np_live_DeMo" };
  }

  // ------------------------------------------------------------------ realtime
  subscribe(handler: (e: LiveEvent) => void) {
    this.handlers.add(handler);
    if (!this.timer) this.timer = setInterval(this.tick, 4000);
    return () => {
      this.handlers.delete(handler);
      if (!this.handlers.size && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  onConnection(handler: (c: boolean) => void) {
    handler(true);
    return () => {};
  }
}
