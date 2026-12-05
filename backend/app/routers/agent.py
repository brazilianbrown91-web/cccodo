"""REST API used by the local agent (authenticated with X-API-Key)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import get_agent_tenant
from ..models import Command, Device, Tenant, utcnow
from ..schemas import CommandResultIn, HeartbeatIn, ScanIn
from ..services import command_dict, hub, ingest_scan, touch_agent, update_command

router = APIRouter(prefix="/api/agent", tags=["agent"])


def agent_config(tenant: Tenant, db: Session) -> dict:
    registered = db.execute(select(Device.mac, Device.ip).where(Device.tenant_id == tenant.id, Device.is_registered.is_(True))).all()
    return {
        "tenant": tenant.name,
        "scan_interval": 60,
        "heartbeat_interval": 30,
        "command_poll_interval": 10,
        "registered": [{"mac": mac, "ip": ip} for mac, ip in registered],
    }


@router.post("/heartbeat")
def heartbeat(body: HeartbeatIn, request: Request, tenant: Tenant = Depends(get_agent_tenant), db: Session = Depends(get_db)):
    ip = body.local_ip or (request.client.host if request.client else None)
    touch_agent(db, tenant, hostname=body.hostname, version=body.version, ip=ip)
    return {"ok": True, "config": agent_config(tenant, db)}


@router.post("/scan")
def scan(body: ScanIn, tenant: Tenant = Depends(get_agent_tenant), db: Session = Depends(get_db)):
    touch_agent(db, tenant)
    return ingest_scan(db, tenant, body.devices, body.full_scan)


@router.get("/commands")
def poll_commands(tenant: Tenant = Depends(get_agent_tenant), db: Session = Depends(get_db)):
    touch_agent(db, tenant)
    cmds = db.scalars(select(Command).where(Command.tenant_id == tenant.id, Command.status == "pending").order_by(Command.id)).all()
    for c in cmds:
        c.status, c.sent_at = "sent", utcnow()
    db.commit()
    for c in cmds:
        hub.publish(tenant.id, "command", command_dict(c))
    return [c.payload for c in cmds]


@router.post("/commands/{command_id}/result")
def command_result(command_id: int, body: CommandResultIn, tenant: Tenant = Depends(get_agent_tenant), db: Session = Depends(get_db)):
    cmd = db.get(Command, command_id)
    if not cmd or cmd.tenant_id != tenant.id:
        raise HTTPException(404, "command not found")
    update_command(db, cmd, body.status, body.result)
    return {"ok": True, "status": cmd.status}


@router.get("/ping")
def ping(tenant: Tenant = Depends(get_agent_tenant)):
    return {"ok": True, "tenant": tenant.name, "offline_after_seconds": settings.offline_after_seconds}
