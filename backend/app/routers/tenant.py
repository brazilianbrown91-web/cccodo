from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import Principal, tenant_member
from ..models import Alert, AuditLog, Branch, Command, Device, utcnow
from ..plans import PLANS
from ..schemas import AuditOut, TenantOut
from ..security import generate_api_key
from ..services import agent_status, audit, plan_usage

router = APIRouter(prefix="/api", tags=["tenant"])


@router.get("/plans")
def plans():
    return PLANS


@router.get("/dashboard/summary")
def summary(p: Principal = Depends(tenant_member()), db: Session = Depends(get_db)):
    tid = p.tenant_id
    devices = db.scalars(select(Device).where(Device.tenant_id == tid, Device.is_registered.is_(True))).all()
    by_status = {"online": 0, "offline": 0, "warning": 0, "unknown": 0}
    by_category: dict[str, int] = {}
    for d in devices:
        by_status[d.status] = by_status.get(d.status, 0) + 1
        by_category[d.category] = by_category.get(d.category, 0) + 1
    branches = []
    for b in db.scalars(select(Branch).where(Branch.tenant_id == tid).order_by(Branch.id)):
        own = [d for d in devices if d.branch_id == b.id]
        branches.append({"id": b.id, "name": b.name, "total": len(own),
                         "online": sum(d.status in ("online", "warning") for d in own),
                         "offline": sum(d.status == "offline" for d in own)})
    active_alerts = db.scalar(select(func.count()).select_from(Alert).where(
        Alert.tenant_id == tid, Alert.resolved_at.is_(None), Alert.acknowledged.is_(False))) or 0
    discovered = db.scalar(select(func.count()).select_from(Device).where(
        Device.tenant_id == tid, Device.is_registered.is_(False), Device.is_ignored.is_(False))) or 0
    since = utcnow() - timedelta(hours=24)
    commands_24h = db.scalar(select(func.count()).select_from(Command).where(Command.tenant_id == tid, Command.created_at >= since)) or 0
    recent = db.scalars(select(AuditLog).where(AuditLog.tenant_id == tid).order_by(AuditLog.id.desc()).limit(12))
    return {
        "total": len(devices),
        "online": by_status["online"],
        "offline": by_status["offline"],
        "warning": by_status["warning"],
        "unknown": by_status["unknown"],
        "alerts": active_alerts,
        "discovered": discovered,
        "commands_24h": commands_24h,
        "by_category": by_category,
        "branches": branches,
        "usage": plan_usage(db, p.tenant),
        "agent": agent_status(p.tenant),
        "recent_events": [AuditOut.model_validate(a).model_dump(mode="json") for a in recent],
    }


@router.get("/tenant")
def get_tenant(p: Principal = Depends(tenant_member()), db: Session = Depends(get_db)):
    return {"tenant": TenantOut.model_validate(p.tenant).model_dump(mode="json"), "usage": plan_usage(db, p.tenant),
            "agent": agent_status(p.tenant)}


class TenantPatch(BaseModel):
    name: str = Field(min_length=2, max_length=160)


@router.patch("/tenant")
def update_tenant(body: TenantPatch, p: Principal = Depends(tenant_member("owner")), db: Session = Depends(get_db)):
    p.tenant.name = body.name
    audit(db, p.tenant_id, "user", "company_updated", body.name, actor=p.actor, user_id=p.user.id)
    db.commit()
    return TenantOut.model_validate(p.tenant)


@router.post("/tenant/api-key")
def regenerate_api_key(p: Principal = Depends(tenant_member("owner")), db: Session = Depends(get_db)):
    key, key_hash, prefix = generate_api_key()
    p.tenant.api_key_hash, p.tenant.api_key_prefix = key_hash, prefix
    audit(db, p.tenant_id, "agent", "api_key_regenerated", prefix, actor=p.actor, user_id=p.user.id, severity="warning")
    db.commit()
    return {"api_key": key, "prefix": prefix}


@router.post("/agent/scan-now")
def scan_now(p: Principal = Depends(tenant_member("operator"))):
    """Ask the connected agent to scan immediately (only works over the WebSocket)."""
    from ..realtime import hub

    return {"sent": hub.push_to_agent(p.tenant_id, {"type": "scan_now"})}


@router.get("/agent/status")
def get_agent_status(p: Principal = Depends(tenant_member())):
    return agent_status(p.tenant)
