export type DeviceStatus = "online" | "offline" | "warning" | "unknown";
export type Category = "computer" | "server" | "printer" | "router" | "switch" | "sbc" | "iot" | "camera" | "ap" | "other";
export type ControlMethod = "none" | "ssh" | "snmp" | "wol" | "webhook";
export type Action = "reboot" | "shutdown" | "power_cycle" | "wol";
export type CommandStatus = "pending" | "sent" | "running" | "success" | "failed" | "expired";
export type Role = "superadmin" | "owner" | "admin" | "operator" | "viewer";
export type Plan = "basic" | "pro" | "enterprise";

export interface User {
  id: number;
  tenant_id: number | null;
  email: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  last_login: string | null;
  created_at: string;
}

export interface Tenant {
  id: number;
  name: string;
  slug: string;
  plan: Plan;
  status: "trial" | "active" | "suspended";
  device_limit_override: number | null;
  api_key_prefix: string;
  agent_last_seen: string | null;
  agent_version: string | null;
  agent_hostname: string | null;
  agent_ip: string | null;
  created_at: string;
}

export interface Usage { plan: Plan; used: number; limit: number | null }

export interface AgentStatus {
  online: boolean;
  websocket: boolean;
  last_seen: string | null;
  hostname: string | null;
  version: string | null;
  ip: string | null;
}

export interface Branch {
  id: number;
  name: string;
  address: string | null;
  created_at: string;
  device_count: number;
  online_count: number;
}

export interface Device {
  id: number;
  mac: string;
  ip: string | null;
  hostname: string | null;
  vendor: string | null;
  name: string | null;
  category: Category;
  icon: string | null;
  location: string | null;
  branch_id: number | null;
  branch_name: string | null;
  is_registered: boolean;
  is_critical: boolean;
  is_ignored: boolean;
  control_method: ControlMethod;
  control_config: Record<string, unknown>;
  status: DeviceStatus;
  latency_ms: number | null;
  first_seen: string;
  last_seen: string | null;
  last_status_change: string | null;
  notes: string | null;
}

export interface DeviceInput {
  name?: string;
  category?: Category;
  icon?: string | null;
  location?: string | null;
  branch_id?: number | null;
  control_method?: ControlMethod;
  control_config?: Record<string, unknown>;
  is_critical?: boolean;
  notes?: string | null;
}

export interface Command {
  id: number;
  device_id: number;
  device_name: string | null;
  action: Action;
  status: CommandStatus;
  result: string | null;
  requested_by_name: string | null;
  created_at: string;
  sent_at: string | null;
  completed_at: string | null;
}

export interface Alert {
  id: number;
  device_id: number | null;
  device_name: string | null;
  type: string;
  severity: "info" | "warning" | "critical";
  message: string;
  acknowledged: boolean;
  created_at: string;
  resolved_at: string | null;
}

export interface Channel {
  id: number;
  type: "telegram" | "webhook" | "email";
  name: string;
  config: Record<string, string>;
  events: string[];
  critical_only: boolean;
  enabled: boolean;
  created_at: string;
}
export type ChannelInput = Omit<Channel, "id" | "created_at">;

export interface AuditEntry {
  id: number;
  actor: string;
  category: string;
  action: string;
  target: string | null;
  severity: "info" | "warning" | "critical";
  details: Record<string, unknown>;
  created_at: string;
}

export interface Summary {
  total: number;
  online: number;
  offline: number;
  warning: number;
  unknown: number;
  alerts: number;
  discovered: number;
  commands_24h: number;
  by_category: Record<string, number>;
  branches: { id: number; name: string; total: number; online: number; offline: number }[];
  usage: Usage;
  agent: AgentStatus;
  recent_events: AuditEntry[];
}

export interface Session {
  token: string;
  user: User;
  tenant: Tenant | null;
}

export interface AdminStats {
  tenants: number;
  tenants_by_plan: Record<string, number>;
  tenants_by_status: Record<string, number>;
  mrr: number;
  devices: number;
  devices_online: number;
  agents_online: number;
  agents_ws: number;
  dashboards_ws: number;
  commands_24h: number;
  commands_failed_24h: number;
  active_alerts: number;
  users: number;
  health: { status: string; db: string; db_latency_ms: number; uptime_seconds: number; monitor_enabled: boolean };
}

export interface AdminTenant extends Tenant {
  usage: Usage;
  agent: AgentStatus;
  owner_email: string | null;
  owner_name: string | null;
  users: number;
  offline: number;
  mrr: number;
}

export type LiveEvent =
  | { event: "devices"; data: Device[] }
  | { event: "device_deleted"; data: { id: number } }
  | { event: "command"; data: Command }
  | { event: "alert"; data: Alert }
  | { event: "audit"; data: AuditEntry }
  | { event: "agent"; data: AgentStatus }
  | { event: "scan"; data: { count: number; created: number; at: string } };
