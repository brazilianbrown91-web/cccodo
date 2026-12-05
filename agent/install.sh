#!/usr/bin/env bash
# One-line installer for Debian/Ubuntu/Raspberry Pi OS/Armbian (Orange Pi).
#   curl -fsSL https://YOUR-DOMAIN/install.sh | sudo bash -s -- <API_KEY> <SERVER_URL>
set -euo pipefail
API_KEY="${1:-}"; SERVER_URL="${2:-http://localhost:8000}"
DIR=/opt/netpulse-agent
apt-get update -y && apt-get install -y python3 python3-venv arp-scan snmp iputils-ping
mkdir -p "$DIR" && cp -r "$(dirname "$0")"/* "$DIR"/ 2>/dev/null || true
python3 -m venv "$DIR/.venv" && "$DIR/.venv/bin/pip" install -q -r "$DIR/requirements.txt"
if [ ! -f "$DIR/config.json" ]; then
  sed -e "s|PASTE_YOUR_TENANT_API_KEY_HERE|${API_KEY}|" -e "s|http://localhost:8000|${SERVER_URL}|" \
      "$DIR/config.example.json" > "$DIR/config.json"
fi
cp "$DIR/netpulse-agent.service" /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now netpulse-agent
echo "NetPulse agent installed. Logs: journalctl -u netpulse-agent -f"
