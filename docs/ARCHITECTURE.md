# NetPulse — Architecture & Database Schema

NetPulse is a multi-tenant SaaS for remote monitoring and control of network devices
(IT assets and IoT). The platform has three parts:

```
┌──────────────────────────── Cloud (your server) ─────────────────────────────┐
│                                                                              │
│   Next.js Dashboard (frontend/)  ── REST + WS ──►  FastAPI (backend/)        │
│   • Arabic RTL, Dark/Light                         • JWT auth, RBAC          │
│   • Demo / Home Test Mode (in-browser simulator)   • Tenant isolation        │
│   • Super Admin panel                              • Command queue           │
│                                                    • Offline monitor + alerts│
│                                                    • SQLite / PostgreSQL     │
└──────────────────────────────────────────▲───────────────────────────────────┘
                                           │ outbound only: HTTPS + WSS
                                           │ header  X-API-Key: <TENANT_API_KEY>
┌─────────────────────── Customer office LAN ──────────────────────────────────┐
│   agent.py (Raspberry Pi / Orange Pi / PC)                                   │
│   • ARP scan (arp-scan → scapy → ping+neighbour table fallback)              │
│   • Heartbeat + scan reports      • Executes commands:                       │
│                                     SSH (paramiko) · Wake-on-LAN · SNMP ·    │
│                                     Smart-plug webhook                       │
│   • Device credentials stay on the agent (never uploaded to the cloud)       │
└──────────────────────────────────────────────────────────────────────────────┘
```

No port-forwarding is required: the agent only opens **outbound** connections to the
cloud. Commands are delivered over the agent WebSocket when connected, otherwise the
agent picks them up by polling `GET /api/agent/commands`.

## Folder structure

```
.
├── README.md                    # run at home + deploy for customers
├── docker-compose.yml           # backend + frontend + postgres (production-like)
├── docs/ARCHITECTURE.md         # this file
├── backend/                     # FastAPI service
│   ├── requirements.txt
│   ├── Dockerfile
│   ├── .env.example
│   ├── seed.py                  # demo tenant with branches/devices/history
│   ├── tests/test_api.py        # end-to-end API smoke test
│   └── app/
│       ├── main.py              # app factory, routers, startup tasks
│       ├── config.py            # settings from environment
│       ├── database.py          # SQLAlchemy engine/session
│       ├── models.py            # ORM models (schema below)
│       ├── schemas.py           # Pydantic request/response models
│       ├── security.py          # password hashing, JWT, API keys
│       ├── deps.py              # auth dependencies, tenant scoping
│       ├── plans.py             # Basic / Pro / Enterprise limits
│       ├── oui.py               # MAC vendor (OUI) lookup
│       ├── realtime.py          # WebSocket hubs (dashboards, agents)
│       ├── services.py          # scan ingestion, status changes, commands, audit
│       ├── notifier.py          # Telegram / Webhook / Email alerts
│       ├── monitor.py           # background loop: offline detection, expiry
│       └── routers/
│           ├── auth.py          # register company, login, me
│           ├── devices.py       # devices, discovery, registration, commands
│           ├── branches.py
│           ├── users.py         # team members of a tenant
│           ├── alerts.py        # incidents + notification channels
│           ├── audit.py
│           ├── tenant.py        # plan usage, API key, agent status
│           ├── admin.py         # super-admin endpoints
│           ├── agent.py         # agent REST API
│           └── ws.py            # /ws/dashboard and /ws/agent
├── frontend/                    # Next.js + Tailwind + lucide-react
│   └── src/
│       ├── app/                 # routes (login, register, dashboard, devices, …)
│       ├── components/          # UI kit, layout shell, device drawer, modals
│       └── lib/                 # api client, demo simulator, types, i18n labels
└── agent/
    ├── agent.py                 # the local agent
    ├── config.example.json      # paste API_KEY here
    ├── requirements.txt
    └── netpulse-agent.service   # systemd unit
```

## Database schema

All tenant-owned tables carry `tenant_id` and **every query is filtered by the
tenant of the authenticated principal** (user JWT or agent API key) inside
`deps.py`. Super admins have `tenant_id = NULL`.

```
tenants
  id PK · name · slug UNIQUE · plan (basic|pro|enterprise) · device_limit_override NULL
  status (trial|active|suspended) · api_key_hash UNIQUE · api_key_prefix
  agent_last_seen · agent_version · agent_hostname · agent_ip · agent_alerted
  created_at

users
  id PK · tenant_id FK NULL · email UNIQUE · full_name · password_hash
  role (superadmin|owner|admin|operator|viewer) · is_active · last_login · created_at

branches
  id PK · tenant_id FK · name · address · created_at

devices                       -- discovered AND registered devices
  id PK · tenant_id FK · branch_id FK NULL
  mac (UNIQUE per tenant) · ip · hostname · vendor
  name · category (computer|server|printer|router|switch|sbc|iot|camera|ap|other)
  icon · location · is_registered · is_critical · is_ignored
  control_method (none|ssh|snmp|wol|webhook) · control_config JSON
  status (online|offline|warning|unknown) · latency_ms
  first_seen · last_seen · last_status_change · notes · created_at

commands                      -- the command queue
  id PK · tenant_id FK · device_id FK · action (reboot|shutdown|power_cycle|wol)
  status (pending|sent|running|success|failed|expired)
  payload JSON · result · requested_by FK users NULL
  created_at · sent_at · completed_at

alerts                        -- incidents shown as "Alerts/Warnings"
  id PK · tenant_id FK · device_id FK NULL · type · severity (info|warning|critical)
  message · acknowledged · created_at · resolved_at

alert_channels                -- Telegram / Webhook / Email
  id PK · tenant_id FK · type · name · config JSON · events JSON · enabled · created_at

audit_logs
  id PK · tenant_id FK NULL · user_id FK NULL · actor
  category (auth|user|device|command|agent|system|admin) · action · target
  severity · details JSON · created_at
```

Indexes: `(tenant_id, mac)` unique on devices; `(tenant_id, created_at)` on
audit_logs, commands and alerts; `(tenant_id, status)` on commands.

### Plans

| Plan       | Devices   | Notes                          |
|------------|-----------|--------------------------------|
| Basic      | 15        | 1 agent, Telegram + Email      |
| Pro        | 50        | Webhooks, unlimited users      |
| Enterprise | Unlimited | Priority support               |

Only **registered** devices count towards the limit; discovered devices are free so the
customer always sees what is on the network. A super admin can override the limit per
tenant (`device_limit_override`).

### Command lifecycle

```
UI ──POST /api/devices/{id}/commands──► pending ──(WS push or agent poll)──► sent
   ──agent ack──► running ──agent result──► success | failed
pending/sent older than COMMAND_TTL ──monitor──► expired
```

Every transition is pushed to the tenant's dashboards over `/ws/dashboard` and
recorded in `audit_logs`.

### Device status

* Agent reports a scan every `scan_interval` seconds (MAC, IP, hostname, latency).
* Seen → `online` (or `warning` if latency > `WARNING_LATENCY_MS`).
* Registered device unseen for `OFFLINE_AFTER_SECONDS` → `offline`, alert opened,
  notification channels triggered (critical devices by default).
* Back online → alert resolved, "device_online" notification.
* Agent silent for `AGENT_OFFLINE_SECONDS` → "agent_offline" alert.
