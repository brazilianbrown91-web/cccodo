"""Outbound notifications: Telegram bot, generic webhook, email (SMTP).

Sending happens in a background thread so request handlers and the monitor loop never
block on slow third-party APIs.
"""
from __future__ import annotations

import logging
import smtplib
import threading
from datetime import datetime, timezone
from email.message import EmailMessage
from typing import Any

import httpx
from sqlalchemy import select

from .config import settings

log = logging.getLogger("netpulse.notifier")

EVENT_LABELS = {
    "device_offline": "جهاز غير متصل",
    "device_online": "عودة جهاز للاتصال",
    "agent_offline": "انقطاع الوكيل المحلي",
    "agent_online": "عودة الوكيل المحلي",
    "command_failed": "فشل تنفيذ أمر",
    "test": "رسالة اختبار",
}


def send_channel(channel_type: str, config: dict[str, Any], event: str, message: str, tenant_name: str = "") -> tuple[bool, str]:
    title = f"NetPulse • {tenant_name}" if tenant_name else "NetPulse"
    try:
        if channel_type == "telegram":
            token, chat_id = config.get("bot_token"), config.get("chat_id")
            if not token or not chat_id:
                return False, "bot_token و chat_id مطلوبة"
            r = httpx.post(
                f"https://api.telegram.org/bot{token}/sendMessage",
                json={"chat_id": chat_id, "text": f"<b>{title}</b>\n{message}", "parse_mode": "HTML"},
                timeout=10,
            )
            return r.is_success, r.text[:300]
        if channel_type == "webhook":
            url = config.get("url")
            if not url:
                return False, "عنوان URL مطلوب"
            headers = {"Content-Type": "application/json"}
            if config.get("secret"):
                headers["X-NetPulse-Secret"] = str(config["secret"])
            r = httpx.post(
                url,
                json={"event": event, "message": message, "tenant": tenant_name,
                      "timestamp": datetime.now(timezone.utc).isoformat()},
                headers=headers,
                timeout=10,
            )
            return r.is_success, f"HTTP {r.status_code}"
        if channel_type == "email":
            to = config.get("to")
            if not to:
                return False, "البريد المستلم مطلوب"
            if not settings.smtp_host:
                return False, "لم يتم إعداد SMTP على الخادم (SMTP_HOST)"
            msg = EmailMessage()
            msg["Subject"] = f"[{title}] {EVENT_LABELS.get(event, event)}"
            msg["From"] = settings.smtp_from
            msg["To"] = to
            msg.set_content(message)
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as smtp:
                if settings.smtp_tls:
                    smtp.starttls()
                if settings.smtp_user:
                    smtp.login(settings.smtp_user, settings.smtp_password)
                smtp.send_message(msg)
            return True, "sent"
        return False, f"unknown channel type {channel_type}"
    except Exception as exc:  # noqa: BLE001 - report any delivery failure
        log.warning("notification via %s failed: %s", channel_type, exc)
        return False, str(exc)[:300]


def _dispatch(tenant_id: int, event: str, message: str, is_critical: bool) -> None:
    from .database import SessionLocal
    from .models import AlertChannel, Tenant

    with SessionLocal() as db:
        tenant = db.get(Tenant, tenant_id)
        channels = db.scalars(select(AlertChannel).where(AlertChannel.tenant_id == tenant_id, AlertChannel.enabled.is_(True))).all()
        for ch in channels:
            if event not in (ch.events or []):
                continue
            if ch.critical_only and not is_critical:
                continue
            ok, info = send_channel(ch.type, ch.config or {}, event, message, tenant.name if tenant else "")
            log.info("notify tenant=%s channel=%s event=%s ok=%s %s", tenant_id, ch.id, event, ok, info)


def notify_async(tenant_id: int, event: str, message: str, is_critical: bool) -> None:
    threading.Thread(target=_dispatch, args=(tenant_id, event, message, is_critical), daemon=True).start()
