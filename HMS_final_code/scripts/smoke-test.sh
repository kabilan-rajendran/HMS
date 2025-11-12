#!/usr/bin/env bash
set -euo pipefail

# Resolve repo root (one level up from this script)
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API_DIR="$ROOT/api"

echo "== HMS Smoke Test =="
echo "Root: $ROOT"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is required but not found in PATH."
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "Error: npm is required but not found in PATH."
  exit 1
fi

pushd "$API_DIR" >/dev/null

echo "== Installing API deps (npm ci)…"
npm ci

echo "== Running Prisma migrate (init)…"
npx prisma migrate dev --name init --skip-generate

echo "== Seeding database…"
node prisma/seed.js

echo "== Starting API…"
export JWT_SECRET=devsecret
export API_PORT=4000
nohup npm run dev >/tmp/hms-api.log 2>&1 &
API_PID=$!
trap 'echo "Stopping API (pid $API_PID)"; kill $API_PID >/dev/null 2>&1 || true' EXIT

echo "== Waiting for API health…"
ATTEMPTS=0
until curl -s "http://localhost:${API_PORT}/healthz" >/dev/null 2>&1; do
  ATTEMPTS=$((ATTEMPTS+1))
  if [ "$ATTEMPTS" -gt 60 ]; then
    echo "API did not become healthy in time. Check /tmp/hms-api.log"
    exit 1
  fi
  sleep 1
done
echo "API is healthy."

echo "== Logging in as admin to get token…"
ADMIN_JSON="$(curl -s -X POST "http://localhost:${API_PORT}/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@hms.test","password":"Password123!"}')"
TOKEN="$(node -e 'process.stdin.once("data",d=>{try{const j=JSON.parse(d);console.log(j.token||"")}catch(e){process.exit(1)}})' <<< "$ADMIN_JSON")"
if [ -z "$TOKEN" ]; then
  echo "Failed to obtain admin token: $ADMIN_JSON"
  exit 1
fi
AUTHZ="Authorization: Bearer $TOKEN"
echo "Token acquired."

echo "== Fetching Alice patient id…"
ALICE_JSON="$(curl -s "http://localhost:${API_PORT}/patients?q=alice" -H "$AUTHZ")"
ALICE_ID="$(node -e 'process.stdin.once("data",d=>{const j=JSON.parse(d);console.log((j.data&&j.data[0]&&j.data[0].id)||"")})' <<< "$ALICE_JSON")"
if [ -z "$ALICE_ID" ]; then
  echo "Could not resolve Alice patient id from: $ALICE_JSON"
  exit 1
fi
echo "Alice patientId: $ALICE_ID"

echo "== Creating a new patient (Test User)…"
CREATE_PAT_JSON="$(curl -s -X POST "http://localhost:${API_PORT}/patients" \
  -H "$AUTHZ" -H "Content-Type: application/json" \
  -d '{"name":"Test User","dob":"1992-08-20","phone":"555-0199","email":"test.user@example.com","insuranceJson":"{\"provider\":\"Acme\",\"plan\":\"Silver\"}"}')"
NEW_PATIENT_ID="$(node -e 'process.stdin.once("data",d=>{const j=JSON.parse(d);console.log(j.id||"")})' <<< "$CREATE_PAT_JSON")"
if [ -z "$NEW_PATIENT_ID" ]; then
  echo "Failed to create patient: $CREATE_PAT_JSON"
  exit 1
fi
echo "New patient id: $NEW_PATIENT_ID"

echo "== Updating the new patient phone…"
UPDATE_PAT_JSON="$(curl -s -X PATCH "http://localhost:${API_PORT}/patients/${NEW_PATIENT_ID}" \
  -H "$AUTHZ" -H "Content-Type: application/json" \
  -d '{"phone":"555-0200"}')"
echo "Update response: $UPDATE_PAT_JSON"

echo "== Fetching doctors…"
DOCTORS_JSON="$(curl -s "http://localhost:${API_PORT}/doctors")"
DOCTOR_ID="$(node -e 'process.stdin.once("data",d=>{const j=JSON.parse(d);console.log((j.data&&j.data[0]&&j.data[0].id)||"")})' <<< "$DOCTORS_JSON")"
if [ -z "$DOCTOR_ID" ]; then
  echo "No doctors found: $DOCTORS_JSON"
  exit 1
fi
echo "Selected doctorId: $DOCTOR_ID"

echo "== Computing date range and fetching open slots…"
FROM="$(node -e 'const d=new Date(); console.log(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())).toISOString().slice(0,10))')"
TO="$(node -e 'const d=new Date(); d.setUTCDate(d.getUTCDate()+7); console.log(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())).toISOString().slice(0,10))')"
SLOTS_JSON="$(curl -s "http://localhost:${API_PORT}/doctors/${DOCTOR_ID}/openslots?from=${FROM}&to=${TO}")"
SLOT_ISO="$(node -e 'process.stdin.once("data",d=>{const j=JSON.parse(d);console.log((j.data&&j.data[0])||"")})' <<< "$SLOTS_JSON")"
if [ -z "$SLOT_ISO" ]; then
  echo "No open slots found for doctor ${DOCTOR_ID} in ${FROM}..${TO}."
  echo "Response: $SLOTS_JSON"
  exit 1
fi
echo "Using slot: $SLOT_ISO"

echo "== Booking appointment for Alice…"
BOOK_JSON="$(curl -s -X POST "http://localhost:${API_PORT}/appointments" \
  -H "$AUTHZ" -H "Content-Type: application/json" \
  -d "{\"patientId\":${ALICE_ID},\"doctorId\":${DOCTOR_ID},\"startDateTime\":\"${SLOT_ISO}\",\"notes\":\"Smoke test booking\"}")"
APPT_ID="$(node -e 'process.stdin.once("data",d=>{const j=JSON.parse(d);console.log(j.id||"")})' <<< "$BOOK_JSON")"
if [ -z "$APPT_ID" ]; then
  echo "Failed to book appointment: $BOOK_JSON"
  exit 1
fi
echo "Booked appointment id: $APPT_ID"

echo "== Cancelling appointment…"
CANCEL_JSON="$(curl -s -X PATCH "http://localhost:${API_PORT}/appointments/${APPT_ID}" \
  -H "$AUTHZ" -H "Content-Type: application/json" \
  -d '{"status":"CANCELLED"}')"
STATUS="$(node -e 'process.stdin.once("data",d=>{const j=JSON.parse(d);console.log(j.status||"")})' <<< "$CANCEL_JSON")"
if [ "$STATUS" != "CANCELLED" ]; then
  echo "Failed to cancel appointment: $CANCEL_JSON"
  exit 1
fi
echo "Cancelled appointment successfully."

echo "== Smoke test completed successfully =="

popd >/dev/null


