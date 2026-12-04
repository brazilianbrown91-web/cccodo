"""Lightweight offline MAC vendor (OUI) lookup.

A compact table of common vendors found in offices. For full coverage, drop the IEEE
registry file (https://standards-oui.ieee.org/oui/oui.txt) next to this module as
`oui.txt` and it will be loaded automatically on first lookup.
"""
from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path

_BUILTIN: dict[str, str] = {
    # Single-board computers
    "B827EB": "Raspberry Pi Foundation", "DCA632": "Raspberry Pi Trading", "E45F01": "Raspberry Pi Trading",
    "D83ADD": "Raspberry Pi Trading", "2CCF67": "Raspberry Pi Trading", "28CDC1": "Raspberry Pi Trading",
    "02811A": "Xunlong (Orange Pi)", "C0742B": "Xunlong (Orange Pi)", "12811A": "Xunlong (Orange Pi)",
    # Networking
    "245A4C": "Ubiquiti", "788A20": "Ubiquiti", "F09FC2": "Ubiquiti", "FCECDA": "Ubiquiti", "E063DA": "Ubiquiti",
    "00000C": "Cisco", "001B54": "Cisco", "0026CB": "Cisco", "70DB98": "Cisco", "885A92": "Cisco Meraki", "0C8DDB": "Cisco Meraki",
    "E894F6": "TP-Link", "50C7BF": "TP-Link", "98DAC4": "TP-Link", "1C3BF3": "TP-Link", "AC84C6": "TP-Link",
    "4C5E0C": "MikroTik", "6C3B6B": "MikroTik", "CC2DE0": "MikroTik", "D4CA6D": "MikroTik",
    "001E58": "D-Link", "1CAFF7": "D-Link", "C8D3A3": "D-Link",
    "00904C": "Huawei", "48DB50": "Huawei", "E0247F": "Huawei", "ACE215": "Huawei",
    "001882": "Huawei", "2C9D1E": "Huawei", "F4CB52": "Huawei",
    "000FE2": "H3C", "3891D5": "Hangzhou H3C", "001438": "HPE Aruba", "9C1C12": "HPE Aruba", "24DEC6": "Aruba Networks",
    "A8A795": "Netgear", "9CD36D": "Netgear", "00146C": "Netgear", "E4F4C6": "Netgear",
    "107B44": "ASUSTek", "2C4D54": "ASUSTek", "04D9F5": "ASUSTek",
    "0050C2": "IEEE Registration Authority", "000C29": "VMware", "005056": "VMware", "080027": "VirtualBox",
    # Printers
    "3C2AF4": "Brother", "008077": "Brother", "30055C": "Brother",
    "3CD92B": "HP Inc.", "A0D3C1": "HP Inc.", "1062E5": "HP Inc.", "9457A5": "HP Inc.", "D48564": "HP Inc.",
    "001E8F": "Canon", "F4A997": "Canon", "18ECE7": "Canon", "00BBC1": "Canon",
    "0026AB": "Seiko Epson", "64EB8C": "Seiko Epson", "A4EE57": "Seiko Epson",
    "002673": "Ricoh", "58389F": "Ricoh", "00809F": "Kyocera", "002507": "Kyocera", "0017C8": "Kyocera",
    "001599": "Samsung", "8425DB": "Samsung", "5C497D": "Samsung", "E4E0C5": "Samsung",
    "0000AA": "Xerox", "9C934E": "Xerox",
    # Computers / servers
    "F8BC12": "Dell", "B083FE": "Dell", "246E96": "Dell", "D4BED9": "Dell", "18DBF2": "Dell", "509A4C": "Dell",
    "3C18A0": "Lenovo", "54EE75": "Lenovo", "E8D8D1": "Lenovo", "8C1645": "Lenovo", "C85B76": "Lenovo",
    "001B21": "Intel", "3C970E": "Intel", "A4BB6D": "Intel", "F44D30": "Intel", "8C8D28": "Intel",
    "F0189D": "Apple", "3C0754": "Apple", "A45E60": "Apple", "ACBC32": "Apple", "F01898": "Apple", "8866A5": "Apple",
    "001132": "Synology", "245EBE": "QNAP",
    "00155D": "Microsoft Hyper-V", "7C1E52": "Microsoft",
    "00E04C": "Realtek", "525400": "QEMU/KVM",
    # IoT / cameras / smart plugs
    "240AC4": "Espressif (ESP32/ESP8266)", "3C71BF": "Espressif (ESP32/ESP8266)", "84F3EB": "Espressif (ESP32/ESP8266)",
    "A4CF12": "Espressif (ESP32/ESP8266)", "C44F33": "Espressif (ESP32/ESP8266)", "ECFABC": "Espressif (ESP32/ESP8266)",
    "500291": "Espressif (ESP32/ESP8266)", "8CAAB5": "Espressif (ESP32/ESP8266)", "E868E7": "Espressif (ESP32/ESP8266)",
    "34CE00": "Xiaomi", "7811DC": "Xiaomi", "64909B": "Xiaomi", "50EC50": "Xiaomi",
    "D8F15B": "Tuya Smart", "1869D8": "Tuya Smart", "68572D": "Tuya Smart", "105A17": "Tuya Smart",
    "E8ABFA": "Shelly (Allterco)", "C45BBE": "Shelly (Allterco)", "485519": "Shelly (Allterco)",
    "4CBD8F": "Hikvision", "BCAD28": "Hikvision", "C056E3": "Hikvision", "44194B": "Hikvision",
    "3CEF8C": "Dahua", "E0508B": "Dahua", "9002A9": "Dahua",
    "001788": "Philips Hue", "ECB5FA": "Philips Hue",
    "18B430": "Google Nest", "F4F5D8": "Google", "3C5AB4": "Google",
    "FCA667": "Amazon", "44650D": "Amazon", "747548": "Amazon",
    "B0BE76": "TP-Link Kasa", "5091E3": "TP-Link Kasa",
}

_NORMALIZE = re.compile(r"[^0-9A-F]")


def normalize_mac(mac: str) -> str:
    """Return MAC in canonical `AA:BB:CC:DD:EE:FF` form (raises ValueError if invalid)."""
    hexchars = _NORMALIZE.sub("", mac.upper())
    if len(hexchars) != 12:
        raise ValueError(f"invalid MAC address: {mac!r}")
    return ":".join(hexchars[i : i + 2] for i in range(0, 12, 2))


@lru_cache(maxsize=1)
def _ieee_table() -> dict[str, str]:
    path = Path(__file__).with_name("oui.txt")
    table: dict[str, str] = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
            if "(base 16)" in line:
                prefix, _, vendor = line.partition("(base 16)")
                table[prefix.strip().upper()] = vendor.strip()
    return table


def lookup_vendor(mac: str) -> str | None:
    try:
        prefix = normalize_mac(mac).replace(":", "")[:6]
    except ValueError:
        return None
    first_octet = int(prefix[:2], 16)
    vendor = _ieee_table().get(prefix) or _BUILTIN.get(prefix)
    if vendor:
        return vendor
    if first_octet & 0x02:
        return "عنوان MAC عشوائي (خصوصية)"  # locally administered / randomized MAC
    return None


def guess_category(vendor: str | None, hostname: str | None = None) -> str:
    text = f"{vendor or ''} {hostname or ''}".lower()
    rules = [
        ("sbc", ["raspberry", "orange pi", "xunlong"]),
        ("printer", ["brother", "canon", "epson", "ricoh", "kyocera", "xerox", "printer", "hp inc"]),
        ("camera", ["hikvision", "dahua", "camera", "cam"]),
        ("router", ["mikrotik", "cisco", "huawei", "d-link", "netgear", "router", "gateway", "h3c"]),
        ("ap", ["ubiquiti", "meraki", "aruba", "unifi"]),
        ("iot", ["espressif", "tuya", "shelly", "xiaomi", "philips hue", "nest", "amazon", "kasa"]),
        ("server", ["synology", "qnap", "vmware", "hyper-v", "qemu", "server", "nas"]),
        ("computer", ["dell", "lenovo", "intel", "apple", "asustek", "desktop", "laptop", "pc"]),
    ]
    for category, needles in rules:
        if any(n in text for n in needles):
            return category
    return "other"
