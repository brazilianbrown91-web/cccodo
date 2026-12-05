from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import Principal, tenant_member
from ..models import Alert, AlertChannel
from ..notifier import send_channel
from ..schemas import ChannelIn, ChannelOut
from ..services import alert_dict, audit, hub

router = APIRouter(prefix="/api/alerts", tags=["alerts"])

_SECRET_KEYS = {"bot_token", "secret"}


def _mask(ch: AlertChannel) -> dict:
    out = ChannelOut.model_validate(ch).model_dump(mode="json")
    out["config"] = {k: (f"••••{str(v)[-4:]}" if k in _SECRET_KEYS and v else v) for k, v in (ch.config or {}).items()}
    return out


@router.get("")
def list_alerts(active: bool = True, p: Principal = Depends(tenant_member()), db: Session = Depends(get_db)):
    stmt = select(Alert).where(Alert.tenant_id == p.tenant_id)
    if active:
        stmt = stmt.where(Alert.resolved_at.is_(None))
    return [alert_dict(a) for a in db.scalars(stmt.order_by(Alert.id.desc()).limit(200))]


@router.post("/{alert_id}/ack")
def acknowledge(alert_id: int, p: Principal = Depends(tenant_member("operator")), db: Session = Depends(get_db)):
    a = db.get(Alert, alert_id)
    if not a or a.tenant_id != p.tenant_id:
        raise HTTPException(404, "التنبيه غير موجود")
    a.acknowledged = True
    audit(db, p.tenant_id, "user", "alert_acknowledged", a.message, actor=p.actor, user_id=p.user.id)
    db.commit()
    data = alert_dict(a)
    hub.publish(p.tenant_id, "alert", data)
    return data


# ---------------------------------------------------------------- channels
def _channel(db: Session, p: Principal, cid: int) -> AlertChannel:
    ch = db.get(AlertChannel, cid)
    if not ch or ch.tenant_id != p.tenant_id:
        raise HTTPException(404, "قناة الإشعارات غير موجودة")
    return ch


@router.get("/channels")
def list_channels(p: Principal = Depends(tenant_member()), db: Session = Depends(get_db)):
    return [_mask(c) for c in db.scalars(select(AlertChannel).where(AlertChannel.tenant_id == p.tenant_id).order_by(AlertChannel.id))]


@router.post("/channels", status_code=201)
def create_channel(body: ChannelIn, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    if body.type == "webhook" and p.tenant.plan == "basic":
        raise HTTPException(402, "إشعارات Webhook متاحة في الباقة الاحترافية وما فوق")
    ch = AlertChannel(tenant_id=p.tenant_id, **body.model_dump())
    db.add(ch)
    db.flush()
    audit(db, p.tenant_id, "user", "channel_created", f"{ch.type}: {ch.name}", actor=p.actor, user_id=p.user.id)
    db.commit()
    return _mask(ch)


@router.patch("/channels/{cid}")
def update_channel(cid: int, body: ChannelIn, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    ch = _channel(db, p, cid)
    config = dict(ch.config or {})
    for k, v in body.config.items():
        if k in _SECRET_KEYS and isinstance(v, str) and v.startswith("••••"):
            continue  # masked value echoed back: keep stored secret
        config[k] = v
    ch.type, ch.name, ch.config = body.type, body.name, config
    ch.events, ch.critical_only, ch.enabled = body.events, body.critical_only, body.enabled
    audit(db, p.tenant_id, "user", "channel_updated", f"{ch.type}: {ch.name}", actor=p.actor, user_id=p.user.id)
    db.commit()
    return _mask(ch)


@router.delete("/channels/{cid}", status_code=204)
def delete_channel(cid: int, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    ch = _channel(db, p, cid)
    audit(db, p.tenant_id, "user", "channel_deleted", f"{ch.type}: {ch.name}", actor=p.actor, user_id=p.user.id)
    db.delete(ch)
    db.commit()


@router.post("/channels/{cid}/test")
def test_channel(cid: int, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    ch = _channel(db, p, cid)
    ok, info = send_channel(ch.type, ch.config or {}, "test", "✅ هذه رسالة اختبار من NetPulse — الإشعارات تعمل بنجاح.", p.tenant.name)
    return {"ok": ok, "info": info}
