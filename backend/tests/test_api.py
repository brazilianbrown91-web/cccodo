"""End-to-end smoke test of the API: python -m pytest tests -q"""
from __future__ import annotations

import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["ENABLE_MONITOR"] = "false"
os.environ["SUPERADMIN_EMAIL"] = "root@test.local"
os.environ["SUPERADMIN_PASSWORD"] = "RootPass123!"

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


def _register(c: TestClient, company: str, email: str, plan: str = "basic") -> tuple[dict, str]:
    r = c.post("/api/auth/register", json={"company_name": company, "full_name": "Owner", "email": email,
                                            "password": "Password123", "plan": plan})
    assert r.status_code == 201, r.text
    body = r.json()
    return {"Authorization": f"Bearer {body['token']}"}, body["api_key"]


def test_full_flow():
    with TestClient(app) as c:
        h1, key1 = _register(c, "Acme", "a@acme.test")
        h2, key2 = _register(c, "Globex", "b@globex.test")

        # agent reports a scan for tenant 1
        r = c.post("/api/agent/heartbeat", headers={"X-API-Key": key1}, json={"hostname": "pi", "version": "1.0"})
        assert r.status_code == 200
        scan = {"devices": [{"mac": f"b8:27:eb:00:00:{i:02x}", "ip": f"10.0.0.{i}", "latency_ms": 3} for i in range(1, 18)]}
        r = c.post("/api/agent/scan", headers={"X-API-Key": key1}, json=scan)
        assert r.json()["created"] == 17
        assert c.post("/api/agent/scan", headers={"X-API-Key": "bad"}, json=scan).status_code == 401

        discovered = c.get("/api/devices", params={"registered": False}, headers=h1).json()
        assert len(discovered) == 17
        assert discovered[0]["vendor"].startswith("Raspberry")

        # tenant isolation
        assert c.get("/api/devices", params={"registered": False}, headers=h2).json() == []
        assert c.get(f"/api/devices/{discovered[0]['id']}", headers=h2).status_code == 404

        # register up to plan limit (basic = 15)
        for d in discovered[:15]:
            r = c.post(f"/api/devices/{d['id']}/register", headers=h1,
                       json={"name": f"dev {d['id']}", "category": "sbc", "control_method": "ssh"})
            assert r.status_code == 200, r.text
        r = c.post(f"/api/devices/{discovered[15]['id']}/register", headers=h1, json={"name": "x"})
        assert r.status_code == 402

        summary = c.get("/api/dashboard/summary", headers=h1).json()
        assert summary["usage"] == {"plan": "basic", "used": 15, "limit": 15}
        assert summary["online"] == 15 and summary["agent"]["online"]

        # command queue via polling
        dev = discovered[0]
        r = c.post(f"/api/devices/{dev['id']}/commands", headers=h1, json={"action": "power_cycle"})
        assert r.status_code == 400  # ssh can't power-cycle
        r = c.post(f"/api/devices/{dev['id']}/commands", headers=h1, json={"action": "reboot"})
        assert r.status_code == 201
        cmd_id = r.json()["id"]
        assert c.post(f"/api/devices/{dev['id']}/commands", headers=h1, json={"action": "reboot"}).status_code == 409
        polled = c.get("/api/agent/commands", headers={"X-API-Key": key1}).json()
        assert polled[0]["id"] == cmd_id and polled[0]["device"]["ip"] == dev["ip"]
        assert c.get("/api/agent/commands", headers={"X-API-Key": key2}).json() == []
        r = c.post(f"/api/agent/commands/{cmd_id}/result", headers={"X-API-Key": key1}, json={"status": "success", "result": "ok"})
        assert r.json()["status"] == "success"
        assert c.post(f"/api/agent/commands/{cmd_id}/result", headers={"X-API-Key": key2}, json={"status": "failed"}).status_code == 404

        audit = c.get("/api/audit", headers=h1).json()
        assert any(i["action"] == "command_success" for i in audit["items"])

        # super admin upgrades tenant 1 to pro
        r = c.post("/api/auth/login", json={"email": "root@test.local", "password": "RootPass123!"})
        ha = {"Authorization": f"Bearer {r.json()['token']}"}
        tenants = c.get("/api/admin/tenants", headers=ha).json()
        acme = next(t for t in tenants if t["name"] == "Acme")
        assert c.patch(f"/api/admin/tenants/{acme['id']}", headers=ha, json={"plan": "pro", "status": "active"}).status_code == 200
        r = c.post(f"/api/devices/{discovered[15]['id']}/register", headers=h1, json={"name": "x"})
        assert r.status_code == 200
        assert c.get("/api/admin/stats", headers=ha).json()["devices"] == 16
        assert c.get("/api/admin/stats", headers=h1).status_code == 403

        # websocket: agent receives commands pushed in real time
        with c.websocket_connect("/ws/agent", headers={"X-API-Key": key1}) as agent_ws:
            r = c.post(f"/api/devices/{discovered[1]['id']}/commands", headers=h1, json={"action": "shutdown"})
            assert r.json()["status"] == "sent"
            msg = agent_ws.receive_json()
            assert msg["type"] == "command" and msg["action"] == "shutdown"
            agent_ws.send_json({"type": "command_result", "data": {"id": msg["id"], "status": "failed", "result": "auth"}})
            agent_ws.send_json({"type": "heartbeat", "data": {"hostname": "pi"}})
            assert agent_ws.receive_json()["type"] == "heartbeat_ack"
        alerts = c.get("/api/alerts", headers=h1).json()
        assert any(a["type"] == "command_failed" for a in alerts)


def test_offline_detection_opens_and_resolves_alert():
    from datetime import timedelta

    from app.database import SessionLocal
    from app.models import Device, utcnow
    from app.services import mark_stale_devices_offline

    with TestClient(app) as c:
        h, key = _register(c, "Initech", "o@initech.test", plan="pro")
        mac = "24:0a:c4:00:00:01"
        c.post("/api/agent/scan", headers={"X-API-Key": key}, json={"devices": [{"mac": mac, "ip": "10.1.0.5", "latency_ms": 2}]})
        dev = c.get("/api/devices", params={"registered": False}, headers=h).json()[0]
        c.post(f"/api/devices/{dev['id']}/register", headers=h, json={"name": "Sensor", "is_critical": True, "control_method": "webhook"})

        with SessionLocal() as db:
            d = db.get(Device, dev["id"])
            d.last_seen = utcnow() - timedelta(hours=1)
            db.commit()
            assert mark_stale_devices_offline(db) >= 1

        assert c.get(f"/api/devices/{dev['id']}", headers=h).json()["status"] == "offline"
        alerts = c.get("/api/alerts", headers=h).json()
        assert any(a["type"] == "device_offline" and a["severity"] == "critical" for a in alerts)

        # device reappears in a scan → online, alert resolved
        c.post("/api/agent/scan", headers={"X-API-Key": key}, json={"devices": [{"mac": mac, "ip": "10.1.0.5", "latency_ms": 2}]})
        assert c.get(f"/api/devices/{dev['id']}", headers=h).json()["status"] == "online"
        assert not any(a["type"] == "device_offline" for a in c.get("/api/alerts", headers=h).json())
        actions = [i["action"] for i in c.get("/api/audit", headers=h).json()["items"]]
        assert "device_offline" in actions and "device_online" in actions
