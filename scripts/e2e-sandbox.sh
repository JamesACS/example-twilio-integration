#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${PLAIN_WEBHOOK_SECRET:-}" ]]; then
  echo "Missing PLAIN_WEBHOOK_SECRET"
  exit 1
fi

if [[ -z "${TEST_WHATSAPP_TO:-}" ]]; then
  echo "Missing TEST_WHATSAPP_TO (example: +test number)"
  exit 1
fi

PLAIN_THREAD_ID="${PLAIN_THREAD_ID:-th_local_e2e}"
PLAIN_CUSTOMER_ID="${PLAIN_CUSTOMER_ID:-c_local_e2e}"
BASE_URL="${BASE_URL:-http://localhost:3000}"

echo "Sending outbound Plain->Twilio WhatsApp message..."

REQUEST_BODY="{
  \"plainThreadId\": \"${PLAIN_THREAD_ID}\",
  \"plainCustomerId\": \"${PLAIN_CUSTOMER_ID}\",
  \"to\": \"${TEST_WHATSAPP_TO}\",
  \"body\": \"E2E check from Plain/Twilio middleware at $(date -u +%FT%TZ)\"
}"

SIGNATURE=$(node -e "const crypto=require('node:crypto');const body=process.argv[1];const secret=process.argv[2];process.stdout.write(crypto.createHmac('sha256',secret).update(body).digest('hex'));" "${REQUEST_BODY}" "${PLAIN_WEBHOOK_SECRET}")

curl -sS -X POST "${BASE_URL}/api/plain/send" \
  -H "Plain-Request-Signature: ${SIGNATURE}" \
  -H "Content-Type: application/json" \
  -d "${REQUEST_BODY}"

echo ""
echo "If Twilio Sandbox and webhooks are configured, reply from your WhatsApp client"
echo "and inspect service logs for inbound + status callback events."
