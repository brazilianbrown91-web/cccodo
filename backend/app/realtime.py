"""In-process WebSocket hubs.

For a single backend instance this is all you need. To scale horizontally, replace the
`publish` implementation with Redis pub/sub (the interface stays the same).
"""
from __future__ import annotations

import asyncio
import json
import logging
from collections import defaultdict
from typing import Any

from fastapi import WebSocket

log = logging.getLogger("netpulse.realtime")


class Hub:
    def __init__(self) -> None:
        self.dashboards: dict[int, set[WebSocket]] = defaultdict(set)
        self.agents: dict[int, WebSocket] = {}
        self.admins: set[WebSocket] = set()
        self.loop: asyncio.AbstractEventLoop | None = None

    # ---- dashboards ----
    async def add_dashboard(self, tenant_id: int | None, ws: WebSocket) -> None:
        if tenant_id is None:
            self.admins.add(ws)
        else:
            self.dashboards[tenant_id].add(ws)

    def remove_dashboard(self, tenant_id: int | None, ws: WebSocket) -> None:
        if tenant_id is None:
            self.admins.discard(ws)
        else:
            self.dashboards[tenant_id].discard(ws)

    async def _send(self, targets: set[WebSocket], message: str) -> None:
        dead = []
        for ws in list(targets):
            try:
                await ws.send_text(message)
            except Exception:  # noqa: BLE001 - socket gone
                dead.append(ws)
        for ws in dead:
            targets.discard(ws)

    async def broadcast(self, tenant_id: int, event: str, data: Any) -> None:
        message = json.dumps({"event": event, "data": data}, default=str, ensure_ascii=False)
        await self._send(self.dashboards.get(tenant_id, set()), message)
        await self._send(self.admins, message)

    def publish(self, tenant_id: int, event: str, data: Any) -> None:
        """Thread-safe fire-and-forget broadcast (usable from sync route handlers)."""
        if self.loop is None:
            return
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        coro = self.broadcast(tenant_id, event, data)
        if running is self.loop:
            self.loop.create_task(coro)
        else:
            asyncio.run_coroutine_threadsafe(coro, self.loop)

    # ---- agents ----
    def agent_connected(self, tenant_id: int) -> bool:
        return tenant_id in self.agents

    async def send_to_agent(self, tenant_id: int, message: dict) -> bool:
        ws = self.agents.get(tenant_id)
        if ws is None:
            return False
        try:
            await ws.send_text(json.dumps(message, default=str))
            return True
        except Exception:  # noqa: BLE001
            self.agents.pop(tenant_id, None)
            return False

    def push_to_agent(self, tenant_id: int, message: dict) -> bool:
        """Thread-safe; returns True if an agent socket exists (delivery is best-effort)."""
        if self.loop is None or tenant_id not in self.agents:
            return False
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        coro = self.send_to_agent(tenant_id, message)
        if running is self.loop:
            self.loop.create_task(coro)
        else:
            asyncio.run_coroutine_threadsafe(coro, self.loop)
        return True


hub = Hub()
