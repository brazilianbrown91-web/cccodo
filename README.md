# NetPulse — Remote Network Device Monitoring & Control (SaaS)

A multi-tenant SaaS for IT asset and IoT management. Customers install a small
Python agent inside their office. It discovers every device on the LAN, reports
status to your cloud, and runs remote commands (reboot, shutdown, power cycle,
Wake-on-LAN). Customers don't need to open any ports.

- **Dashboard**: Next.js + Tailwind + Lucide, full Arabic RTL (Cairo), dark and light modes.
- **Backend**: FastAPI + SQLAlchemy (SQLite for development, PostgreSQL for production). Uses JWT auth, a command queue and WebSockets.
- **Agent**: a single `agent.py` with `config.json`. It uses arp-scan / scapy / ping to scan, and paramiko / wakeonlan / snmpset / HTTP to control devices.

Architecture, folder structure and database schema: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

---

## Features

| Area | What you get |
|---|---|
| Multi-tenancy | Each company sees only its own branches, devices, users, alerts and logs (enforced server-side on every query) |
| Plans | Basic 15 devices, Pro 50, Enterprise unlimited, plus a per-tenant override set by the super admin |
| Super Admin | Tenants, plan/status/limit management, MRR, agents online, command failure rate, DB latency, uptime |
| Dashboard | KPIs (total, online, offline, alerts, plan usage "12 / 50"), a switch-port style device map per branch, branch and category filters |
| Auto-discovery | New MACs appear with OUI vendor detection and a suggested category. Register a device with a name, icon, branch, location and control method (SSH / SNMP / WoL / smart-plug webhook) |
| Remote Action Center | Reboot, shutdown, power cycle and Wake-on-LAN. Confirmation modal (type the name for critical devices) and live progress pending → sent → running → success/failed |
| Alerts | Offline, high latency, agent offline and command failed. Sent to Telegram bots, webhooks (Pro+) and email |
| Audit log | Every user action and every up/down event, with filters and CSV export |
| Team | Roles: owner, admin, operator, viewer |

---

## 1. Use it right now, with nothing to install

Open **https://brazilianbrown91-web.github.io/cccodo/**, keep **في هذا المتصفح** (in this browser)
selected and click **سجّل شركتك الآن** (register your company). Add your devices by MAC address from
**الأجهزة ← إضافة جهاز يدوياً** (Devices → Add a device manually). Everything is saved in that
browser on that computer only; use **الإعدادات ← تنزيل نسخة احتياطية** (Settings → Download a backup)
to keep a copy. Live status and remote control need the server and agent below.

## 2. Run the server on your Windows laptop (live monitoring and control)

The dashboard is published on GitHub Pages: **https://brazilianbrown91-web.github.io/cccodo/**.
The server and the agent run on your laptop, and the dashboard talks to them at `http://localhost:8000`.
GitHub hosts only the web pages. Your data stays on your laptop.

**Easiest:** press the Windows key, type `powershell`, open it, paste this line and press Enter.
It installs Python if needed, downloads NetPulse to `%USERPROFILE%\NetPulse`, sets it up,
adds a **NetPulse** shortcut to the Desktop and starts it:

```powershell
irm https://raw.githubusercontent.com/brazilianbrown91-web/cccodo/main/install.ps1 | iex
```

Then continue from step 5 below. Or do it by hand:

1. Install **Python 3.11+** from https://www.python.org/downloads/ and tick **Add python.exe to PATH**.
2. Download this repository (**Code → Download ZIP**), extract it, and open the folder.
3. Double-click **`setup.bat`** once. It installs the server and the agent.
4. Double-click **`start.bat`**. The server window opens (keep it open), then the dashboard opens in the browser.
   If the browser asks to allow access to devices on your local network, click **Allow**.
5. Click **سجّل شركتك الآن** (register your company). Copy the **API key** shown once after registering.
6. Double-click **`start-agent.bat`**, paste the key and press Enter. It is saved to
   `agent/config.json`. From now on `start.bat` also starts the agent.
7. Within a minute the devices on your network appear under **الاكتشاف التلقائي** (auto-discovery).
   Register the ones you want, or add devices by hand from **الأجهزة** (devices).

There is no demo data: the database starts empty, and you register every device yourself.
The data is stored in `backend/netpulse.db`. Delete that file to start over.

The dashboard works only on the laptop that runs the server, because it connects to `localhost`.
To run the dashboard locally instead (http://localhost:3000), install Node.js LTS and double-click
`start-dashboard-local.bat`.

The platform owner (super admin) account comes from `backend/.env`:
`owner@netpulse.local` / `ChangeMe123!`. Change it there before you run anything for real.

On Windows the agent finds devices with a ping sweep and the `arp -a` table. That needs no admin
rights. Devices that block ping still show up if they are in the ARP table.

### Linux / macOS / Raspberry Pi

```bash
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && cp .env.example .env
.venv/bin/uvicorn app.main:app --port 8000          # terminal 1
cd frontend && npm install && npm run dev            # terminal 2
cd agent && pip install -r requirements.txt && sudo python3 agent.py   # terminal 3, asks for the API key
```

`python agent.py --scan-once` prints what the agent sees, without a server.

### Tests

```bash
cd backend && python -m pytest tests -q     # multi-tenancy, plan limits, command queue, WS, offline detection
cd frontend && npm run lint && npm run build
```

---

## 2. Agent configuration (`agent/config.json`)

```jsonc
{
  "api_key": "np_live_...",                 // the only required field
  "server_url": "https://api.your-domain.com",
  "subnets": ["auto"],                      // or ["192.168.1.0/24", "10.0.5.0/24"]
  "scan_interval": 60,
  "scan_method": "auto",                    // auto | arp-scan | scapy | ping
  "webhook_allow_public": false,            // smart-plug URLs must be on the LAN by default
  "credentials": {                          // never sent to the cloud
    "default": { "username": "admin", "password": "", "os": "linux" },
    "by_mac": { "B8:27:EB:12:34:56": { "username": "pi", "password": "…", "os": "linux" } }
  }
}
```

How each control method works:

| Method | Reboot / Shutdown | Power cycle | Wake-on-LAN | Device settings in the dashboard |
|---|---|---|---|---|
| SSH | `reboot` / `shutdown` (linux, windows, routeros, cisco) | – | ✓ | username, port, os |
| SNMP | `snmpset` on an OID | off/on values with a delay (PDUs) | ✓ | community, OID, values |
| Webhook (Shelly, Tasmota, Tuya local…) | `off_url` | `off_url` → delay → `on_url` | `on_url` | URLs, delay |
| WoL | – | – | ✓ magic packet | broadcast (optional) |

Install as a service on a Pi:

```bash
sudo bash agent/install.sh <API_KEY> https://api.your-domain.com
journalctl -u netpulse-agent -f
```

---

## 3. Host it for paying customers

### Recommended: one VPS with Docker Compose (about $6–12 a month)

1. Get a VPS (Hetzner, DigitalOcean, Contabo…) and point two DNS records at it:
   `app.your-domain.com` and `api.your-domain.com`.
2. Configure and start:

   ```bash
   git clone <your repo> netpulse && cd netpulse
   cp backend/.env.example backend/.env
   # edit backend/.env: SECRET_KEY (openssl rand -hex 32), SUPERADMIN_EMAIL/PASSWORD, SMTP_*
   export API_URL=https://api.your-domain.com APP_URL=https://app.your-domain.com POSTGRES_PASSWORD=$(openssl rand -hex 16)
   docker compose up -d --build
   ```

3. Add HTTPS with Caddy (`Caddyfile.example`). It issues certificates automatically and proxies
   the WebSockets. Agents then use `"server_url": "https://api.your-domain.com"` (WSS).
4. Back up PostgreSQL daily, for example `pg_dump` in a cron job to S3/Backblaze.

### Alternatives

- **Frontend on Vercel**: set `NEXT_PUBLIC_API_URL`. The dashboard is a client-side app.
- **Backend on Render, Railway or Fly.io**: set `DATABASE_URL` to a managed Postgres
  (Supabase, Neon or RDS) as `postgresql+psycopg://user:pass@host:5432/db`.

### Before you sell: production checklist

- [ ] Strong `SECRET_KEY`, real super-admin password, `CORS_ORIGINS` limited to your dashboard domain.
- [ ] HTTPS everywhere. Agents must use `https://`, which gives `wss://` automatically.
- [ ] Database migrations: tables are created automatically on startup. Once you have customers,
      add Alembic (`alembic init`, autogenerate from `app.models`) before changing models.
- [ ] Billing: connect Stripe, Moyasar or Tap. On a successful payment, call
      `PATCH /api/admin/tenants/{id}` with `{"plan": "...", "status": "active"}`. On a failed renewal,
      set `"suspended"`.
- [ ] Rate limiting on `/api/auth/*`, for example in Caddy or with `slowapi`.
- [ ] Email: set `SMTP_*` for alert emails. Telegram needs no server setup.
- [ ] Scaling past one API instance: replace the in-process hub in `app/realtime.py` with Redis
      pub/sub (same interface), and move the monitor loop to a single worker.
- [ ] Full OUI database: download `https://standards-oui.ieee.org/oui/oui.txt` to
      `backend/app/oui.txt` for complete vendor detection.
- [ ] Terms of service and a privacy policy. The agent sends only MAC, IP, hostname and latency.

---

## 4. API overview

| Who | Endpoints |
|---|---|
| Public | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/plans`, `GET /api/health` |
| Company users (Bearer JWT) | `/api/dashboard/summary`, `/api/devices[?registered=false]`, `/api/devices/{id}/register`, `/api/devices/{id}/commands`, `/api/commands`, `/api/branches`, `/api/alerts`, `/api/alerts/channels`, `/api/audit`, `/api/users`, `/api/tenant`, `/api/tenant/api-key`, `/api/agent/scan-now` |
| Super admin | `/api/admin/stats`, `/api/admin/tenants`, `/api/admin/tenants/{id}`, `/api/admin/tenants/{id}/api-key`, `/api/admin/audit` |
| Agent (`X-API-Key`) | `POST /api/agent/heartbeat`, `POST /api/agent/scan`, `GET /api/agent/commands`, `POST /api/agent/commands/{id}/result`, `WS /ws/agent` |
| Live dashboard | `WS /ws/dashboard?token=<JWT>`: events `devices`, `command`, `alert`, `audit`, `agent`, `scan` |

Full interactive docs are at `/docs` on the running backend.

## Security model

- Tenant API keys are random 256-bit tokens. Only their SHA-256 hash is stored, and the key is shown once.
- Passwords are hashed with PBKDF2-SHA256 (260k iterations).
- Device credentials (SSH/SNMP) live only on the customer's agent. The cloud sends *what* to do, never *how to log in*.
- By default the agent refuses webhook URLs outside private networks, so the cloud can't use it to reach the internet.
- Roles are enforced server-side: viewers can't run commands, and only owners can rotate the API key or delete users.
- Suspended tenants can still log in and read data, but agent traffic and commands are rejected (HTTP 402).

## Troubleshooting

| Symptom | Fix |
|---|---|
| Agent "Invalid TENANT_API_KEY" | The key was regenerated. Paste the new one into `config.json` |
| No devices discovered | Run `python agent.py --scan-once -v`. Install `arp-scan` and run as root, or set `"subnets"` explicitly |
| WoL does nothing | Enable WoL in the target's BIOS and network adapter. The agent must be on the same L2 segment, or set `broadcast` |
| Commands stay "sent" and then expire | The agent is offline or can't reach the device. Check `journalctl -u netpulse-agent` |
| Dashboard shows "إعادة الاتصال…" (reconnecting) | The `/ws/dashboard` WebSocket is blocked. Make sure your proxy forwards WebSocket upgrades |
