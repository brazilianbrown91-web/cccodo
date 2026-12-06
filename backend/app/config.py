"""Application settings, read from environment variables (and an optional .env file)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _load_dotenv() -> None:
    env_file = Path(__file__).resolve().parent.parent / ".env"
    if not env_file.exists():
        return
    for raw in env_file.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()


def _bool(name: str, default: bool) -> bool:
    return os.getenv(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


@dataclass(frozen=True)
class Settings:
    database_url: str = os.getenv("DATABASE_URL", "sqlite:///./netpulse.db")
    secret_key: str = os.getenv("SECRET_KEY", "dev-only-insecure-secret-change-me-in-production")
    jwt_hours: int = _int("JWT_HOURS", 24)
    cors_origins: list[str] = field(
        default_factory=lambda: [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000,https://brazilianbrown91-web.github.io").split(",") if o.strip()]
    )
    superadmin_email: str = os.getenv("SUPERADMIN_EMAIL", "owner@netpulse.local")
    superadmin_password: str = os.getenv("SUPERADMIN_PASSWORD", "ChangeMe123!")
    offline_after_seconds: int = _int("OFFLINE_AFTER_SECONDS", 180)
    agent_offline_seconds: int = _int("AGENT_OFFLINE_SECONDS", 180)
    warning_latency_ms: int = _int("WARNING_LATENCY_MS", 250)
    command_ttl_seconds: int = _int("COMMAND_TTL_SECONDS", 300)
    monitor_interval_seconds: int = _int("MONITOR_INTERVAL_SECONDS", 20)
    enable_monitor: bool = _bool("ENABLE_MONITOR", True)
    smtp_host: str = os.getenv("SMTP_HOST", "")
    smtp_port: int = _int("SMTP_PORT", 587)
    smtp_user: str = os.getenv("SMTP_USER", "")
    smtp_password: str = os.getenv("SMTP_PASSWORD", "")
    smtp_from: str = os.getenv("SMTP_FROM", "alerts@netpulse.local")
    smtp_tls: bool = _bool("SMTP_TLS", True)


settings = Settings()
