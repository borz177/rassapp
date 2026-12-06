#!/usr/bin/env bash
# Cron only prepares and verifies a candidate. It never replaces a running
# container, logs out a session, or changes the live database.
set -euo pipefail
exec python3 /opt/wuzapi/update.py "$@"
