"""Subscription plans. `None` means unlimited."""
from __future__ import annotations

PLANS: dict[str, dict] = {
    "basic": {"name": "Basic", "name_ar": "الأساسية", "device_limit": 15, "price_usd": 19},
    "pro": {"name": "Pro", "name_ar": "الاحترافية", "device_limit": 50, "price_usd": 49},
    "enterprise": {"name": "Enterprise", "name_ar": "المؤسسات", "device_limit": None, "price_usd": 149},
}


def device_limit(plan: str, override: int | None = None) -> int | None:
    if override is not None:
        return override
    return PLANS.get(plan, PLANS["basic"])["device_limit"]
