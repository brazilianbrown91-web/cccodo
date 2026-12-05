"""Create a demo company with branches, devices, events and an API key.

    python seed.py            # create (idempotent: skips if demo company exists)
    python seed.py --reset    # delete and recreate the demo company
"""
from __future__ import annotations

import random
import sys
from datetime import timedelta

from sqlalchemy import select

from app.database import Base, SessionLocal, engine
from app.main import ensure_superadmin
from app.models import AlertChannel, AuditLog, Branch, Device, Tenant, User, utcnow
from app.oui import lookup_vendor
from app.security import generate_api_key, hash_password

DEMO_EMAIL = "demo@netpulse.local"
DEMO_PASSWORD = "Demo1234!"

DEVICES = [
    # name, mac, ip, category, branch idx, method, critical, location
    ("راوتر الإنترنت الرئيسي", "4C:5E:0C:10:20:01", "192.168.1.1", "router", 0, "ssh", True, "غرفة الخوادم"),
    ("سويتش الطابق الأول", "00:1B:54:33:12:02", "192.168.1.2", "switch", 0, "snmp", True, "غرفة الخوادم"),
    ("نقطة وصول الاستقبال", "24:5A:4C:8A:11:03", "192.168.1.5", "ap", 0, "ssh", False, "الاستقبال"),
    ("خادم الملفات NAS", "00:11:32:AA:BB:04", "192.168.1.10", "server", 0, "ssh", True, "غرفة الخوادم"),
    ("طابعة المحاسبة", "3C:2A:F4:55:66:05", "192.168.1.40", "printer", 0, "snmp", False, "قسم المحاسبة"),
    ("طابعة الإدارة الملونة", "3C:D9:2B:77:88:06", "192.168.1.41", "printer", 0, "webhook", False, "مكتب المدير"),
    ("حاسب المدير العام", "F8:BC:12:01:02:07", "192.168.1.101", "computer", 0, "ssh", False, "مكتب المدير"),
    ("حاسب الاستقبال", "3C:18:A0:03:04:08", "192.168.1.102", "computer", 0, "wol", False, "الاستقبال"),
    ("Raspberry Pi — الوكيل المحلي", "B8:27:EB:12:34:09", "192.168.1.250", "sbc", 0, "ssh", True, "غرفة الخوادم"),
    ("كاميرا المدخل", "4C:BD:8F:21:22:0A", "192.168.1.60", "camera", 0, "webhook", False, "المدخل الرئيسي"),
    ("راوتر فرع جدة", "E8:94:F6:31:32:0B", "192.168.2.1", "router", 1, "ssh", True, "غرفة الشبكة"),
    ("حاسب خدمة العملاء 1", "54:EE:75:41:42:0C", "192.168.2.20", "computer", 1, "wol", False, "صالة العملاء"),
    ("حاسب خدمة العملاء 2", "54:EE:75:41:42:0D", "192.168.2.21", "computer", 1, "ssh", False, "صالة العملاء"),
    ("طابعة فرع جدة", "00:26:AB:51:52:0E", "192.168.2.40", "printer", 1, "snmp", False, "صالة العملاء"),
    ("Orange Pi — شاشة العرض", "02:81:1A:61:62:0F", "192.168.2.70", "sbc", 1, "ssh", False, "الواجهة"),
    ("مستشعر حرارة المستودع", "24:0A:C4:71:72:10", "192.168.3.30", "iot", 2, "webhook", True, "منطقة التخزين"),
    ("مقبس ذكي — الثلاجة", "E8:AB:FA:81:82:11", "192.168.3.31", "iot", 2, "webhook", False, "منطقة التبريد"),
    ("كاميرا المستودع", "3C:EF:8C:91:92:12", "192.168.3.60", "camera", 2, "webhook", False, "البوابة"),
    ("حاسب أمين المستودع", "B0:83:FE:A1:A2:13", "192.168.3.20", "computer", 2, "wol", False, "مكتب المستودع"),
]

DISCOVERED = [
    ("D8:F1:5B:B1:B2:14", "192.168.1.77", "tuya-plug"),
    ("A0:D3:C1:C1:C2:15", "192.168.1.88", "HP-LaserJet"),
    ("F0:18:9D:D1:D2:16", "192.168.1.120", "MacBook-Pro"),
    ("DA:A1:19:E1:E2:17", "192.168.1.133", None),
]


def seed(reset: bool = False) -> None:
    Base.metadata.create_all(engine)
    ensure_superadmin()
    with SessionLocal() as db:
        existing = db.scalar(select(User).where(User.email == DEMO_EMAIL))
        if existing and not reset:
            print("Demo company already exists. Use --reset to recreate.")
            return
        if existing:
            db.delete(db.get(Tenant, existing.tenant_id))
            db.commit()

        key, key_hash, prefix = generate_api_key()
        t = Tenant(name="شركة الأفق للتقنية", slug="alofuq-demo", plan="pro", status="active",
                   api_key_hash=key_hash, api_key_prefix=prefix)
        db.add(t)
        db.flush()
        db.add_all([
            User(tenant_id=t.id, email=DEMO_EMAIL, full_name="أحمد المدير", role="owner", password_hash=hash_password(DEMO_PASSWORD)),
            User(tenant_id=t.id, email="tech@netpulse.local", full_name="سارة الفنية", role="operator", password_hash=hash_password(DEMO_PASSWORD)),
        ])
        branches = [Branch(tenant_id=t.id, name=n, address=a) for n, a in
                    [("الفرع الرئيسي", "الرياض — حي العليا"), ("فرع جدة", "جدة — طريق الملك"), ("المستودع", "الرياض — المنطقة الصناعية")]]
        db.add_all(branches)
        db.flush()
        now = utcnow()
        rnd = random.Random(7)
        for name, mac, ip, cat, bi, method, critical, loc in DEVICES:
            status = rnd.choices(["online", "offline", "warning"], [0.8, 0.12, 0.08])[0]
            cfg = {}
            if method == "ssh":
                cfg = {"port": 22, "username": "admin"}
            elif method == "webhook":
                cfg = {"off_url": "http://192.168.1.200/relay/0?turn=off", "on_url": "http://192.168.1.200/relay/0?turn=on", "delay": 5}
            elif method == "snmp":
                cfg = {"community": "private", "oid": "1.3.6.1.4.1.9.2.9.9.0"}
            db.add(Device(tenant_id=t.id, branch_id=branches[bi].id, mac=mac, ip=ip, vendor=lookup_vendor(mac), name=name,
                          category=cat, location=loc, is_registered=True, is_critical=critical, control_method=method,
                          control_config=cfg, status=status, latency_ms=round(rnd.uniform(1, 40) if status == "online" else rnd.uniform(260, 600), 1),
                          first_seen=now - timedelta(days=30), last_seen=now - (timedelta(hours=3) if status == "offline" else timedelta(seconds=30)),
                          last_status_change=now - timedelta(minutes=rnd.randint(5, 900))))
        for mac, ip, host in DISCOVERED:
            db.add(Device(tenant_id=t.id, mac=mac, ip=ip, hostname=host, vendor=lookup_vendor(mac), status="online",
                          last_seen=now, first_seen=now - timedelta(minutes=rnd.randint(1, 120))))
        db.add(AlertChannel(tenant_id=t.id, type="telegram", name="مجموعة الدعم الفني",
                            config={"bot_token": "", "chat_id": ""}, enabled=False))
        for i, (action, target, sev) in enumerate([
            ("login", DEMO_EMAIL, "info"), ("device_offline", "حاسب خدمة العملاء 2", "warning"),
            ("command_reboot", "طابعة المحاسبة", "info"), ("command_success", "طابعة المحاسبة", "info"),
            ("device_discovered", "DA:A1:19:E1:E2:17", "info"),
        ]):
            db.add(AuditLog(tenant_id=t.id, actor="أحمد المدير" if action.startswith(("login", "command_r")) else "النظام",
                            category="command" if action.startswith("command") else ("auth" if action == "login" else "device"),
                            action=action, target=target, severity=sev, created_at=now - timedelta(minutes=60 - i * 10)))
        db.commit()
        print("Demo company created")
        print(f"  login:    {DEMO_EMAIL} / {DEMO_PASSWORD}")
        print(f"  API key:  {key}")
        print("  (paste the API key into agent/config.json)")


if __name__ == "__main__":
    seed(reset="--reset" in sys.argv)
