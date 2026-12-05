"""Pydantic request/response models."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

Category = Literal["computer", "server", "printer", "router", "switch", "sbc", "iot", "camera", "ap", "other"]
ControlMethod = Literal["none", "ssh", "snmp", "wol", "webhook"]
Action = Literal["reboot", "shutdown", "power_cycle", "wol"]
Role = Literal["owner", "admin", "operator", "viewer"]
# Permissive e-mail check (allows .local domains for self-hosted installs).
EmailStr = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, max_length=200, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    @field_validator("*", mode="after")
    @classmethod
    def _utc(cls, v: Any) -> Any:
        # SQLite drops tzinfo; all stored timestamps are UTC.
        if isinstance(v, datetime) and v.tzinfo is None:
            return v.replace(tzinfo=timezone.utc)
        return v


# ---------- auth ----------
class RegisterIn(BaseModel):
    company_name: str = Field(min_length=2, max_length=160)
    full_name: str = Field(min_length=2, max_length=160)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    plan: Literal["basic", "pro", "enterprise"] = "basic"


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class UserOut(ORM):
    id: int
    tenant_id: int | None
    email: str
    full_name: str
    role: str
    is_active: bool
    last_login: datetime | None
    created_at: datetime


class TenantOut(ORM):
    id: int
    name: str
    slug: str
    plan: str
    status: str
    device_limit_override: int | None
    api_key_prefix: str
    agent_last_seen: datetime | None
    agent_version: str | None
    agent_hostname: str | None
    agent_ip: str | None
    created_at: datetime


class AuthOut(BaseModel):
    token: str
    user: UserOut
    tenant: TenantOut | None = None
    api_key: str | None = None  # only returned once, at registration


# ---------- branches ----------
class BranchIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    address: str | None = None


class BranchOut(ORM):
    id: int
    name: str
    address: str | None
    created_at: datetime
    device_count: int = 0
    online_count: int = 0


# ---------- devices ----------
class DeviceUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    category: Category | None = None
    icon: str | None = None
    location: str | None = None
    branch_id: int | None = None
    control_method: ControlMethod | None = None
    control_config: dict[str, Any] | None = None
    is_critical: bool | None = None
    notes: str | None = None


class DeviceRegister(DeviceUpdate):
    name: str = Field(min_length=1, max_length=120)


class DeviceCreate(DeviceRegister):
    mac: str
    ip: str | None = None


class DeviceOut(ORM):
    id: int
    mac: str
    ip: str | None
    hostname: str | None
    vendor: str | None
    name: str | None
    category: str
    icon: str | None
    location: str | None
    branch_id: int | None
    branch_name: str | None = None
    is_registered: bool
    is_critical: bool
    is_ignored: bool
    control_method: str
    control_config: dict[str, Any]
    status: str
    latency_ms: float | None
    first_seen: datetime
    last_seen: datetime | None
    last_status_change: datetime | None
    notes: str | None


class CommandIn(BaseModel):
    action: Action


class CommandOut(ORM):
    id: int
    device_id: int
    device_name: str | None = None
    action: str
    status: str
    result: str | None
    requested_by_name: str | None = None
    created_at: datetime
    sent_at: datetime | None
    completed_at: datetime | None


# ---------- alerts ----------
class AlertOut(ORM):
    id: int
    device_id: int | None
    device_name: str | None = None
    type: str
    severity: str
    message: str
    acknowledged: bool
    created_at: datetime
    resolved_at: datetime | None


class ChannelIn(BaseModel):
    type: Literal["telegram", "webhook", "email"]
    name: str = Field(min_length=1, max_length=120)
    config: dict[str, Any] = {}
    events: list[str] = ["device_offline", "device_online", "agent_offline"]
    critical_only: bool = True
    enabled: bool = True


class ChannelOut(ORM):
    id: int
    type: str
    name: str
    config: dict[str, Any]
    events: list[str]
    critical_only: bool
    enabled: bool
    created_at: datetime


# ---------- audit ----------
class AuditOut(ORM):
    id: int
    actor: str
    category: str
    action: str
    target: str | None
    severity: str
    details: dict[str, Any]
    created_at: datetime


# ---------- users ----------
class UserCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=160)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    role: Role = "operator"


class UserUpdate(BaseModel):
    full_name: str | None = None
    role: Role | None = None
    is_active: bool | None = None


# ---------- agent ----------
class ScanDevice(BaseModel):
    mac: str
    ip: str | None = None
    hostname: str | None = None
    latency_ms: float | None = None
    vendor: str | None = None


class ScanIn(BaseModel):
    devices: list[ScanDevice]
    full_scan: bool = True


class HeartbeatIn(BaseModel):
    hostname: str | None = None
    version: str | None = None
    local_ip: str | None = None
    subnet: str | None = None


class CommandResultIn(BaseModel):
    status: Literal["running", "success", "failed"]
    result: str | None = None


# ---------- admin ----------
class TenantAdminUpdate(BaseModel):
    plan: Literal["basic", "pro", "enterprise"] | None = None
    status: Literal["trial", "active", "suspended"] | None = None
    device_limit_override: int | None = Field(default=None, ge=0)
    clear_override: bool = False
