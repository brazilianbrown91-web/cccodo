from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import Principal, tenant_member
from ..models import Branch, Command, Device, utcnow
from ..oui import lookup_vendor, normalize_mac
from ..schemas import CommandIn, DeviceCreate, DeviceRegister, DeviceUpdate
from ..services import (audit, command_dict, create_command, device_dict, device_label, ensure_capacity,
                        hub, resolve_alerts)

router = APIRouter(prefix="/api", tags=["devices"])


def _get(db: Session, p: Principal, device_id: int) -> Device:
    d = db.get(Device, device_id)
    if not d or d.tenant_id != p.tenant_id:
        raise HTTPException(404, "الجهاز غير موجود")
    return d


def _check_branch(db: Session, p: Principal, branch_id: int | None) -> None:
    if branch_id is not None:
        b = db.get(Branch, branch_id)
        if not b or b.tenant_id != p.tenant_id:
            raise HTTPException(400, "الفرع غير صالح")


def _apply(d: Device, body: DeviceUpdate) -> None:
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(d, field, value)


@router.get("/devices")
def list_devices(
    registered: bool = True,
    branch_id: int | None = None,
    category: str | None = None,
    status: str | None = None,
    q: str | None = Query(default=None, max_length=100),
    p: Principal = Depends(tenant_member()),
    db: Session = Depends(get_db),
):
    stmt = select(Device).where(Device.tenant_id == p.tenant_id, Device.is_registered.is_(registered))
    if not registered:
        stmt = stmt.where(Device.is_ignored.is_(False))
    if branch_id:
        stmt = stmt.where(Device.branch_id == branch_id)
    if category:
        stmt = stmt.where(Device.category == category)
    if status:
        stmt = stmt.where(Device.status == status)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(Device.name.ilike(like), Device.ip.ilike(like), Device.mac.ilike(like),
                              Device.vendor.ilike(like), Device.hostname.ilike(like), Device.location.ilike(like)))
    order = Device.name if registered else Device.first_seen.desc()
    return [device_dict(d) for d in db.scalars(stmt.order_by(order))]


@router.post("/devices", status_code=201)
def add_device(body: DeviceCreate, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    try:
        mac = normalize_mac(body.mac)
    except ValueError:
        raise HTTPException(400, "عنوان MAC غير صالح") from None
    _check_branch(db, p, body.branch_id)
    d = db.scalar(select(Device).where(Device.tenant_id == p.tenant_id, Device.mac == mac))
    if d and d.is_registered:
        raise HTTPException(409, "الجهاز مسجل مسبقاً")
    ensure_capacity(db, p.tenant)
    if d is None:
        d = Device(tenant_id=p.tenant_id, mac=mac, vendor=lookup_vendor(mac), status="unknown")
        db.add(d)
    _apply(d, body)
    d.ip = body.ip or d.ip
    d.is_registered, d.is_ignored = True, False
    db.flush()
    audit(db, p.tenant_id, "device", "device_registered", device_label(d), actor=p.actor, user_id=p.user.id,
          details={"mac": mac, "manual": True})
    db.commit()
    data = device_dict(d)
    hub.publish(p.tenant_id, "devices", [data])
    return data


@router.get("/devices/{device_id}")
def get_device(device_id: int, p: Principal = Depends(tenant_member()), db: Session = Depends(get_db)):
    return device_dict(_get(db, p, device_id))


@router.patch("/devices/{device_id}")
def update_device(device_id: int, body: DeviceUpdate, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    d = _get(db, p, device_id)
    _check_branch(db, p, body.branch_id)
    _apply(d, body)
    audit(db, p.tenant_id, "device", "device_updated", device_label(d), actor=p.actor, user_id=p.user.id,
          details={k: v for k, v in body.model_dump(exclude_unset=True).items() if k != "control_config"})
    db.commit()
    data = device_dict(d)
    hub.publish(p.tenant_id, "devices", [data])
    return data


@router.post("/devices/{device_id}/register")
def register_device(device_id: int, body: DeviceRegister, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    d = _get(db, p, device_id)
    if d.is_registered:
        raise HTTPException(409, "الجهاز مسجل مسبقاً")
    _check_branch(db, p, body.branch_id)
    ensure_capacity(db, p.tenant)
    _apply(d, body)
    d.is_registered, d.is_ignored = True, False
    audit(db, p.tenant_id, "device", "device_registered", device_label(d), actor=p.actor, user_id=p.user.id,
          details={"mac": d.mac, "ip": d.ip, "control_method": d.control_method})
    db.commit()
    data = device_dict(d)
    hub.publish(p.tenant_id, "devices", [data])
    return data


@router.post("/devices/{device_id}/ignore")
def ignore_device(device_id: int, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    d = _get(db, p, device_id)
    d.is_ignored = True
    audit(db, p.tenant_id, "device", "device_ignored", d.mac, actor=p.actor, user_id=p.user.id)
    db.commit()
    data = device_dict(d)
    hub.publish(p.tenant_id, "devices", [data])
    return data


@router.post("/devices/{device_id}/unregister")
def unregister_device(device_id: int, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    d = _get(db, p, device_id)
    d.is_registered = False
    for t in ("device_offline", "high_latency"):
        resolve_alerts(db, p.tenant_id, t, d)
    audit(db, p.tenant_id, "device", "device_unregistered", device_label(d), actor=p.actor, user_id=p.user.id, severity="warning")
    db.commit()
    data = device_dict(d)
    hub.publish(p.tenant_id, "devices", [data])
    return data


@router.delete("/devices/{device_id}", status_code=204)
def delete_device(device_id: int, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    d = _get(db, p, device_id)
    audit(db, p.tenant_id, "device", "device_deleted", device_label(d), actor=p.actor, user_id=p.user.id, severity="warning")
    db.delete(d)
    db.commit()
    hub.publish(p.tenant_id, "device_deleted", {"id": device_id})


# ------------------------------------------------------------------ commands
@router.post("/devices/{device_id}/commands", status_code=201)
def run_command(device_id: int, body: CommandIn, p: Principal = Depends(tenant_member("operator")), db: Session = Depends(get_db)):
    d = _get(db, p, device_id)
    cmd = create_command(db, p.tenant, d, body.action, user_id=p.user.id, actor=p.actor)
    return command_dict(cmd)


@router.get("/devices/{device_id}/commands")
def device_commands(device_id: int, p: Principal = Depends(tenant_member()), db: Session = Depends(get_db)):
    _get(db, p, device_id)
    rows = db.scalars(select(Command).where(Command.device_id == device_id).order_by(Command.id.desc()).limit(50))
    return [command_dict(c) for c in rows]


@router.get("/commands")
def recent_commands(limit: int = Query(default=50, le=200), p: Principal = Depends(tenant_member()), db: Session = Depends(get_db)):
    rows = db.scalars(select(Command).where(Command.tenant_id == p.tenant_id).order_by(Command.id.desc()).limit(limit))
    return [command_dict(c) for c in rows]


@router.post("/commands/{command_id}/cancel")
def cancel_command(command_id: int, p: Principal = Depends(tenant_member("operator")), db: Session = Depends(get_db)):
    cmd = db.get(Command, command_id)
    if not cmd or cmd.tenant_id != p.tenant_id:
        raise HTTPException(404, "الأمر غير موجود")
    if cmd.status not in {"pending", "sent"}:
        raise HTTPException(409, "لا يمكن إلغاء أمر قيد التنفيذ أو منتهٍ")
    cmd.status, cmd.completed_at, cmd.result = "failed", utcnow(), "أُلغي بواسطة المستخدم"
    audit(db, p.tenant_id, "command", "command_cancelled", device_label(cmd.device), actor=p.actor, user_id=p.user.id)
    db.commit()
    data = command_dict(cmd)
    hub.publish(p.tenant_id, "command", data)
    return data
