"""Authentication dependencies and tenant scoping."""
from __future__ import annotations

from dataclasses import dataclass

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import get_db
from .models import Tenant, User
from .security import decode_token, hash_api_key

ROLE_RANK = {"viewer": 0, "operator": 1, "admin": 2, "owner": 3, "superadmin": 4}


@dataclass
class Principal:
    user: User
    tenant: Tenant | None

    @property
    def tenant_id(self) -> int:
        if self.tenant is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "هذا الإجراء يتطلب حساب شركة")
        return self.tenant.id

    @property
    def actor(self) -> str:
        return f"{self.user.full_name} <{self.user.email}>"


def _unauthorized(msg: str = "غير مصرح") -> HTTPException:
    return HTTPException(status.HTTP_401_UNAUTHORIZED, msg, headers={"WWW-Authenticate": "Bearer"})


def principal_from_token(token: str, db: Session) -> Principal | None:
    payload = decode_token(token)
    if not payload:
        return None
    user = db.get(User, int(payload["sub"]))
    if not user or not user.is_active:
        return None
    tenant = db.get(Tenant, user.tenant_id) if user.tenant_id else None
    return Principal(user=user, tenant=tenant)


def get_principal(authorization: str = Header(default=""), db: Session = Depends(get_db)) -> Principal:
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise _unauthorized()
    principal = principal_from_token(token, db)
    if principal is None:
        raise _unauthorized("انتهت الجلسة، يرجى تسجيل الدخول مجدداً")
    return principal


def require_role(min_role: str):
    def checker(p: Principal = Depends(get_principal)) -> Principal:
        if ROLE_RANK.get(p.user.role, -1) < ROLE_RANK[min_role]:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "ليست لديك صلاحية لتنفيذ هذا الإجراء")
        if p.user.role != "superadmin" and p.tenant is None:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "لا توجد شركة مرتبطة بالحساب")
        if p.tenant is not None and p.tenant.status == "suspended" and min_role != "viewer":
            raise HTTPException(status.HTTP_402_PAYMENT_REQUIRED, "الاشتراك موقوف، يرجى التواصل مع الدعم")
        return p

    return checker


def tenant_member(min_role: str = "viewer"):
    """Like require_role but also requires the principal to belong to a tenant."""
    inner = require_role(min_role)

    def checker(p: Principal = Depends(inner)) -> Principal:
        if p.tenant is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "هذا الإجراء متاح لحسابات الشركات فقط")
        return p

    return checker


def require_superadmin(p: Principal = Depends(get_principal)) -> Principal:
    if p.user.role != "superadmin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "لوحة المالك فقط")
    return p


def tenant_from_api_key(key: str | None, db: Session) -> Tenant | None:
    if not key:
        return None
    return db.scalar(select(Tenant).where(Tenant.api_key_hash == hash_api_key(key.strip())))


def get_agent_tenant(x_api_key: str = Header(default=""), db: Session = Depends(get_db)) -> Tenant:
    tenant = tenant_from_api_key(x_api_key, db)
    if tenant is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid TENANT_API_KEY")
    if tenant.status == "suspended":
        raise HTTPException(status.HTTP_402_PAYMENT_REQUIRED, "Subscription suspended")
    return tenant
