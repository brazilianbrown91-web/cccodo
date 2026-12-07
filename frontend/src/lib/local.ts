/**
 * Browser storage mode.
 *
 * Lets the hosted dashboard (GitHub Pages) work with no server: the company, branches,
 * team and devices (added by MAC address) are stored in this browser's localStorage.
 * There is no simulated data. Live monitoring and remote commands need the local agent
 * and the NetPulse server; in this mode they explain that instead of pretending.
 */
import type { Api, AuditQuery, DeviceQuery, RegisterInput } from "./api";
import { ApiError } from "./api";
import { PLAN_INFO } from "./labels";
import type {
  Action, AdminStats, AdminTenant, AgentStatus, Alert, AuditEntry, Branch, Category, Channel, ChannelInput,
  Command, Device, DeviceInput, LiveEvent, Plan, Role, Session, Summary, Tenant, User,
} from "./types";

const LEGACY_KEY = "netpulse-browser-v1";
const INDEX_KEY = "netpulse-browser-index";
const KEY = (tid: number) => `netpulse-browser-v1:${tid}`;
const ADMIN_EMAIL = "owner@netpulse.local";
const ADMIN_PASSWORD = "ChangeMe123!";
const NEEDS_SERVER = "هذه الميزة تحتاج الخادم والوكيل المحلي. أنت الآن في وضع الحفظ داخل المتصفح: يمكنك تسجيل الأجهزة وتنظيمها فقط.";
const now = () => new Date().toISOString();
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));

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

/** Accepts AA:BB:CC:DD:EE:FF, aa-bb-cc-dd-ee-ff, AABB.CCDD.EEFF or AABBCCDDEEFF. */
export function normalizeMac(raw: string): string {
  const hex = raw.toUpperCase().replace(/[^0-9A-F]/g, "");
  if (hex.length !== 12) throw new ApiError(400, `عنوان MAC غير صالح: ${raw}`);
  return hex.match(/../g)!.join(":");
}

async function hash(password: string): Promise<string> {
  const data = new TextEncoder().encode("netpulse:" + password);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

interface State {
  version: 1;
  seq: number;
  tenant: Tenant | null;
  users: (User & { password: string })[];
  branches: Omit<Branch, "device_count" | "online_count">[];
  devices: Device[];
  commands: Command[];
  alerts: Alert[];
  channels: Channel[];
  audit: AuditEntry[];
}

const empty = (): State => ({ version: 1, seq: 0, tenant: null, users: [], branches: [], devices: [], commands: [], alerts: [], channels: [], audit: [] });

/** Every company registered in this browser: each one's data lives under its own key. */
interface Index { seq: number; tenants: number[] }

function readIndex(): Index {
  if (typeof window === "undefined") return { seq: 0, tenants: [] };
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* rebuild below */
  }
  // Migrate the single-company format used before multi-company support.
  const legacy = localStorage.getItem(LEGACY_KEY);
  const idx: Index = { seq: 0, tenants: [] };
  if (legacy) {
    try {
      const st = { ...empty(), ...JSON.parse(legacy) } as State;
      if (st.tenant) {
        st.tenant.id = 1;
        localStorage.setItem(KEY(1), JSON.stringify(st));
        idx.seq = 1;
        idx.tenants = [1];
      }
    } catch {
      /* unreadable legacy data is dropped */
    }
    localStorage.removeItem(LEGACY_KEY);
  }
  localStorage.setItem(INDEX_KEY, JSON.stringify(idx));
  return idx;
}

function writeIndex(idx: Index) {
  localStorage.setItem(INDEX_KEY, JSON.stringify(idx));
}

function loadTenant(tid: number): State {
  if (typeof window === "undefined" || !tid) return empty();
  readIndex(); // runs the one-time migration of older data first
  try {
    const raw = localStorage.getItem(KEY(tid));
    if (raw) return { ...empty(), ...JSON.parse(raw) };
  } catch {
    /* unreadable: start empty */
  }
  return empty();
}

function allTenants(): State[] {
  return readIndex().tenants.map(loadTenant).filter((st) => st.tenant);
}

export class BrowserApi implements Api {
  readonly storage = "browser" as const;
  private s: State;
  private handlers = new Set<(e: LiveEvent) => void>();
  private role: "tenant" | "admin" = "tenant";
  private userId = 0;
  private tid = 0;

  /** Token format: browser:tenant:<companyId>:<userId> or browser:admin:0. */
  constructor(token?: string | null) {
    if (token) {
      const [, role, a, b] = token.split(":");
      this.role = role === "admin" ? "admin" : "tenant";
      if (this.role === "tenant") {
        this.tid = b === undefined ? 1 : Number(a) || 0; // older tokens had no company id
        this.userId = Number(b === undefined ? a : b) || 0;
      }
    }
    this.s = loadTenant(this.tid);
  }

  /** Data of the company a browser session belongs to (or of the company whose user has this email). */
  static load(opts: { token?: string | null; email?: string } = {}): State {
    if (opts.email) {
      const e = opts.email.toLowerCase();
      const hit = allTenants().find((st) => st.users.some((u) => u.email === e));
      if (hit) return hit;
    }
    return new BrowserApi(opts.token).s;
  }

  /** Full backup of every company in this browser, as a JSON string. */
  static exportData(): string {
    const idx = readIndex();
    return JSON.stringify({ version: 2, index: idx, tenants: Object.fromEntries(idx.tenants.map((t) => [t, loadTenant(t)])) }, null, 2);
  }

  /** Restore a backup made with exportData() (also accepts the older single-company format). */
  static importData(json: string) {
    const data = JSON.parse(json);
    if (data?.version === 2 && data.index && data.tenants) {
      for (const t of readIndex().tenants) localStorage.removeItem(KEY(t));
      for (const [t, st] of Object.entries(data.tenants)) localStorage.setItem(KEY(Number(t)), JSON.stringify(st));
      writeIndex(data.index);
      return;
    }
    if (data?.version === 1 && Array.isArray(data.devices) && data.tenant) {
      const idx = readIndex();
      const tid = ++idx.seq;
      data.tenant.id = tid;
      localStorage.setItem(KEY(tid), JSON.stringify({ ...empty(), ...data }));
      idx.tenants.push(tid);
      writeIndex(idx);
      return;
    }
    throw new Error("ملف النسخة الاحتياطية غير صالح");
  }

  private save() {
    if (typeof window !== "undefined" && this.tid) localStorage.setItem(KEY(this.tid), JSON.stringify(this.s));
  }

  private id() {
    return ++this.s.seq;
  }

  private emit(e: LiveEvent) {
    this.handlers.forEach((h) => h(e));
  }

  private get t(): Tenant {
    if (!this.s.tenant) throw new ApiError(401, "لا يوجد حساب شركة في هذا المتصفح. سجّل شركتك أولاً.");
    return this.s.tenant;
  }

  private get current(): User {
    if (this.role === "admin") {
      return { id: 0, tenant_id: null, email: ADMIN_EMAIL, full_name: "مالك المنصة", role: "superadmin",
        is_active: true, last_login: now(), created_at: this.s.tenant?.created_at || now() };
    }
    const u = this.s.users.find((x) => x.id === this.userId);
    if (!u) throw new ApiError(401, "انتهت الجلسة، سجّل الدخول من جديد");
    const { password: _p, ...rest } = u;
    return rest;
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

  private resolve(type: string, d?: Device) {
    for (const a of this.s.alerts) {
      if (a.type === type && a.device_id === (d?.id ?? null) && !a.resolved_at) {
        a.resolved_at = now();
        this.emit({ event: "alert", data: a });
      }
    }
  }

  private agent(): AgentStatus {
    return { online: false, websocket: false, last_seen: null, hostname: null, version: null, ip: null };
  }

  private usage() {
    const t = this.t;
    const limit = t.device_limit_override ?? PLAN_INFO[t.plan].limit;
    return { plan: t.plan, used: this.s.devices.filter((d) => d.is_registered).length, limit };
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
      throw new ApiError(402, `وصلت إلى الحد الأقصى لباقتك (${u.used} / ${u.limit} جهاز).`);
  }

  // ------------------------------------------------------------------ auth
  async login(email: string, password: string): Promise<Session> {
    await wait(200);
    const e = email.trim().toLowerCase();
    if (e === ADMIN_EMAIL) {
      if (password !== ADMIN_PASSWORD) throw new ApiError(401, "البريد الإلكتروني أو كلمة المرور غير صحيحة");
      this.role = "admin";
      this.userId = 0;
      return { token: "browser:admin:0", user: this.current, tenant: null };
    }
    const companies = allTenants();
    const st = companies.find((x) => x.users.some((u) => u.email === e));
    const u = st?.users.find((x) => x.email === e);
    if (!st || !u || u.password !== (await hash(password))) {
      throw new ApiError(401, companies.length ? "البريد الإلكتروني أو كلمة المرور غير صحيحة"
        : "لا يوجد حساب في هذا المتصفح بعد. اضغط «سجّل شركتك الآن» لإنشاء حسابك.");
    }
    if (st.tenant!.status === "suspended") throw new ApiError(402, "اشتراك شركتك موقوف. تواصل مع مالك المنصة.");
    this.s = st;
    this.tid = st.tenant!.id;
    if (!u.is_active) throw new ApiError(403, "هذا الحساب معطّل");
    this.role = "tenant";
    this.userId = u.id;
    u.last_login = now();
    this.log("auth", "login", u.email, "info", u.full_name);
    this.save();
    return { token: `browser:tenant:${this.tid}:${u.id}`, user: this.current, tenant: this.s.tenant };
  }

  async register(input: RegisterInput) {
    await wait(200);
    const email = input.email.trim().toLowerCase();
    if (email === ADMIN_EMAIL || allTenants().some((st) => st.users.some((u) => u.email === email)))
      throw new ApiError(409, "البريد الإلكتروني مسجل مسبقاً. سجّل الدخول به أو استخدم بريداً آخر.");
    const idx = readIndex();
    this.tid = ++idx.seq;
    idx.tenants.push(this.tid);
    writeIndex(idx);
    this.s = empty();
    const created = now();
    this.s.tenant = {
      id: this.tid, name: input.company_name, slug: "browser", plan: input.plan, status: "active", device_limit_override: null,
      api_key_prefix: "", agent_last_seen: null, agent_version: null, agent_hostname: null, agent_ip: null, created_at: created,
    };
    const u = { id: this.id(), tenant_id: this.tid, email, full_name: input.full_name, role: "owner" as Role,
      is_active: true, last_login: created, created_at: created, password: await hash(input.password) };
    this.s.users.push(u);
    this.s.branches.push({ id: this.id(), name: "الفرع الرئيسي", address: null, created_at: created });
    this.role = "tenant";
    this.userId = u.id;
    this.log("auth", "tenant_registered", input.company_name, "info", input.full_name);
    this.save();
    return { token: `browser:tenant:${this.tid}:${u.id}`, user: this.current, tenant: this.s.tenant };
  }

  async me() {
    await wait(20);
    return { user: this.current, tenant: this.role === "admin" ? null : this.t, usage: this.role === "admin" ? null : this.usage() };
  }

  // ------------------------------------------------------------------ dashboard & devices
  async summary(): Promise<Summary> {
    await wait();
    const reg = this.s.devices.filter((d) => d.is_registered);
    const count = (st: string) => reg.filter((d) => d.status === st).length;
    const by_category: Record<string, number> = {};
    reg.forEach((d) => (by_category[d.category] = (by_category[d.category] || 0) + 1));
    return {
      total: reg.length, online: count("online"), offline: count("offline"), warning: count("warning"), unknown: count("unknown"),
      alerts: this.s.alerts.filter((a) => !a.resolved_at && !a.acknowledged).length,
      discovered: 0, commands_24h: 0, by_category,
      branches: this.s.branches.map((b) => {
        const own = reg.filter((d) => d.branch_id === b.id);
        return { id: b.id, name: b.name, total: own.length, online: own.filter((d) => d.status === "online").length, offline: own.filter((d) => d.status === "offline").length };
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
    const mac = normalizeMac(input.mac);
    if (input.ip && !/^(\d{1,3}\.){3}\d{1,3}$/.test(input.ip.trim())) throw new ApiError(400, "عنوان IP غير صالح");
    const existing = this.s.devices.find((d) => d.mac === mac);
    if (existing?.is_registered) throw new ApiError(409, `الجهاز ${mac} مسجل مسبقاً باسم «${this.label(existing)}»`);
    // A device that was unregistered earlier is hidden, not gone: drop it and add it again.
    if (existing) this.s.devices = this.s.devices.filter((d) => d.id !== existing.id);
    this.capacity();
    const vendor = vendorOf(mac);
    const d: Device = {
      id: this.id(), mac, ip: input.ip?.trim() || null, hostname: null, vendor, name: null, category: guessCategory(vendor), icon: null,
      location: null, branch_id: null, branch_name: null, is_registered: true, is_critical: false, is_ignored: false, control_method: "none",
      control_config: {}, status: "unknown", latency_ms: null, first_seen: now(), last_seen: null, last_status_change: null, notes: null,
    };
    const { mac: _m, ip: _i, ...rest } = input;
    this.apply(d, rest as DeviceInput);
    this.s.devices.push(d);
    this.log("device", "device_registered", this.label(d), "info", this.current.full_name);
    this.emit({ event: "devices", data: [d] });
    this.save();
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
    // Browser mode has no list of discovered devices to return it to, so unregistering removes it.
    const d = this.dev(id);
    await this.deleteDevice(id);
    return { ...d, is_registered: false };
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

  async scanNow(): Promise<{ sent: boolean }> {
    throw new ApiError(400, NEEDS_SERVER);
  }

  // ------------------------------------------------------------------ commands
  async runCommand(_deviceId: number, _action: Action): Promise<Command> {
    throw new ApiError(400, NEEDS_SERVER);
  }

  async deviceCommands(deviceId: number) {
    await wait(80);
    return this.s.commands.filter((c) => c.device_id === deviceId).map((c) => ({ ...c }));
  }

  async commands() {
    await wait(100);
    return this.s.commands.slice(0, 100).map((c) => ({ ...c }));
  }

  async cancelCommand(_id: number): Promise<Command> {
    throw new ApiError(400, NEEDS_SERVER);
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
    if (input.type === "webhook" && this.t.plan === "basic") throw new ApiError(402, "إشعارات Webhook متاحة في الباقة الاحترافية وما فوق");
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
    await wait();
    return { ok: false, info: "إرسال الإشعارات يحتاج الخادم. القناة محفوظة وستعمل عند ربط الخادم." };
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
    const email = input.email.trim().toLowerCase();
    if (email === ADMIN_EMAIL || allTenants().some((st) => st.users.some((x) => x.email === email))) throw new ApiError(409, "البريد الإلكتروني مسجل مسبقاً");
    const u = { id: this.id(), tenant_id: this.tid, email: input.email.toLowerCase(), full_name: input.full_name, role: input.role,
      is_active: true, last_login: null, created_at: now(), password: await hash(input.password) };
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
    await wait();
    return { tenant: this.t, usage: this.usage(), agent: this.agent() };
  }

  async updateTenant(name: string) {
    await wait();
    this.guard("owner");
    this.t.name = name;
    this.save();
    return this.t;
  }

  async regenerateKey(): Promise<{ api_key: string; prefix: string }> {
    throw new ApiError(400, NEEDS_SERVER);
  }

  // ------------------------------------------------------------------ super admin (every company in this browser)
  private static row(st: State): AdminTenant {
    const t = st.tenant!;
    const owner = st.users.find((u) => u.role === "owner") || st.users[0];
    const reg = st.devices.filter((d) => d.is_registered);
    const limit = t.device_limit_override ?? PLAN_INFO[t.plan].limit;
    return { ...t, usage: { plan: t.plan, used: reg.length, limit },
      agent: { online: false, websocket: false, last_seen: null, hostname: null, version: null, ip: null },
      owner_email: owner?.email || "", owner_name: owner?.full_name || "",
      users: st.users.length, offline: reg.filter((d) => d.status === "offline").length,
      mrr: t.status === "active" ? PLAN_INFO[t.plan].price : 0 };
  }

  private adminOnly() {
    if (this.role !== "admin") throw new ApiError(403, "هذه الصفحة لمالك المنصة فقط");
  }

  async adminStats(): Promise<AdminStats> {
    await wait();
    this.adminOnly();
    const companies = allTenants();
    const all = companies.map(BrowserApi.row);
    const by_plan: Record<string, number> = { basic: 0, pro: 0, enterprise: 0 };
    const by_status: Record<string, number> = { trial: 0, active: 0, suspended: 0 };
    all.forEach((t) => { by_plan[t.plan]++; by_status[t.status]++; });
    const devices = all.reduce((n, t) => n + t.usage.used, 0);
    return {
      tenants: all.length, tenants_by_plan: by_plan, tenants_by_status: by_status, mrr: all.reduce((n, t) => n + t.mrr, 0),
      devices, devices_online: 0, agents_online: 0, agents_ws: 0, dashboards_ws: 0, commands_24h: 0, commands_failed_24h: 0,
      active_alerts: companies.reduce((n, st) => n + st.alerts.filter((a) => !a.resolved_at).length, 0),
      users: all.reduce((n, t) => n + t.users, 0),
      health: { status: "ok", db: "browser (localStorage)", db_latency_ms: 0, uptime_seconds: Math.floor(performance.now() / 1000), monitor_enabled: false },
    };
  }

  async adminTenants() {
    await wait();
    this.adminOnly();
    return allTenants().map(BrowserApi.row).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async adminUpdateTenant(id: number, input: { plan?: Plan; status?: Tenant["status"]; device_limit_override?: number | null; clear_override?: boolean }) {
    await wait();
    this.adminOnly();
    const st = loadTenant(id);
    if (!st.tenant) throw new ApiError(404, "الشركة غير موجودة");
    const { clear_override, ...rest } = input;
    Object.assign(st.tenant, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)));
    if (clear_override) st.tenant.device_limit_override = null;
    localStorage.setItem(KEY(id), JSON.stringify(st));
    return BrowserApi.row(st);
  }

  async adminDeleteTenant(id: number) {
    await wait();
    this.adminOnly();
    const idx = readIndex();
    if (!idx.tenants.includes(id)) throw new ApiError(404, "الشركة غير موجودة");
    idx.tenants = idx.tenants.filter((t) => t !== id);
    writeIndex(idx);
    localStorage.removeItem(KEY(id));
  }

  async adminResetKey(_id: number): Promise<{ api_key: string; prefix: string }> {
    throw new ApiError(400, NEEDS_SERVER);
  }

  // ------------------------------------------------------------------ realtime (same-tab events only)
  subscribe(handler: (e: LiveEvent) => void) {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }
}
