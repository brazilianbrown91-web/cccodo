"""Super-admin (platform owner) endpoints."""
from __future__ import annotations

import time
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import Principal, require_superadmin
from ..models import Alert, AuditLog, Command, Device, Tenant, User, utcnow
from ..plans import PLANS
from ..realtime import hub
from ..schemas import AuditOut, TenantAdminUpdate, TenantOut
from ..security import generate_api_key
from ..services import agent_status, audit, plan_usage

router = APIRouter(prefix="/api/admin", tags=["admin"])
STARTED_AT = time.time()


def _tenant_row(db: Session, t: Tenant) -> dict:
    owner = db.scalar(select(User).where(User.tenant_id == t.id, User.role == "owner").order_by(User.id))
    return {
        **TenantOut.model_validate(t).model_dump(mode="json"),
        "usage": plan_usage(db, t),
        "agent": agent_status(t),
        "owner_email": owner.email if owner else None,
        "owner_name": owner.full_name if owner else None,
        "users": db.scalar(select(func.count()).select_from(User).where(User.tenant_id == t.id)) or 0,
        "offline": db.scalar(select(func.count()).select_from(Device).where(
            Device.tenant_id == t.id, Device.is_registered.is_(True), Device.status == "offline")) or 0,
        "mrr": PLANS.get(t.plan, PLANS["basic"])["price_usd"] if t.status == "active" else 0,
    }


@router.get("/stats")
def stats(_: Principal = Depends(require_superadmin), db: Session = Depends(get_db)):
    t0 = time.perf_counter()
    db.execute(text("SELECT 1"))
    db_latency = (time.perf_counter() - t0) * 1000
    tenants = db.scalars(select(Tenant)).all()
    since = utcnow() - timedelta(hours=24)
    by_plan = {k: 0 for k in PLANS}
    by_status = {"trial": 0, "active": 0, "suspended": 0}
    for t in tenants:
        by_plan[t.plan] = by_plan.get(t.plan, 0) + 1
        by_status[t.status] = by_status.get(t.status, 0) + 1
    return {
        "tenants": len(tenants),
        "tenants_by_plan": by_plan,
        "tenants_by_status": by_status,
        "mrr": sum(PLANS[t.plan]["price_usd"] for t in tenants if t.status == "active"),
        "devices": db.scalar(select(func.count()).select_from(Device).where(Device.is_registered.is_(True))) or 0,
        "devices_online": db.scalar(select(func.count()).select_from(Device).where(
            Device.is_registered.is_(True), Device.status.in_(["online", "warning"]))) or 0,
        "agents_online": sum(1 for t in tenants if agent_status(t)["online"]),
        "agents_ws": len(hub.agents),
        "dashboards_ws": sum(len(v) for v in hub.dashboards.values()),
        "commands_24h": db.scalar(select(func.count()).select_from(Command).where(Command.created_at >= since)) or 0,
        "commands_failed_24h": db.scalar(select(func.count()).select_from(Command).where(
            Command.created_at >= since, Command.status.in_(["failed", "expired"]))) or 0,
        "active_alerts": db.scalar(select(func.count()).select_from(Alert).where(Alert.resolved_at.is_(None))) or 0,
        "users": db.scalar(select(func.count()).select_from(User)) or 0,
        "health": {
            "status": "ok",
            "db": settings.database_url.split(":", 1)[0],
            "db_latency_ms": round(db_latency, 2),
            "uptime_seconds": int(time.time() - STARTED_AT),
            "monitor_enabled": settings.enable_monitor,
        },
    }


@router.get("/tenants")
def list_tenants(_: Principal = Depends(require_superadmin), db: Session = Depends(get_db)):
    return [_tenant_row(db, t) for t in db.scalars(select(Tenant).order_by(Tenant.id.desc()))]


@router.patch("/tenants/{tid}")
def update_tenant(tid: int, body: TenantAdminUpdate, p: Principal = Depends(require_superadmin), db: Session = Depends(get_db)):
    t = db.get(Tenant, tid)
    if not t:
        raise HTTPException(404, "الشركة غير موجودة")
    changes = body.model_dump(exclude_unset=True, exclude={"clear_override"})
    for k, v in changes.items():
        setattr(t, k, v)
    if body.clear_override:
        t.device_limit_override = None
    audit(db, t.id, "admin", "subscription_updated", t.name, actor=f"مالك المنصة <{p.user.email}>", user_id=p.user.id,
          severity="warning", details={**changes, "clear_override": body.clear_override})
    db.commit()
    return _tenant_row(db, t)


@router.post("/tenants/{tid}/api-key")
def reset_key(tid: int, p: Principal = Depends(require_superadmin), db: Session = Depends(get_db)):
    t = db.get(Tenant, tid)
    if not t:
        raise HTTPException(404, "الشركة غير موجودة")
    key, key_hash, prefix = generate_api_key()
    t.api_key_hash, t.api_key_prefix = key_hash, prefix
    audit(db, t.id, "admin", "api_key_regenerated", prefix, actor=f"مالك المنصة <{p.user.email}>", user_id=p.user.id, severity="warning")
    db.commit()
    return {"api_key": key, "prefix": prefix}


@router.delete("/tenants/{tid}", status_code=204)
def delete_tenant(tid: int, p: Principal = Depends(require_superadmin), db: Session = Depends(get_db)):
    t = db.get(Tenant, tid)
    if not t:
        raise HTTPException(404, "الشركة غير موجودة")
    audit(db, None, "admin", "tenant_deleted", t.name, actor=p.user.email, user_id=p.user.id, severity="critical")
    db.delete(t)
    db.commit()


@router.get("/audit")
def platform_audit(limit: int = 100, _: Principal = Depends(require_superadmin), db: Session = Depends(get_db)):
    rows = db.scalars(select(AuditLog).where(AuditLog.category.in_(["admin", "auth", "agent"]))
                      .order_by(AuditLog.id.desc()).limit(min(limit, 500)))
    return [AuditOut.model_validate(r).model_dump(mode="json") for r in rows]
