"""WebSocket endpoints.

/ws/dashboard?token=<JWT>     → live events for a tenant's dashboards (or all, for super admin)
/ws/agent  (X-API-Key header or ?api_key=) → bidirectional channel with the local agent
"""
from __future__ import annotations

import asyncio
import json
import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from ..database import SessionLocal
from ..deps import principal_from_token, tenant_from_api_key
from ..models import Command, utcnow
from ..realtime import hub
from ..schemas import CommandResultIn, HeartbeatIn, ScanIn
from ..services import command_dict, ingest_scan, touch_agent, update_command

router = APIRouter()
log = logging.getLogger("netpulse.ws")


@router.websocket("/ws/dashboard")
async def dashboard_ws(ws: WebSocket, token: str = ""):
    with SessionLocal() as db:
        principal = principal_from_token(token, db)
    if principal is None:
        await ws.close(code=4401)
        return
    tenant_id = principal.tenant.id if principal.tenant else None
    if tenant_id is None and principal.user.role != "superadmin":
        await ws.close(code=4403)
        return
    await ws.accept()
    await hub.add_dashboard(tenant_id, ws)
    try:
        while True:
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_text('{"event":"pong"}')
    except WebSocketDisconnect:
        pass
    finally:
        hub.remove_dashboard(tenant_id, ws)


def _flush_pending(tenant_id: int) -> list[dict]:
    with SessionLocal() as db:
        cmds = db.scalars(select(Command).where(Command.tenant_id == tenant_id, Command.status == "pending")).all()
        for c in cmds:
            c.status, c.sent_at = "sent", utcnow()
        db.commit()
        for c in cmds:
            hub.publish(tenant_id, "command", command_dict(c))
        return [c.payload for c in cmds]


def _handle_agent_message(tenant_id: int, msg: dict) -> dict | None:
    kind = msg.get("type")
    with SessionLocal() as db:
        from ..models import Tenant

        tenant = db.get(Tenant, tenant_id)
        if tenant is None:
            return None
        if kind == "heartbeat":
            hb = HeartbeatIn.model_validate(msg.get("data") or {})
            touch_agent(db, tenant, hostname=hb.hostname, version=hb.version, ip=hb.local_ip)
            return {"type": "heartbeat_ack"}
        if kind == "scan":
            body = ScanIn.model_validate(msg.get("data") or {})
            touch_agent(db, tenant)
            return {"type": "scan_ack", **ingest_scan(db, tenant, body.devices, body.full_scan)}
        if kind == "command_result":
            data = msg.get("data") or {}
            cmd = db.get(Command, int(data.get("id", 0)))
            if cmd and cmd.tenant_id == tenant_id:
                body = CommandResultIn.model_validate(data)
                update_command(db, cmd, body.status, body.result)
            return None
    return None


@router.websocket("/ws/agent")
async def agent_ws(ws: WebSocket, api_key: str = ""):
    key = ws.headers.get("x-api-key") or api_key
    with SessionLocal() as db:
        tenant = tenant_from_api_key(key, db)
        tenant_id = tenant.id if tenant and tenant.status != "suspended" else None
    if tenant_id is None:
        await ws.close(code=4401)
        return
    await ws.accept()
    old = hub.agents.get(tenant_id)
    if old is not None:
        try:
            await old.close(code=4000)
        except Exception:  # noqa: BLE001
            pass
    hub.agents[tenant_id] = ws
    log.info("agent connected tenant=%s", tenant_id)
    try:
        for payload in await asyncio.to_thread(_flush_pending, tenant_id):
            await ws.send_text(json.dumps(payload, default=str))
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue
            try:
                reply = await asyncio.to_thread(_handle_agent_message, tenant_id, msg)
            except Exception as exc:  # noqa: BLE001
                log.warning("bad agent message: %s", exc)
                reply = {"type": "error", "detail": str(exc)[:200]}
            if reply:
                await ws.send_text(json.dumps(reply, default=str))
    except WebSocketDisconnect:
        pass
    finally:
        if hub.agents.get(tenant_id) is ws:
            hub.agents.pop(tenant_id, None)
        log.info("agent disconnected tenant=%s", tenant_id)
