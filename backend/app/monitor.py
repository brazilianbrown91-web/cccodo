"""Background loop: offline detection, agent health and command expiry."""
from __future__ import annotations

import asyncio
import logging

from .config import settings
from .database import SessionLocal
from .services import check_agents, expire_commands, mark_stale_devices_offline

log = logging.getLogger("netpulse.monitor")


def run_once() -> None:
    with SessionLocal() as db:
        mark_stale_devices_offline(db)
        check_agents(db)
        expire_commands(db)


async def monitor_loop() -> None:
    while True:
        try:
            await asyncio.to_thread(run_once)
        except Exception:  # noqa: BLE001
            log.exception("monitor iteration failed")
        await asyncio.sleep(settings.monitor_interval_seconds)
