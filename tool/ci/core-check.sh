#!/usr/bin/env bash
# Records a drive with the release APK on the running emulator, syncs it to a
# local copy of the Worker, marks it business, and exports it for taxes. Any
# crash, or any step that does not happen, fails the check.
#
# Usage: tool/ci/core-check.sh <app.apk>
set -euo pipefail

APK="${1:?path to the APK is required}"
APP_ID=com.shir0o.mileagetracker
SERVICE="$APP_ID/.capture.TripForegroundService"
ACTION="$APP_ID.action"
EXTRA="$APP_ID.extra"
CAR=02:00:00:00:00:01
TOKEN=core-check-token
SERVER=https://localhost:8787
OUT="$PWD/core-check"
TLS="$(mktemp -d)"
mkdir -p "$OUT"
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DRIVER_STARTUP_TIMEOUT=120000

report() {
  adb logcat -d > "$OUT/logcat.txt" || true
  adb exec-out screencap -p > "$OUT/screen.png" || true
  echo "----- on screen -----"
  adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1 || true
  adb shell cat /sdcard/ui.xml | grep -oE '(text|content-desc)="[^"]+"' || true
  echo "----- crash log -----"
  adb logcat -d -b crash | tail -n 100 || true
  echo "----- app log -----"
  grep -E "TripService|TripSync|WM-|ANR in" "$OUT/logcat.txt" | tail -n 60 || true
  echo "----- server log -----"
  tail -n 40 "$OUT/server.txt" || true
}

fail() {
  report
  echo "::error::$1"
  exit 1
}

check_running() {
  if adb logcat -d -b crash | grep -qF "$APP_ID" || adb logcat -d | grep -qF "ANR in $APP_ID"; then
    fail "The app crashed or stopped responding: $1"
  fi
}

flow() {
  maestro test --debug-output "$OUT/maestro" ".maestro/$1.yaml" ||
    maestro test --debug-output "$OUT/maestro" ".maestro/$1.yaml" ||
    fail "$1 failed twice."
  check_running "$1"
}

# ----- Local Worker, with a certificate that only this emulator trusts -----
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=core-check" \
  -addext "subjectAltName=IP:10.0.2.2,DNS:localhost" \
  -keyout "$TLS/key.pem" -out "$TLS/cert.pem" 2> /dev/null
mkdir -p pwa/dist
[ -f pwa/dist/index.html ] || echo "core check" > pwa/dist/index.html
(
  cd backend
  printf 'INGEST_TOKEN=%s\nALLOW_DEV_AUTH_BYPASS=true\n' "$TOKEN" > .dev.vars
  CI=1 npx wrangler d1 migrations apply DB --local > "$OUT/server.txt" 2>&1
  exec npx wrangler dev --port 8787 --local-protocol https \
    --https-key-path "$TLS/key.pem" --https-cert-path "$TLS/cert.pem" >> "$OUT/server.txt" 2>&1
) &
server=$!
trap 'kill $server 2> /dev/null || true' EXIT
api() { curl -fsS --cacert "$TLS/cert.pem" --max-time 20 "$@"; }
for _ in $(seq 1 60); do
  api "$SERVER/api/trips" > /dev/null 2>&1 && break
  sleep 1
done
api "$SERVER/api/trips" > /dev/null || fail "The local Worker did not start."

# Android 14+ reads system certificates from the Conscrypt module, so put the
# extra one in a copy and mount that over it for every app process.
adb root
adb wait-for-device
sleep 3
name="$(openssl x509 -subject_hash_old -noout -in "$TLS/cert.pem").0"
adb push "$TLS/cert.pem" "/data/local/tmp/$name"
adb shell "
  set -e
  mkdir -p /data/local/tmp/cacerts
  cp /apex/com.android.conscrypt/cacerts/* /data/local/tmp/cacerts/
  mv /data/local/tmp/$name /data/local/tmp/cacerts/
  mount -t tmpfs tmpfs /system/etc/security/cacerts
  cp /data/local/tmp/cacerts/* /system/etc/security/cacerts/
  chmod 644 /system/etc/security/cacerts/*
  chcon u:object_r:system_file:s0 /system/etc/security/cacerts /system/etc/security/cacerts/*
  for pid in \$(pidof zygote64 zygote); do
    nsenter --mount=/proc/\$pid/ns/mnt -- mount --bind /system/etc/security/cacerts /apex/com.android.conscrypt/cacerts
  done
"

# ----- Phone settings the setup screens ask for -----
# A slow emulator can show "isn't responding" for one of its own apps, on top of
# this one. A freeze of this app is still caught by check_running().
adb shell settings put global hide_error_dialogs 1
adb install -r -g "$APK"
adb shell pm grant "$APP_ID" android.permission.ACCESS_BACKGROUND_LOCATION
adb shell dumpsys deviceidle whitelist "+$APP_ID" > /dev/null
adb shell appops set "$APP_ID" AUTO_REVOKE_PERMISSIONS_IF_UNUSED ignore
adb shell settings put secure location_mode 3
adb logcat -b all -c

echo "===== Open the app and connect the sync server ====="
flow connect

echo "===== Record a drive ====="
# The same command the app sends itself when the car's Bluetooth connects.
adb emu geo fix -110.0000 40.0000 > /dev/null
adb shell am start-foreground-service -n "$SERVICE" -a "$ACTION.CAR_CONNECTED" \
  --es "$EXTRA.MAC" "$CAR" --es "$EXTRA.NAME" "'Sample car'"
for step in $(seq 0 25); do
  adb emu geo fix -110.0000 "$(awk "BEGIN { printf \"%.4f\", 40 + $step * 0.0008 }")" > /dev/null
  sleep 3
done
check_running "recording a drive"
adb shell am start-foreground-service -n "$SERVICE" -a "$ACTION.FINALIZE"

echo "===== Sync it ====="
trip=""
for _ in $(seq 1 40); do
  trip="$(api "$SERVER/api/trips" | jq -r '.trips[0].id // empty')"
  [ -n "$trip" ] && break
  sleep 3
done
check_running "syncing a drive"
[ -n "$trip" ] || fail "The drive never reached the server."
api "$SERVER/api/trips" | jq '.trips[0] | {vehicle_name, distance_miles, category, review_status}'
api "$SERVER/api/trips" | jq -e '.trips[0] | .vehicle_name == "Sample car" and .distance_miles > 0.5 and .distance_miles < 2' ||
  fail "The synced drive has the wrong car or distance."
flow uploaded

echo "===== Mark it business and export it ====="
api -X PATCH "$SERVER/api/trips/$trip" -H 'Content-Type: application/json' \
  -d '{"category":"business","purpose_note":"Sample visit","review_status":"reviewed"}' > /dev/null
csv="$(api "$SERVER/api/export.csv?from=2026-01-01&to=2099-12-31")"
echo "$csv"
grep "$trip" <<< "$csv" | grep business | grep -q "Sample visit" || fail "The tax export is missing the drive."
echo "Core check passed."
