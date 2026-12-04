from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import Principal, tenant_member
from ..models import Branch, Device
from ..schemas import BranchIn, BranchOut
from ..services import audit

router = APIRouter(prefix="/api/branches", tags=["branches"])


def _get(db: Session, p: Principal, branch_id: int) -> Branch:
    b = db.get(Branch, branch_id)
    if not b or b.tenant_id != p.tenant_id:
        raise HTTPException(404, "الفرع غير موجود")
    return b


@router.get("", response_model=list[BranchOut])
def list_branches(p: Principal = Depends(tenant_member()), db: Session = Depends(get_db)):
    counts = dict(
        (row[0], (row[1], row[2]))
        for row in db.execute(
            select(
                Device.branch_id,
                func.count(),
                func.sum(case((Device.status.in_(["online", "warning"]), 1), else_=0)),
            )
            .where(Device.tenant_id == p.tenant_id, Device.is_registered.is_(True))
            .group_by(Device.branch_id)
        )
    )
    out = []
    for b in db.scalars(select(Branch).where(Branch.tenant_id == p.tenant_id).order_by(Branch.id)):
        item = BranchOut.model_validate(b)
        item.device_count, item.online_count = (counts.get(b.id) or (0, 0))
        item.online_count = int(item.online_count or 0)
        out.append(item)
    return out


@router.post("", response_model=BranchOut, status_code=201)
def create_branch(body: BranchIn, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    b = Branch(tenant_id=p.tenant_id, name=body.name, address=body.address)
    db.add(b)
    db.flush()
    audit(db, p.tenant_id, "user", "branch_created", b.name, actor=p.actor, user_id=p.user.id)
    db.commit()
    return BranchOut.model_validate(b)


@router.patch("/{branch_id}", response_model=BranchOut)
def update_branch(branch_id: int, body: BranchIn, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    b = _get(db, p, branch_id)
    b.name, b.address = body.name, body.address
    audit(db, p.tenant_id, "user", "branch_updated", b.name, actor=p.actor, user_id=p.user.id)
    db.commit()
    return BranchOut.model_validate(b)


@router.delete("/{branch_id}", status_code=204)
def delete_branch(branch_id: int, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    b = _get(db, p, branch_id)
    audit(db, p.tenant_id, "user", "branch_deleted", b.name, actor=p.actor, user_id=p.user.id, severity="warning")
    db.delete(b)
    db.commit()
