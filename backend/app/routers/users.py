from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import ROLE_RANK, Principal, tenant_member
from ..models import User
from ..schemas import UserCreate, UserOut, UserUpdate
from ..security import hash_password
from ..services import audit

router = APIRouter(prefix="/api/users", tags=["users"])


def _get(db: Session, p: Principal, uid: int) -> User:
    u = db.get(User, uid)
    if not u or u.tenant_id != p.tenant_id:
        raise HTTPException(404, "المستخدم غير موجود")
    return u


@router.get("", response_model=list[UserOut])
def list_users(p: Principal = Depends(tenant_member()), db: Session = Depends(get_db)):
    return db.scalars(select(User).where(User.tenant_id == p.tenant_id).order_by(User.id)).all()


@router.post("", response_model=UserOut, status_code=201)
def create_user(body: UserCreate, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    if ROLE_RANK[body.role] > ROLE_RANK[p.user.role]:
        raise HTTPException(403, "لا يمكنك منح صلاحية أعلى من صلاحيتك")
    if db.scalar(select(User.id).where(User.email == body.email.lower())):
        raise HTTPException(409, "البريد الإلكتروني مسجل مسبقاً")
    u = User(tenant_id=p.tenant_id, email=body.email.lower(), full_name=body.full_name,
             password_hash=hash_password(body.password), role=body.role)
    db.add(u)
    db.flush()
    audit(db, p.tenant_id, "user", "user_created", u.email, actor=p.actor, user_id=p.user.id, details={"role": u.role})
    db.commit()
    return u


@router.patch("/{uid}", response_model=UserOut)
def update_user(uid: int, body: UserUpdate, p: Principal = Depends(tenant_member("admin")), db: Session = Depends(get_db)):
    u = _get(db, p, uid)
    if u.role == "owner" and p.user.role != "owner":
        raise HTTPException(403, "لا يمكن تعديل مالك الحساب")
    if body.role and ROLE_RANK[body.role] > ROLE_RANK[p.user.role]:
        raise HTTPException(403, "لا يمكنك منح صلاحية أعلى من صلاحيتك")
    if u.id == p.user.id and (body.is_active is False or (body.role and body.role != u.role)):
        raise HTTPException(400, "لا يمكنك تعطيل حسابك أو تغيير صلاحيتك")
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(u, k, v)
    audit(db, p.tenant_id, "user", "user_updated", u.email, actor=p.actor, user_id=p.user.id,
          details=body.model_dump(exclude_unset=True))
    db.commit()
    return u


@router.delete("/{uid}", status_code=204)
def delete_user(uid: int, p: Principal = Depends(tenant_member("owner")), db: Session = Depends(get_db)):
    u = _get(db, p, uid)
    if u.id == p.user.id:
        raise HTTPException(400, "لا يمكنك حذف حسابك")
    audit(db, p.tenant_id, "user", "user_deleted", u.email, actor=p.actor, user_id=p.user.id, severity="warning")
    db.delete(u)
    db.commit()
