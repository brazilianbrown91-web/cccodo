"""Domain logic shared by routers, the agent API and the background monitor."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import notifier
from .config import settings
from .models import Alert, AuditLog, Command, Device, Tenant, utcnow
from .oui import guess_category, lookup_vendor, normalize_mac
from .plans import device_limit
from .realtime import hub
from .schemas import AlertOut, AuditOut, CommandOut, DeviceOut

ACTION_LABELS = {
    "reboot": "إعادة تشغيل",
    "shutdown": "إيقاف تشغيل",
    "power_cycle": "إعادة ضبط الطاقة",
    "wol": "تشغيل عبر Wake-on-LAN",
}

# Which control methods can perform which action.
ACTION_METHODS = {
    "reboot": {"ssh", "snmp", "webhook"},
    "shutdown": {"ssh", "snmp", "webhook"},
    "power_cycle": {"webhook", "snmp"},
    "wol": {"none", "ssh", "snmp", "wol", "webhook"},
}


def aware(dt: datetime | None) -> datetime | None:
    """SQLite drops tzinfo; treat naive datetimes as UTC."""
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


# ---------------------------------------------------------------- serializers
def device_dict(d: Device) -> dict[str, Any]:
    out = DeviceOut.model_validate(d)
    out.branch_name = d.branch.name if d.branch else None
    return out.model_dump(mode="json")


def command_dict(c: Command) -> dict[str, Any]:
    out = CommandOut.model_validate(c)
    out.device_name = (c.device.name or c.device.hostname or c.device.mac) if c.device else None
    out.requested_by_name = c.requester.full_name if c.requester else None
    return out.model_dump(mode="json")


def alert_dict(a: Alert) -> dict[str, Any]:
    out = AlertOut.model_validate(a)
    out.device_name = (a.device.name or a.device.mac) if a.device else None
    return out.model_dump(mode="json")


def device_label(d: Device) -> str:
    return d.name or d.hostname or d.mac


# ---------------------------------------------------------------- audit
def audit(
    db: Session,
    tenant_id: int | None,
    category: str,
    action: str,
    target: str | None = None,
    *,
    actor: str = "النظام",
    user_id: int | None = None,
    severity: str = "info",
    details: dict[str, Any] | None = None,
) -> AuditLog:
    entry = AuditLog(
        tenant_id=tenant_id,
        user_id=user_id,
        actor=actor,
        category=category,
        action=action,
        target=target,
        severity=severity,
        details=details or {},
    )
    db.add(entry)
    db.flush()
    if tenant_id is not None:
        hub.publish(tenant_id, "audit", AuditOut.model_validate(entry).model_dump(mode="json"))
    return entry


# ---------------------------------------------------------------- plans
def plan_usage(db: Session, tenant: Tenant) -> dict[str, Any]:
    used = db.scalar(
        select(func.count()).select_from(Device).where(Device.tenant_id == tenant.id, Device.is_registered.is_(True))
    ) or 0
    return {"plan": tenant.plan, "used": used, "limit": device_limit(tenant.plan, tenant.device_limit_override)}


def ensure_capacity(db: Session, tenant: Tenant) -> None:
    usage = plan_usage(db, tenant)
    if usage["limit"] is not None and usage["used"] >= usage["limit"]:
        raise HTTPException(
            status.HTTP_402_PAYMENT_REQUIRED,
            f"وصلت إلى الحد الأقصى لباقتك ({usage['used']} / {usage['limit']} جهاز). قم بترقية الباقة لإضافة المزيد.",
        )


# ---------------------------------------------------------------- alerts
def open_alert(db: Session, tenant_id: int, type_: str, message: str, severity: str, device: Device | None = None) -> Alert:
    existing = db.scalar(
        select(Alert).where(
            Alert.tenant_id == tenant_id,
            Alert.type == type_,
            Alert.device_id == (device.id if device else None),
            Alert.resolved_at.is_(None),
        )
    )
    if existing:
        return existing
    alert = Alert(tenant_id=tenant_id, type=type_, message=message, severity=severity, device=device)
    db.add(alert)
    db.flush()
    hub.publish(tenant_id, "alert", alert_dict(alert))
    return alert


def resolve_alerts(db: Session, tenant_id: int, type_: str, device: Device | None = None) -> None:
    q = select(Alert).where(Alert.tenant_id == tenant_id, Alert.type == type_, Alert.resolved_at.is_(None))
    q = q.where(Alert.device_id == device.id) if device else q.where(Alert.device_id.is_(None))
    for alert in db.scalars(q):
        alert.resolved_at = utcnow()
        hub.publish(tenant_id, "alert", alert_dict(alert))


# ---------------------------------------------------------------- device status
def set_device_status(db: Session, device: Device, new_status: str, *, reason: str = "") -> None:
    old = device.status
    if old == new_status:
        return
    device.status = new_status
    device.last_status_change = utcnow()
    if not device.is_registered or device.is_ignored:
        return
    label = device_label(device)
    tid = device.tenant_id
    if new_status == "offline":
        sev = "critical" if device.is_critical else "warning"
        audit(db, tid, "device", "device_offline", label, severity=sev, details={"ip": device.ip, "reason": reason})
        open_alert(db, tid, "device_offline", f"الجهاز «{label}» غير متصل", sev, device)
        notifier.notify_async(tid, "device_offline", f"🔴 الجهاز «{label}» ({device.ip or device.mac}) أصبح غير متصل", device.is_critical)
    elif new_status in {"online", "warning"} and old in {"offline", "unknown"}:
        audit(db, tid, "device", "device_online", label, details={"ip": device.ip})
        resolve_alerts(db, tid, "device_offline", device)
        if old == "offline":
            notifier.notify_async(tid, "device_online", f"🟢 الجهاز «{label}» عاد للاتصال", device.is_critical)
    if new_status == "warning":
        open_alert(db, tid, "high_latency", f"زمن استجابة مرتفع للجهاز «{label}» ({device.latency_ms or 0:.0f}ms)", "warning", device)
    elif old == "warning":
        resolve_alerts(db, tid, "high_latency", device)


def ingest_scan(db: Session, tenant: Tenant, items: list[Any], full_scan: bool = True) -> dict[str, int]:
    now = utcnow()
    known = {d.mac: d for d in db.scalars(select(Device).where(Device.tenant_id == tenant.id))}
    created = updated = 0
    changed: list[Device] = []
    for item in items:
        try:
            mac = normalize_mac(item.mac)
        except ValueError:
            continue
        if mac in {"FF:FF:FF:FF:FF:FF", "00:00:00:00:00:00"}:
            continue
        device = known.get(mac)
        if device is None:
            vendor = item.vendor or lookup_vendor(mac)
            device = Device(
                tenant_id=tenant.id,
                mac=mac,
                vendor=vendor,
                category=guess_category(vendor, item.hostname),
                status="online",
                first_seen=now,
            )
            db.add(device)
            known[mac] = device
            created += 1
            changed.append(device)
            audit(db, tenant.id, "device", "device_discovered", mac, details={"ip": item.ip, "vendor": vendor})
        else:
            updated += 1
        if item.ip and device.ip != item.ip:
            if device.ip and device.is_registered:
                audit(db, tenant.id, "device", "ip_changed", device_label(device), details={"from": device.ip, "to": item.ip})
            device.ip = item.ip
            changed.append(device)
        if item.hostname:
            device.hostname = item.hostname
        device.latency_ms = item.latency_ms
        device.last_seen = now
        new_status = "warning" if (item.latency_ms or 0) > settings.warning_latency_ms else "online"
        if device.status != new_status:
            set_device_status(db, device, new_status, reason="scan")
            changed.append(device)
    db.flush()
    db.commit()
    if changed:
        hub.publish(tenant.id, "devices", [device_dict(d) for d in {d.id: d for d in changed}.values()])
    hub.publish(tenant.id, "scan", {"count": len(items), "created": created, "at": now.isoformat()})
    return {"received": len(items), "created": created, "updated": updated}


def mark_stale_devices_offline(db: Session) -> int:
    cutoff = utcnow() - timedelta(seconds=settings.offline_after_seconds)
    stale = db.scalars(
        select(Device).where(
            Device.status.in_(["online", "warning"]),
            Device.last_seen.is_not(None),
            Device.last_seen < cutoff,
        )
    ).all()
    by_tenant: dict[int, list[Device]] = {}
    for device in stale:
        set_device_status(db, device, "offline", reason="not seen in scans")
        by_tenant.setdefault(device.tenant_id, []).append(device)
    db.commit()
    for tid, devices in by_tenant.items():
        hub.publish(tid, "devices", [device_dict(d) for d in devices])
    return len(stale)


def touch_agent(db: Session, tenant: Tenant, *, hostname: str | None = None, version: str | None = None, ip: str | None = None) -> None:
    was_alerted = tenant.agent_alerted
    first_contact = tenant.agent_last_seen is None
    tenant.agent_last_seen = utcnow()
    tenant.agent_hostname = hostname or tenant.agent_hostname
    tenant.agent_version = version or tenant.agent_version
    tenant.agent_ip = ip or tenant.agent_ip
    if was_alerted or first_contact:
        tenant.agent_alerted = False
        resolve_alerts(db, tenant.id, "agent_offline")
        audit(db, tenant.id, "agent", "agent_online", tenant.agent_hostname, details={"version": tenant.agent_version})
        if was_alerted:
            notifier.notify_async(tenant.id, "agent_online", f"🟢 الوكيل المحلي «{tenant.agent_hostname}» عاد للاتصال", True)
    db.commit()
    hub.publish(tenant.id, "agent", agent_status(tenant))


def agent_status(tenant: Tenant) -> dict[str, Any]:
    last = aware(tenant.agent_last_seen)
    online = bool(last and (utcnow() - last).total_seconds() < settings.agent_offline_seconds) or hub.agent_connected(tenant.id)
    return {
        "online": online,
        "websocket": hub.agent_connected(tenant.id),
        "last_seen": last.isoformat() if last else None,
        "hostname": tenant.agent_hostname,
        "version": tenant.agent_version,
        "ip": tenant.agent_ip,
    }


def check_agents(db: Session) -> None:
    cutoff = utcnow() - timedelta(seconds=settings.agent_offline_seconds)
    for tenant in db.scalars(select(Tenant).where(Tenant.agent_last_seen.is_not(None), Tenant.agent_alerted.is_(False))):
        if aware(tenant.agent_last_seen) < cutoff and not hub.agent_connected(tenant.id):
            tenant.agent_alerted = True
            open_alert(db, tenant.id, "agent_offline", f"الوكيل المحلي «{tenant.agent_hostname or '-'}» لا يستجيب", "critical")
            audit(db, tenant.id, "agent", "agent_offline", tenant.agent_hostname, severity="critical")
            notifier.notify_async(tenant.id, "agent_offline", f"🔴 الوكيل المحلي «{tenant.agent_hostname or '-'}» غير متصل — لا يمكن مراقبة الشبكة", True)
            hub.publish(tenant.id, "agent", agent_status(tenant))
    db.commit()


# ---------------------------------------------------------------- commands
def command_payload(cmd: Command) -> dict[str, Any]:
    d = cmd.device
    return {
        "type": "command",
        "id": cmd.id,
        "action": cmd.action,
        "device": {
            "id": d.id,
            "mac": d.mac,
            "ip": d.ip,
            "name": d.name,
            "control_method": d.control_method,
            "control_config": d.control_config or {},
        },
    }


def create_command(db: Session, tenant: Tenant, device: Device, action: str, *, user_id: int | None, actor: str) -> Command:
    if not device.is_registered:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "يجب تسجيل الجهاز قبل التحكم به")
    allowed = ACTION_METHODS[action]
    if device.control_method not in allowed:
        methods = "، ".join(sorted(m for m in allowed if m != "none"))
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            f"إجراء «{ACTION_LABELS[action]}» غير مدعوم لطريقة التحكم الحالية ({device.control_method}). الطرق المدعومة: {methods}",
        )
    if action == "wol" and device.status == "online":
        raise HTTPException(status.HTTP_409_CONFLICT, "الجهاز متصل بالفعل")
    active = db.scalar(
        select(Command).where(Command.device_id == device.id, Command.status.in_(["pending", "sent", "running"]))
    )
    if active:
        raise HTTPException(status.HTTP_409_CONFLICT, "يوجد أمر قيد التنفيذ لهذا الجهاز")
    cmd = Command(tenant_id=tenant.id, device=device, action=action, requested_by=user_id)
    db.add(cmd)
    db.flush()
    cmd.payload = command_payload(cmd)
    severity = "warning" if action in {"shutdown", "power_cycle"} else "info"
    audit(db, tenant.id, "command", f"command_{action}", device_label(device), actor=actor, user_id=user_id,
          severity=severity, details={"command_id": cmd.id})
    if hub.push_to_agent(tenant.id, cmd.payload):
        cmd.status = "sent"
        cmd.sent_at = utcnow()
    db.commit()
    db.refresh(cmd)
    hub.publish(tenant.id, "command", command_dict(cmd))
    return cmd


def update_command(db: Session, cmd: Command, new_status: str, result: str | None) -> Command:
    if cmd.status in {"success", "failed", "expired"}:
        return cmd
    cmd.status = new_status
    if result:
        cmd.result = result[:4000]
    if cmd.sent_at is None:
        cmd.sent_at = utcnow()
    label = device_label(cmd.device)
    if new_status in {"success", "failed"}:
        cmd.completed_at = utcnow()
        audit(db, cmd.tenant_id, "command", f"command_{new_status}", label,
              severity="info" if new_status == "success" else "warning",
              details={"command_id": cmd.id, "action": cmd.action, "result": cmd.result})
        if new_status == "failed":
            open_alert(db, cmd.tenant_id, "command_failed", f"فشل تنفيذ «{ACTION_LABELS[cmd.action]}» على «{label}»", "warning", cmd.device)
            notifier.notify_async(cmd.tenant_id, "command_failed", f"⚠️ فشل تنفيذ «{ACTION_LABELS[cmd.action]}» على «{label}»: {cmd.result or ''}", cmd.device.is_critical)
    db.commit()
    hub.publish(cmd.tenant_id, "command", command_dict(cmd))
    return cmd


def expire_commands(db: Session) -> int:
    cutoff = utcnow() - timedelta(seconds=settings.command_ttl_seconds)
    stale = db.scalars(select(Command).where(Command.status.in_(["pending", "sent"]), Command.created_at < cutoff)).all()
    for cmd in stale:
        cmd.status = "expired"
        cmd.completed_at = utcnow()
        cmd.result = "انتهت المهلة: لم يستلم الوكيل المحلي الأمر"
        audit(db, cmd.tenant_id, "command", "command_expired", device_label(cmd.device), severity="warning",
              details={"command_id": cmd.id})
    db.commit()
    for cmd in stale:
        hub.publish(cmd.tenant_id, "command", command_dict(cmd))
    return len(stale)
