#!/usr/bin/env python3
"""NetPulse local agent.

Runs on a Raspberry Pi / Orange Pi / any PC inside the customer's network. It:
  * scans the LAN (arp-scan → scapy → ping sweep + neighbour table),
  * reports MAC/IP/latency to the cloud,
  * receives remote commands over an outbound WebSocket (falls back to REST polling),
  * executes them locally via SSH, Wake-on-LAN, SNMP or a smart-plug webhook.

No inbound ports are needed. Device credentials live only in config.json on this
machine and are never sent to the cloud.

Usage:
    python agent.py                 # run with ./config.json
    python agent.py --simulate      # fake network, for home testing
    python agent.py --scan-once     # print one scan and exit (diagnostics)
"""
from __future__ import annotations

import argparse
import asyncio
import concurrent.futures
import ipaddress
import json
import logging
import platform
import random
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

VERSION = "1.0.0"
IS_WINDOWS = platform.system() == "Windows"
MAC_RE = re.compile(r"([0-9a-fA-F]{1,2}[:-]){5}[0-9a-fA-F]{1,2}")

log = logging.getLogger("netpulse-agent")

try:  # optional dependencies
    import websockets  # type: ignore
except ImportError:  # pragma: no cover
    websockets = None
try:
    import paramiko  # type: ignore
except ImportError:  # pragma: no cover
    paramiko = None


# --------------------------------------------------------------------------- config
@dataclass
class Config:
    api_key: str
    server_url: str = "http://localhost:8000"
    subnets: list[str] = field(default_factory=lambda: ["auto"])
    scan_interval: int = 60
    heartbeat_interval: int = 30
    poll_interval: int = 10
    scan_method: str = "auto"  # auto|arp-scan|scapy|ping
    interface: str | None = None
    resolve_hostnames: bool = True
    simulate: bool = False
    webhook_allow_public: bool = False
    credentials: dict[str, Any] = field(default_factory=dict)
    log_level: str = "INFO"

    @classmethod
    def load(cls, path: Path) -> Config:
        if not path.exists():
            sys.exit(f"Config file not found: {path}\nCopy config.example.json to config.json and paste your API_KEY.")
        data = json.loads(path.read_text(encoding="utf-8"))
        data = {k.lower(): v for k, v in data.items()}
        if not data.get("api_key") or "PASTE" in str(data.get("api_key")):
            sys.exit("Please paste your TENANT_API_KEY into config.json (field \"api_key\").")
        known = {f for f in cls.__dataclass_fields__}
        return cls(**{k: v for k, v in data.items() if k in known})

    @property
    def ws_url(self) -> str:
        base = self.server_url.rstrip("/")
        return ("wss://" + base[8:] if base.startswith("https://") else "ws://" + base.split("://", 1)[-1]) + "/ws/agent"

    def creds_for(self, mac: str) -> dict[str, Any]:
        by_mac = {k.upper().replace("-", ":"): v for k, v in (self.credentials.get("by_mac") or {}).items()}
        return {**(self.credentials.get("default") or {}), **by_mac.get(mac.upper(), {})}


# --------------------------------------------------------------------------- helpers
def normalize_mac(mac: str) -> str:
    parts = re.split(r"[:-]", mac.strip())
    return ":".join(p.zfill(2) for p in parts).upper()


def local_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))  # no packet is sent for UDP connect
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def detect_subnets(cfg: Config) -> list[ipaddress.IPv4Network]:
    nets: list[ipaddress.IPv4Network] = []
    for entry in cfg.subnets:
        if entry != "auto":
            nets.append(ipaddress.ip_network(entry, strict=False))
            continue
        found = False
        if shutil.which("ip"):
            out = subprocess.run(["ip", "-o", "-f", "inet", "addr", "show"], capture_output=True, text=True).stdout
            for line in out.splitlines():
                parts = line.split()
                if len(parts) < 4 or parts[1].startswith(("lo", "docker", "br-", "veth", "virbr", "tun", "wg")):
                    continue
                if cfg.interface and parts[1] != cfg.interface:
                    continue
                iface = ipaddress.ip_interface(parts[3])
                if iface.ip.is_loopback or iface.ip.is_link_local or not iface.ip.is_private:
                    continue
                net = iface.network if iface.network.prefixlen >= 22 else ipaddress.ip_network(f"{iface.ip}/24", strict=False)
                nets.append(net)
                found = True
        if not found:
            nets.append(ipaddress.ip_network(f"{local_ip()}/24", strict=False))
    return list(dict.fromkeys(nets))


def ping(ip: str, timeout: float = 1.0) -> float | None:
    """Return round-trip time in ms, or None."""
    if IS_WINDOWS:
        cmd = ["ping", "-n", "1", "-w", str(int(timeout * 1000)), ip]
    else:
        cmd = ["ping", "-c", "1", "-W", str(max(1, int(timeout))), ip]
    start = time.perf_counter()
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout + 1.5)
    except (subprocess.TimeoutExpired, FileNotFoundError):
        return None
    if out.returncode != 0:
        return None
    m = re.search(r"time[=<]\s*([\d.]+)\s*ms", out.stdout)
    return float(m.group(1)) if m else round((time.perf_counter() - start) * 1000, 1)


def neighbour_table() -> dict[str, str]:
    """IP → MAC from the OS ARP/neighbour cache."""
    table: dict[str, str] = {}
    proc = Path("/proc/net/arp")
    if proc.exists():
        for line in proc.read_text().splitlines()[1:]:
            parts = line.split()
            if len(parts) >= 4 and parts[3] != "00:00:00:00:00:00":
                table[parts[0]] = normalize_mac(parts[3])
        return table
    cmd = ["arp", "-a"]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=10).stdout
    except (FileNotFoundError, subprocess.TimeoutExpired):
        return table
    for line in out.splitlines():
        ip_m = re.search(r"(\d+\.\d+\.\d+\.\d+)", line)
        mac_m = MAC_RE.search(line)
        if ip_m and mac_m:
            table[ip_m.group(1)] = normalize_mac(mac_m.group(0))
    return table


# --------------------------------------------------------------------------- scanning
def scan_arp_scan(nets: list[ipaddress.IPv4Network], iface: str | None) -> dict[str, str]:
    result: dict[str, str] = {}
    for net in nets:
        cmd = ["arp-scan", "-q", "-x", "-r", "2", str(net)]
        if iface:
            cmd[1:1] = ["-I", iface]
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        if out.returncode != 0:
            raise RuntimeError(out.stderr.strip() or "arp-scan failed")
        for line in out.stdout.splitlines():
            parts = line.split()
            if len(parts) >= 2 and MAC_RE.fullmatch(parts[1]):
                result[parts[0]] = normalize_mac(parts[1])
    return result


def scan_scapy(nets: list[ipaddress.IPv4Network], iface: str | None) -> dict[str, str]:
    from scapy.all import ARP, Ether, conf, srp  # type: ignore

    conf.verb = 0
    result: dict[str, str] = {}
    for net in nets:
        answered, _ = srp(Ether(dst="ff:ff:ff:ff:ff:ff") / ARP(pdst=str(net)), timeout=3, retry=1, iface=iface)
        for _, rcv in answered:
            result[rcv.psrc] = normalize_mac(rcv.hwsrc)
    return result


def scan_ping_sweep(nets: list[ipaddress.IPv4Network]) -> dict[str, str]:
    hosts = [str(h) for net in nets for h in net.hosts()][:1024]
    with concurrent.futures.ThreadPoolExecutor(max_workers=64) as pool:
        list(pool.map(lambda ip: ping(ip, 1.0), hosts))
    wanted = set(hosts)
    return {ip: mac for ip, mac in neighbour_table().items() if ip in wanted}


def resolve_hostname(ip: str) -> str | None:
    try:
        return socket.gethostbyaddr(ip)[0].split(".")[0]
    except (OSError, UnicodeError):
        return None


def scan_network(cfg: Config) -> list[dict[str, Any]]:
    nets = detect_subnets(cfg)
    method = cfg.scan_method
    ip_mac: dict[str, str] = {}
    errors = []
    order = [method] if method != "auto" else ["arp-scan", "scapy", "ping"]
    for m in order:
        try:
            if m == "arp-scan":
                if not shutil.which("arp-scan"):
                    raise RuntimeError("arp-scan not installed")
                ip_mac = scan_arp_scan(nets, cfg.interface)
            elif m == "scapy":
                ip_mac = scan_scapy(nets, cfg.interface)
            else:
                ip_mac = scan_ping_sweep(nets)
            log.debug("scan via %s found %d hosts", m, len(ip_mac))
            if ip_mac or m == order[-1]:
                break
        except Exception as exc:  # noqa: BLE001 - try the next method
            errors.append(f"{m}: {exc}")
    if errors:
        log.debug("scan fallbacks: %s", "; ".join(errors))

    # include this machine itself
    me = local_ip()
    if me not in ip_mac:
        mac = own_mac()
        if mac:
            ip_mac[me] = mac

    def enrich(item: tuple[str, str]) -> dict[str, Any]:
        ip, mac = item
        return {
            "ip": ip,
            "mac": mac,
            "latency_ms": ping(ip, 1.0),
            "hostname": resolve_hostname(ip) if cfg.resolve_hostnames else None,
        }

    with concurrent.futures.ThreadPoolExecutor(max_workers=32) as pool:
        return list(pool.map(enrich, ip_mac.items()))


def own_mac() -> str | None:
    import uuid

    node = uuid.getnode()
    if (node >> 40) & 1:  # random node id, not a real MAC
        return None
    return ":".join(f"{(node >> s) & 0xFF:02X}" for s in range(40, -1, -8))


# --------------------------------------------------------------------------- simulation
class Simulator:
    """Fake office network for home testing (`--simulate` or "simulate": true)."""

    def __init__(self) -> None:
        rnd = random.Random(42)
        prefixes = ["B8:27:EB", "3C:2A:F4", "F8:BC:12", "4C:5E:0C", "24:0A:C4", "E8:AB:FA", "3C:EF:8C", "54:EE:75"]
        self.devices = [
            {"mac": f"{prefixes[i % len(prefixes)]}:{rnd.randint(0, 255):02X}:{rnd.randint(0, 255):02X}:{i:02X}",
             "ip": f"192.168.50.{10 + i}", "hostname": f"sim-device-{i:02d}", "up": True}
            for i in range(12)
        ]

    def adopt(self, registered: list[dict[str, Any]]) -> None:
        """Simulate the tenant's already-registered devices too, so they stay online in home tests."""
        known = {d["mac"].upper() for d in self.devices}
        for r in registered:
            if r.get("mac") and r["mac"].upper() not in known:
                self.devices.append({"mac": r["mac"], "ip": r.get("ip") or "192.168.50.200", "hostname": None, "up": True})

    def scan(self) -> list[dict[str, Any]]:
        for d in self.devices:
            if random.random() < 0.05:
                d["up"] = not d["up"]
        if random.random() < 0.1 and len(self.devices) < 25:
            n = len(self.devices)
            self.devices.append({"mac": f"DA:{random.randint(0, 255):02X}:00:00:00:{n:02X}", "ip": f"192.168.50.{10 + n}",
                                 "hostname": None, "up": True})
        return [{"mac": d["mac"], "ip": d["ip"], "hostname": d["hostname"],
                 "latency_ms": round(random.uniform(1, 30) if random.random() > 0.05 else random.uniform(300, 500), 1)}
                for d in self.devices if d["up"]]

    def execute(self, action: str, device: dict[str, Any]) -> tuple[bool, str]:
        time.sleep(random.uniform(1, 3))
        for d in self.devices:
            if d["mac"].upper() == str(device.get("mac", "")).upper():
                d["up"] = action != "shutdown"
        if random.random() < 0.1:
            return False, "محاكاة: انتهت مهلة الاتصال بالجهاز"
        return True, f"محاكاة: تم تنفيذ {action} بنجاح"


# --------------------------------------------------------------------------- executors
def send_wol(mac: str, broadcasts: list[str] | None = None) -> str:
    try:
        from wakeonlan import send_magic_packet  # type: ignore

        for b in broadcasts or ["255.255.255.255"]:
            send_magic_packet(mac, ip_address=b)
        return "magic packet sent (wakeonlan)"
    except ImportError:
        pass
    raw = bytes.fromhex(normalize_mac(mac).replace(":", ""))
    packet = b"\xff" * 6 + raw * 16
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        for b in broadcasts or ["255.255.255.255"]:
            s.sendto(packet, (b, 9))
    return "magic packet sent"


SSH_COMMANDS = {
    "linux": {"reboot": "sudo -S -p '' reboot", "shutdown": "sudo -S -p '' shutdown -h now"},
    "windows": {"reboot": "shutdown /r /t 5", "shutdown": "shutdown /s /t 5"},
    "routeros": {"reboot": "/system reboot", "shutdown": "/system shutdown"},
    "cisco": {"reboot": "reload", "shutdown": "reload"},
}


def run_ssh(action: str, device: dict[str, Any], cfg: Config) -> tuple[bool, str]:
    if paramiko is None:
        return False, "paramiko غير مثبت على الوكيل (pip install paramiko)"
    creds = cfg.creds_for(device["mac"])
    cc = device.get("control_config") or {}
    username = creds.get("username") or cc.get("username")
    if not username or not (creds.get("password") or creds.get("key_file")):
        return False, "لا توجد بيانات دخول SSH لهذا الجهاز في config.json على الوكيل"
    os_kind = creds.get("os") or cc.get("os") or "linux"
    command = SSH_COMMANDS.get(os_kind, SSH_COMMANDS["linux"]).get(action)
    if not command:
        return False, f"الإجراء {action} غير مدعوم عبر SSH"
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    try:
        client.connect(device["ip"], port=int(cc.get("port") or creds.get("port") or 22), username=username,
                       password=creds.get("password"), key_filename=creds.get("key_file"), timeout=10,
                       banner_timeout=10, auth_timeout=10, look_for_keys=False, allow_agent=False)
        stdin, stdout, stderr = client.exec_command(command, timeout=15)
        if "sudo -S" in command and creds.get("password"):
            stdin.write(creds["password"] + "\n")
            stdin.flush()
        try:
            code = stdout.channel.recv_exit_status()
        except Exception:  # noqa: BLE001 - connection drops as the host reboots
            code = 0
        err = stderr.read().decode(errors="ignore").strip()
        if code not in (0, -1) and err:
            return False, f"SSH exit {code}: {err[:300]}"
        return True, f"تم إرسال الأمر عبر SSH ({os_kind})"
    except Exception as exc:  # noqa: BLE001
        msg = str(exc)
        if action in {"reboot", "shutdown"} and ("closed" in msg.lower() or "eof" in msg.lower()):
            return True, "انقطع الاتصال أثناء التنفيذ (متوقع عند إعادة التشغيل)"
        return False, f"SSH error: {msg[:300]}"
    finally:
        client.close()


def run_snmp(action: str, device: dict[str, Any], cfg: Config) -> tuple[bool, str]:
    """SNMP SET via net-snmp `snmpset`. Typical use: PDU outlet control or vendor reload OIDs."""
    if not shutil.which("snmpset"):
        return False, "snmpset غير مثبت (sudo apt install snmp)"
    cc = device.get("control_config") or {}
    creds = cfg.creds_for(device["mac"])
    community = creds.get("snmp_community") or cc.get("community") or "private"
    oid = cc.get(f"{action}_oid") or cc.get("oid")
    value = str(cc.get(f"{action}_value", cc.get("value", 2 if action == "shutdown" else 1)))
    if not oid:
        return False, "لم يتم تحديد OID لهذا الإجراء في إعدادات الجهاز"
    if action == "power_cycle" and cc.get("off_value") is not None:
        steps = [str(cc["off_value"]), str(cc.get("on_value", 1))]
    else:
        steps = [value]
    for i, val in enumerate(steps):
        out = subprocess.run(["snmpset", "-v2c", "-c", community, "-t", "5", device["ip"], oid, "i", val],
                             capture_output=True, text=True, timeout=20)
        if out.returncode != 0:
            return False, f"SNMP error: {(out.stderr or out.stdout).strip()[:300]}"
        if i == 0 and len(steps) > 1:
            time.sleep(float(cc.get("delay", 5)))
    return True, "تم تنفيذ أمر SNMP"


def _http(url: str, method: str = "GET", allow_public: bool = False) -> tuple[bool, str]:
    host = urllib.parse.urlparse(url).hostname or ""
    try:
        addr = ipaddress.ip_address(socket.gethostbyname(host))
    except (OSError, ValueError):
        return False, f"تعذر حل العنوان {host}"
    if not allow_public and not (addr.is_private or addr.is_loopback):
        return False, "الوكيل يرفض استدعاء عناوين عامة (webhook_allow_public=false)"
    req = urllib.request.Request(url, method=method.upper(), data=b"" if method.upper() == "POST" else None)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:  # noqa: S310 - URL checked above
            return 200 <= resp.status < 300, f"HTTP {resp.status}"
    except urllib.error.URLError as exc:
        return False, f"HTTP error: {exc}"


def run_webhook(action: str, device: dict[str, Any], cfg: Config) -> tuple[bool, str]:
    """Smart plug / relay. control_config: off_url, on_url, reboot_url?, method?, delay?"""
    cc = device.get("control_config") or {}
    method = cc.get("method", "GET")
    off_url, on_url = cc.get("off_url"), cc.get("on_url")
    if action == "shutdown":
        url = cc.get("shutdown_url") or off_url
        return _http(url, method, cfg.webhook_allow_public) if url else (False, "off_url غير محدد")
    if action == "wol":
        return _http(on_url, method, cfg.webhook_allow_public) if on_url else (False, "on_url غير محدد")
    if action == "reboot" and cc.get("reboot_url"):
        return _http(cc["reboot_url"], method, cfg.webhook_allow_public)
    if not off_url or not on_url:
        return False, "يلزم off_url و on_url لإعادة ضبط الطاقة"
    ok, info = _http(off_url, method, cfg.webhook_allow_public)
    if not ok:
        return False, f"فشل فصل الطاقة: {info}"
    time.sleep(float(cc.get("delay", 5)))
    ok, info = _http(on_url, method, cfg.webhook_allow_public)
    return (True, "تم فصل الطاقة وإعادتها") if ok else (False, f"فشل إعادة الطاقة: {info}")


def execute(cmd: dict[str, Any], cfg: Config, sim: Simulator | None) -> tuple[bool, str]:
    action = cmd["action"]
    device = cmd["device"]
    if sim:
        return sim.execute(action, device)
    if action == "wol":
        if device.get("control_method") == "webhook" and (device.get("control_config") or {}).get("on_url"):
            return run_webhook(action, device, cfg)
        broadcasts = ["255.255.255.255"] + [str(n.broadcast_address) for n in detect_subnets(cfg)]
        return True, send_wol(device["mac"], broadcasts)
    method = device.get("control_method")
    if method == "ssh":
        return run_ssh(action, device, cfg)
    if method == "snmp":
        return run_snmp(action, device, cfg)
    if method == "webhook":
        return run_webhook(action, device, cfg)
    return False, f"طريقة التحكم {method} لا تدعم {action}"


# --------------------------------------------------------------------------- transport
class Agent:
    def __init__(self, cfg: Config) -> None:
        self.cfg = cfg
        self.sim = Simulator() if cfg.simulate else None
        self.ws = None
        self.seen_commands: set[int] = set()
        self.hostname = socket.gethostname() + (" (simulated)" if cfg.simulate else "")
        self.scan_now: asyncio.Event | None = None

    # REST -------------------------------------------------------------
    def _rest(self, method: str, path: str, body: Any = None) -> Any:
        url = self.cfg.server_url.rstrip("/") + path
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers={
            "X-API-Key": self.cfg.api_key, "Content-Type": "application/json", "User-Agent": f"netpulse-agent/{VERSION}"})
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 - configured server
                return json.loads(resp.read() or b"null")
        except urllib.error.HTTPError as exc:
            if exc.code == 401:
                log.error("API key rejected by the server — check config.json")
            elif exc.code == 402:
                log.error("Subscription suspended — contact your provider")
            raise

    async def rest(self, method: str, path: str, body: Any = None) -> Any:
        return await asyncio.to_thread(self._rest, method, path, body)

    async def send(self, kind: str, data: dict[str, Any], rest_path: str, rest_body: Any = None) -> None:
        if self.ws is not None:
            try:
                await self.ws.send(json.dumps({"type": kind, "data": data}))
                return
            except Exception:  # noqa: BLE001 - fall back to REST
                self.ws = None
        await self.rest("POST", rest_path, rest_body if rest_body is not None else data)

    # loops --------------------------------------------------------------
    def heartbeat_data(self) -> dict[str, Any]:
        return {"hostname": self.hostname, "version": VERSION, "local_ip": local_ip(),
                "subnet": ",".join(str(n) for n in detect_subnets(self.cfg)) if not self.sim else "192.168.50.0/24"}

    async def heartbeat_loop(self) -> None:
        while True:
            try:
                await self.send("heartbeat", self.heartbeat_data(), "/api/agent/heartbeat")
            except Exception as exc:  # noqa: BLE001
                log.warning("heartbeat failed: %s", exc)
            await asyncio.sleep(self.cfg.heartbeat_interval)

    async def scan_loop(self) -> None:
        self.scan_now = asyncio.Event()
        while True:
            self.scan_now.clear()
            started = time.time()
            try:
                devices = self.sim.scan() if self.sim else await asyncio.to_thread(scan_network, self.cfg)
                await self.send("scan", {"devices": devices, "full_scan": True}, "/api/agent/scan")
                log.info("scan reported %d devices in %.1fs", len(devices), time.time() - started)
            except Exception as exc:  # noqa: BLE001
                log.warning("scan failed: %s", exc)
            try:  # sleep until the next cycle, or until the cloud asks for an immediate scan
                await asyncio.wait_for(self.scan_now.wait(), timeout=max(5, self.cfg.scan_interval - (time.time() - started)))
            except asyncio.TimeoutError:
                pass

    async def poll_loop(self) -> None:
        """REST fallback for commands while the WebSocket is down."""
        while True:
            await asyncio.sleep(self.cfg.poll_interval)
            if self.ws is not None:
                continue
            try:
                for cmd in await self.rest("GET", "/api/agent/commands") or []:
                    asyncio.create_task(self.handle_command(cmd))
            except Exception as exc:  # noqa: BLE001
                log.debug("poll failed: %s", exc)

    async def handle_command(self, cmd: dict[str, Any]) -> None:
        cid = int(cmd["id"])
        if cid in self.seen_commands:
            return
        self.seen_commands.add(cid)
        name = cmd["device"].get("name") or cmd["device"].get("mac")
        log.info("command #%s %s → %s (%s)", cid, cmd["action"], name, cmd["device"].get("ip"))
        await self.report(cid, "running", None)
        try:
            ok, info = await asyncio.to_thread(execute, cmd, self.cfg, self.sim)
        except Exception as exc:  # noqa: BLE001
            ok, info = False, f"agent error: {exc}"
        log.info("command #%s %s: %s", cid, "OK" if ok else "FAILED", info)
        await self.report(cid, "success" if ok else "failed", info)

    async def report(self, cid: int, status: str, result: str | None) -> None:
        body = {"id": cid, "status": status, "result": result}
        for attempt in range(5):
            try:
                await self.send("command_result", body, f"/api/agent/commands/{cid}/result", {"status": status, "result": result})
                return
            except Exception as exc:  # noqa: BLE001
                log.warning("result report failed (%s), retrying", exc)
                await asyncio.sleep(2 ** attempt)

    async def ws_loop(self) -> None:
        if websockets is None:
            log.warning("`websockets` not installed — using REST polling only (pip install websockets)")
            return
        backoff = 1
        while True:
            try:
                connect_kwargs: dict[str, Any] = {"ping_interval": 20, "ping_timeout": 20, "open_timeout": 15}
                headers = {"X-API-Key": self.cfg.api_key}
                try:
                    conn = websockets.connect(self.cfg.ws_url, additional_headers=headers, **connect_kwargs)
                except TypeError:  # websockets < 14
                    conn = websockets.connect(self.cfg.ws_url, extra_headers=headers, **connect_kwargs)
                async with conn as ws:
                    self.ws = ws
                    backoff = 1
                    log.info("connected to %s", self.cfg.ws_url)
                    await ws.send(json.dumps({"type": "heartbeat", "data": self.heartbeat_data()}))
                    async for raw in ws:
                        msg = json.loads(raw)
                        if msg.get("type") == "command":
                            asyncio.create_task(self.handle_command(msg))
                        elif msg.get("type") == "scan_now" and self.scan_now:
                            log.info("immediate scan requested from the cloud")
                            self.scan_now.set()
                        elif msg.get("type") == "error":
                            log.warning("server: %s", msg.get("detail"))
            except Exception as exc:  # noqa: BLE001
                log.warning("websocket disconnected (%s); retrying in %ss", exc, backoff)
            self.ws = None
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 60)

    async def run(self) -> None:
        log.info("NetPulse agent %s → %s%s", VERSION, self.cfg.server_url, " [SIMULATION]" if self.sim else "")
        try:
            info = await self.rest("GET", "/api/agent/ping")
            log.info("authenticated as tenant: %s", info.get("tenant"))
            if self.sim:
                hb = await self.rest("POST", "/api/agent/heartbeat", self.heartbeat_data())
                self.sim.adopt((hb.get("config") or {}).get("registered", []))
        except Exception as exc:  # noqa: BLE001
            log.error("cannot reach server or invalid key: %s", exc)
        await asyncio.gather(self.ws_loop(), self.heartbeat_loop(), self.scan_loop(), self.poll_loop())


def main() -> None:
    parser = argparse.ArgumentParser(description="NetPulse local agent")
    parser.add_argument("--config", default=str(Path(__file__).with_name("config.json")))
    parser.add_argument("--simulate", action="store_true", help="simulate a network (home testing)")
    parser.add_argument("--scan-once", action="store_true", help="scan the LAN, print JSON and exit")
    parser.add_argument("-v", "--verbose", action="store_true")
    args = parser.parse_args()

    if args.scan_once:
        logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO)
        cfg = Config(api_key="-")
        print(json.dumps(scan_network(cfg), indent=2))
        return

    cfg = Config.load(Path(args.config))
    if args.simulate:
        cfg.simulate = True
    logging.basicConfig(level=logging.DEBUG if args.verbose else getattr(logging, cfg.log_level.upper(), logging.INFO),
                        format="%(asctime)s %(levelname)s %(message)s")
    try:
        asyncio.run(Agent(cfg).run())
    except KeyboardInterrupt:
        log.info("stopped")


if __name__ == "__main__":
    main()
