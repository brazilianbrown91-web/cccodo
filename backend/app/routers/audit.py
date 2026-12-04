from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import Principal, tenant_member
from ..models import AuditLog
from ..schemas import AuditOut

router = APIRouter(prefix="/api/audit", tags=["audit"])


@router.get("")
def list_audit(
    category: str | None = None,
    severity: str | None = None,
    q: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=50, le=500),
    offset: int = Query(default=0, ge=0),
    p: Principal = Depends(tenant_member()),
    db: Session = Depends(get_db),
):
    stmt = select(AuditLog).where(AuditLog.tenant_id == p.tenant_id)
    if category:
        stmt = stmt.where(AuditLog.category == category)
    if severity:
        stmt = stmt.where(AuditLog.severity == severity)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(AuditLog.target.ilike(like), AuditLog.actor.ilike(like), AuditLog.action.ilike(like)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(AuditLog.id.desc()).limit(limit).offset(offset))
    return {"total": total, "items": [AuditOut.model_validate(r).model_dump(mode="json") for r in rows]}
