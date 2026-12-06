"""NetPulse API — entry point.  Run: uvicorn app.main:app --reload"""
from __future__ import annotations

import asyncio
import inspect
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select

from .config import settings
from .database import Base, SessionLocal, engine
from .models import User
from .monitor import monitor_loop
from .realtime import hub
from .routers import admin, agent, alerts, audit, auth, branches, devices, tenant, users, ws
from .security import hash_password

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("netpulse")


def ensure_superadmin() -> None:
    with SessionLocal() as db:
        email = settings.superadmin_email.lower()
        if not db.scalar(select(User.id).where(User.email == email)):
            db.add(User(email=email, full_name="مالك المنصة", role="superadmin",
                        password_hash=hash_password(settings.superadmin_password)))
            db.commit()
            log.info("created super admin %s", email)


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(engine)
    ensure_superadmin()
    if settings.secret_key.startswith("dev-only"):
        log.warning("SECRET_KEY is the development default — set a strong SECRET_KEY before going to production")
    hub.loop = asyncio.get_running_loop()
    task = asyncio.create_task(monitor_loop()) if settings.enable_monitor else None
    yield
    if task:
        task.cancel()


app = FastAPI(title="NetPulse API", version="1.0.0", lifespan=lifespan)
_cors = {"allow_origins": settings.cors_origins, "allow_credentials": True, "allow_methods": ["*"], "allow_headers": ["*"]}
# The hosted dashboard (e.g. GitHub Pages) calls this server on localhost: browsers then send a
# Private Network Access preflight that must be answered explicitly.
if "allow_private_network" in inspect.signature(CORSMiddleware.__init__).parameters:
    _cors["allow_private_network"] = True
app.add_middleware(CORSMiddleware, **_cors)

for r in (auth, devices, branches, users, alerts, audit, tenant, admin, agent, ws):
    app.include_router(r.router)


@app.get("/api/health", tags=["system"])
def health():
    return {"status": "ok", "agents_connected": len(hub.agents)}
