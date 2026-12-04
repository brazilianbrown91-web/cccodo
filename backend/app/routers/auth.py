from __future__ import annotations

import re
import secrets

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import Principal, get_principal
from ..models import Branch, Tenant, User, utcnow
from ..plans import PLANS
from ..schemas import AuthOut, LoginIn, RegisterIn, TenantOut, UserOut
from ..security import create_token, generate_api_key, hash_password, verify_password
from ..services import audit, plan_usage

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _slugify(name: str, db: Session) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "company"
    slug = base[:60]
    while db.scalar(select(Tenant.id).where(Tenant.slug == slug)):
        slug = f"{base[:52]}-{secrets.token_hex(3)}"
    return slug


@router.post("/register", response_model=AuthOut, status_code=201)
def register(body: RegisterIn, db: Session = Depends(get_db)):
    email = body.email.lower()
    if db.scalar(select(User.id).where(User.email == email)):
        raise HTTPException(status.HTTP_409_CONFLICT, "البريد الإلكتروني مسجل مسبقاً")
    key, key_hash, prefix = generate_api_key()
    tenant = Tenant(name=body.company_name, slug=_slugify(body.company_name, db), plan=body.plan,
                    status="trial", api_key_hash=key_hash, api_key_prefix=prefix)
    db.add(tenant)
    db.flush()
    user = User(tenant_id=tenant.id, email=email, full_name=body.full_name,
                password_hash=hash_password(body.password), role="owner", last_login=utcnow())
    db.add_all([user, Branch(tenant_id=tenant.id, name="الفرع الرئيسي")])
    db.flush()
    audit(db, tenant.id, "auth", "company_registered", tenant.name, actor=body.full_name, user_id=user.id,
          details={"plan": body.plan})
    db.commit()
    return AuthOut(token=create_token(user.id, tenant.id, user.role), user=UserOut.model_validate(user),
                   tenant=TenantOut.model_validate(tenant), api_key=key)


@router.post("/login", response_model=AuthOut)
def login(body: LoginIn, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "البريد الإلكتروني أو كلمة المرور غير صحيحة")
    if not user.is_active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "الحساب معطل")
    user.last_login = utcnow()
    tenant = db.get(Tenant, user.tenant_id) if user.tenant_id else None
    audit(db, user.tenant_id, "auth", "login", user.email, actor=user.full_name, user_id=user.id)
    db.commit()
    return AuthOut(token=create_token(user.id, user.tenant_id, user.role), user=UserOut.model_validate(user),
                   tenant=TenantOut.model_validate(tenant) if tenant else None)


@router.get("/me")
def me(p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    data = {"user": UserOut.model_validate(p.user).model_dump(mode="json"), "tenant": None, "usage": None}
    if p.tenant:
        data["tenant"] = TenantOut.model_validate(p.tenant).model_dump(mode="json")
        data["usage"] = plan_usage(db, p.tenant)
    data["plans"] = PLANS
    return data
