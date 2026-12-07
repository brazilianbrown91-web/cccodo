import type {
  Action, AdminStats, AdminTenant, Alert, AuditEntry, Branch, Channel, ChannelInput, Command, Device,
  DeviceInput, LiveEvent, Plan, Role, Session, Summary, Tenant, Usage, User, AgentStatus,
} from "./types";

export interface DeviceQuery {
  branch_id?: number;
  category?: string;
  status?: string;
  q?: string;
}

export interface AuditQuery {
  category?: string;
  severity?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface RegisterInput {
  company_name: string;
  full_name: string;
  email: string;
  password: string;
  plan: Plan;
}

/** Where the data lives: the NetPulse server, or this browser's storage (no server needed). */
export type Storage = "server" | "browser";

/** Everything the UI needs. Implemented by HttpApi (server) and BrowserApi (lib/local.ts). */
export interface Api {
  readonly storage: Storage;
  login(email: string, password: string): Promise<Session>;
  register(input: RegisterInput): Promise<Session & { api_key?: string }>;
  me(): Promise<{ user: User; tenant: Tenant | null; usage: Usage | null }>;

  summary(): Promise<Summary>;
  devices(q?: DeviceQuery): Promise<Device[]>;
  discovered(): Promise<Device[]>;
  addDevice(input: DeviceInput & { mac: string; ip?: string; name: string }): Promise<Device>;
  updateDevice(id: number, input: DeviceInput): Promise<Device>;
  registerDevice(id: number, input: DeviceInput & { name: string }): Promise<Device>;
  ignoreDevice(id: number): Promise<Device>;
  unregisterDevice(id: number): Promise<Device>;
  deleteDevice(id: number): Promise<void>;
  scanNow(): Promise<{ sent: boolean }>;

  runCommand(deviceId: number, action: Action): Promise<Command>;
  deviceCommands(deviceId: number): Promise<Command[]>;
  commands(): Promise<Command[]>;
  cancelCommand(id: number): Promise<Command>;

  branches(): Promise<Branch[]>;
  createBranch(name: string, address?: string): Promise<Branch>;
  updateBranch(id: number, name: string, address?: string): Promise<Branch>;
  deleteBranch(id: number): Promise<void>;

  alerts(active?: boolean): Promise<Alert[]>;
  ackAlert(id: number): Promise<Alert>;
  channels(): Promise<Channel[]>;
  createChannel(input: ChannelInput): Promise<Channel>;
  updateChannel(id: number, input: ChannelInput): Promise<Channel>;
  deleteChannel(id: number): Promise<void>;
  testChannel(id: number): Promise<{ ok: boolean; info: string }>;

  audit(q?: AuditQuery): Promise<{ total: number; items: AuditEntry[] }>;

  users(): Promise<User[]>;
  createUser(input: { full_name: string; email: string; password: string; role: Role }): Promise<User>;
  updateUser(id: number, input: { full_name?: string; role?: Role; is_active?: boolean }): Promise<User>;
  deleteUser(id: number): Promise<void>;

  tenant(): Promise<{ tenant: Tenant; usage: Usage; agent: AgentStatus }>;
  updateTenant(name: string): Promise<Tenant>;
  regenerateKey(): Promise<{ api_key: string; prefix: string }>;

  adminStats(): Promise<AdminStats>;
  adminTenants(): Promise<AdminTenant[]>;
  adminUpdateTenant(id: number, input: { plan?: Plan; status?: Tenant["status"]; device_limit_override?: number | null; clear_override?: boolean }): Promise<AdminTenant>;
  adminResetKey(id: number): Promise<{ api_key: string; prefix: string }>;
  adminDeleteTenant(id: number): Promise<void>;

  /** Live events over the dashboard WebSocket. Returns an unsubscribe function. */
  subscribe(handler: (e: LiveEvent) => void): () => void;
  /** Connection state of the live channel. */
  onConnection?(handler: (connected: boolean) => void): () => void;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");

function qs(params: object = {}): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return entries.length ? "?" + new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString() : "";
}

/** Default storage for this build: GitHub Pages uses "browser" so it works without installing anything. */
export const DEFAULT_STORAGE: Storage = process.env.NEXT_PUBLIC_DEFAULT_STORAGE === "browser" ? "browser" : "server";

/** True when the NetPulse server answers on API_URL (quick check, never throws). */
export async function probeServer(timeoutMs = 1500): Promise<boolean> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(API_URL + "/api/health", { signal: ctrl.signal, cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

export class HttpApi implements Api {
  readonly storage = "server" as const;
  private ws: WebSocket | null = null;
  private handlers = new Set<(e: LiveEvent) => void>();
  private connHandlers = new Set<(c: boolean) => void>();
  private retry = 1000;
  private closed = false;

  constructor(private token: string | null, private onUnauthorized?: () => void) {}

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(API_URL + path, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, "تعذر الاتصال بالخادم على " + API_URL + ". شغّل الخادم على جهازك، أو اختر «في هذا المتصفح» من صفحة الدخول لتعمل بدون خادم.");
    }
    if (res.status === 204) return undefined as T;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && this.token) this.onUnauthorized?.();
      const detail = Array.isArray(data.detail)
        ? data.detail.map((d: { msg: string }) => d.msg).join("، ")
        : data.detail || `خطأ ${res.status}`;
      throw new ApiError(res.status, detail);
    }
    return data as T;
  }

  login = (email: string, password: string) => this.req<Session>("POST", "/api/auth/login", { email, password });
  register = (input: RegisterInput) => this.req<Session & { api_key?: string }>("POST", "/api/auth/register", input);
  me = () => this.req<{ user: User; tenant: Tenant | null; usage: Usage | null }>("GET", "/api/auth/me");

  summary = () => this.req<Summary>("GET", "/api/dashboard/summary");
  devices = (q: DeviceQuery = {}) => this.req<Device[]>("GET", "/api/devices" + qs({ ...q, registered: true }));
  discovered = () => this.req<Device[]>("GET", "/api/devices?registered=false");
  addDevice = (input: DeviceInput & { mac: string; ip?: string; name: string }) => this.req<Device>("POST", "/api/devices", input);
  updateDevice = (id: number, input: DeviceInput) => this.req<Device>("PATCH", `/api/devices/${id}`, input);
  registerDevice = (id: number, input: DeviceInput & { name: string }) => this.req<Device>("POST", `/api/devices/${id}/register`, input);
  ignoreDevice = (id: number) => this.req<Device>("POST", `/api/devices/${id}/ignore`);
  unregisterDevice = (id: number) => this.req<Device>("POST", `/api/devices/${id}/unregister`);
  deleteDevice = (id: number) => this.req<void>("DELETE", `/api/devices/${id}`);
  scanNow = () => this.req<{ sent: boolean }>("POST", "/api/agent/scan-now");

  runCommand = (deviceId: number, action: Action) => this.req<Command>("POST", `/api/devices/${deviceId}/commands`, { action });
  deviceCommands = (deviceId: number) => this.req<Command[]>("GET", `/api/devices/${deviceId}/commands`);
  commands = () => this.req<Command[]>("GET", "/api/commands?limit=100");
  cancelCommand = (id: number) => this.req<Command>("POST", `/api/commands/${id}/cancel`);

  branches = () => this.req<Branch[]>("GET", "/api/branches");
  createBranch = (name: string, address?: string) => this.req<Branch>("POST", "/api/branches", { name, address });
  updateBranch = (id: number, name: string, address?: string) => this.req<Branch>("PATCH", `/api/branches/${id}`, { name, address });
  deleteBranch = (id: number) => this.req<void>("DELETE", `/api/branches/${id}`);

  alerts = (active = true) => this.req<Alert[]>("GET", `/api/alerts?active=${active}`);
  ackAlert = (id: number) => this.req<Alert>("POST", `/api/alerts/${id}/ack`);
  channels = () => this.req<Channel[]>("GET", "/api/alerts/channels");
  createChannel = (input: ChannelInput) => this.req<Channel>("POST", "/api/alerts/channels", input);
  updateChannel = (id: number, input: ChannelInput) => this.req<Channel>("PATCH", `/api/alerts/channels/${id}`, input);
  deleteChannel = (id: number) => this.req<void>("DELETE", `/api/alerts/channels/${id}`);
  testChannel = (id: number) => this.req<{ ok: boolean; info: string }>("POST", `/api/alerts/channels/${id}/test`);

  audit = (q: AuditQuery = {}) => this.req<{ total: number; items: AuditEntry[] }>("GET", "/api/audit" + qs(q));

  users = () => this.req<User[]>("GET", "/api/users");
  createUser = (input: { full_name: string; email: string; password: string; role: Role }) => this.req<User>("POST", "/api/users", input);
  updateUser = (id: number, input: { full_name?: string; role?: Role; is_active?: boolean }) => this.req<User>("PATCH", `/api/users/${id}`, input);
  deleteUser = (id: number) => this.req<void>("DELETE", `/api/users/${id}`);

  tenant = () => this.req<{ tenant: Tenant; usage: Usage; agent: AgentStatus }>("GET", "/api/tenant");
  updateTenant = (name: string) => this.req<Tenant>("PATCH", "/api/tenant", { name });
  regenerateKey = () => this.req<{ api_key: string; prefix: string }>("POST", "/api/tenant/api-key");

  adminStats = () => this.req<AdminStats>("GET", "/api/admin/stats");
  adminTenants = () => this.req<AdminTenant[]>("GET", "/api/admin/tenants");
  adminUpdateTenant = (id: number, input: object) => this.req<AdminTenant>("PATCH", `/api/admin/tenants/${id}`, input);
  adminDeleteTenant = (id: number) => this.req<void>("DELETE", `/api/admin/tenants/${id}`);
  adminResetKey = (id: number) => this.req<{ api_key: string; prefix: string }>("POST", `/api/admin/tenants/${id}/api-key`);

  // ---- realtime ----
  private connect() {
    if (!API_URL || !this.token || this.ws || this.closed) return;
    const url = API_URL.replace(/^http/, "ws") + "/ws/dashboard?token=" + encodeURIComponent(this.token);
    const ws = new WebSocket(url);
    this.ws = ws;
    let ping: ReturnType<typeof setInterval> | undefined;
    ws.onopen = () => {
      this.retry = 1000;
      this.connHandlers.forEach((h) => h(true));
      ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send("ping"), 25000);
    };
    ws.onmessage = (m) => {
      try {
        const evt = JSON.parse(m.data);
        if (evt.event && evt.event !== "pong") this.handlers.forEach((h) => h(evt));
      } catch {
        /* ignore malformed */
      }
    };
    ws.onclose = (e) => {
      clearInterval(ping);
      this.ws = null;
      this.connHandlers.forEach((h) => h(false));
      if (e.code === 4401) return this.onUnauthorized?.();
      if (!this.closed && this.handlers.size) {
        setTimeout(() => this.connect(), this.retry);
        this.retry = Math.min(this.retry * 2, 30000);
      }
    };
  }

  subscribe(handler: (e: LiveEvent) => void) {
    this.handlers.add(handler);
    this.connect();
    return () => {
      this.handlers.delete(handler);
    };
  }

  onConnection(handler: (c: boolean) => void) {
    this.connHandlers.add(handler);
    handler(this.ws?.readyState === WebSocket.OPEN);
    return () => {
      this.connHandlers.delete(handler);
    };
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }
}
