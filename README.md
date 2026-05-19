# Plain ↔ Twilio WhatsApp middleware service

Node.js + TypeScript middleware that connects Plain workflows to Twilio WhatsApp messaging.

## What this service does

- Accepts outbound send requests from Plain at `POST /api/plain/send`.
- Receives Plain webhook events at `POST /webhooks/plain`.
- Sends WhatsApp messages through Twilio Programmable Messaging.
- Receives Twilio inbound WhatsApp webhooks at `POST /webhooks/twilio/inbound`.
- Receives Twilio delivery status callbacks at `POST /webhooks/twilio/status`.
- Correlates outbound Twilio `MessageSid` to Plain thread/customer IDs with a pluggable store abstraction.

## WhatsApp 24-hour window

WhatsApp conversations use a 24-hour customer service window:

- when a customer sends your business a message, a 24-hour reply window opens
- within that window, free-form replies are allowed
- after 24 hours, business-initiated messages require an approved WhatsApp template message

This middleware currently sends free-form text messages. For outbound sends outside the 24-hour window, add template (`contentSid`/`contentVariables`) support in the Twilio send path.

## Project structure

- `src/server.ts`: application bootstrap and route registration.
- `src/routes/plain.ts`: Plain-facing outbound endpoint + HMAC signature verification.
- `src/routes/plainWebhooks.ts`: Plain webhook ingestion endpoint + event-to-send mapping.
- `src/routes/twilio.ts`: Twilio inbound + status webhooks with signature validation.
- `src/services/messageBridge.ts`: bridge orchestration logic.
- `src/integrations/twilioClient.ts`: Twilio send abstraction.
- `src/integrations/plainClient.ts`: Plain integration adapter (`@team-plain/graphql`).
- `src/store/messageMapStore.ts`: message correlation store interface + in-memory implementation.
- `src/security/verifyTwilioSignature.ts`: Twilio signature verification utility.

## Prerequisites

- Node.js 20+
- Twilio account and WhatsApp Sandbox enabled
- Plain API key
- ngrok (or any public HTTPS tunnel) for local Twilio webhook testing

## Setup

1. Install dependencies:

```bash
npm install
```

2. Create your local environment file:

```bash
cp .env.example .env
```

3. Fill required `.env` values:

- `PORT`
- `PUBLIC_BASE_URL` (the public HTTPS URL Twilio calls, e.g. ngrok URL)
- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_WHATSAPP_FROM` (sandbox default: `whatsapp:+number`)
- `PLAIN_API_KEY`
- `PLAIN_WEBHOOK_SECRET` (Plain request-signing secret used by both Plain-facing endpoints)
- `CUSTOM_CHANNEL_PLAIN_LABEL_ID` (optional label type ID applied to newly created Plain threads)

4. Start the service:

```bash
npm run dev
```

## Twilio Sandbox configuration

1. Join sandbox by sending `join <sandbox-code>` to `+number`.
2. Start ngrok:

```bash
ngrok http 3000
```

3. Set `PUBLIC_BASE_URL` to the ngrok URL.
4. In Twilio Console sandbox settings:
   - `When a message comes in`: `https://<your-ngrok>/webhooks/twilio/inbound`
   - `Status callback URL`: `https://<your-ngrok>/webhooks/twilio/status`

## Endpoint contracts

### 1) Outbound request from Plain

`POST /api/plain/send`

Headers:

- `Plain-Request-Signature: <signature>`
- `Content-Type: application/json`

Body:

```json
{
  "plainThreadId": "th_123",
  "plainCustomerId": "c_123",
  "to": "+test number",
  "body": "Hello from Plain through Twilio WhatsApp"
}
```

Response (`202`):

```json
{
  "twilioMessageSid": "MMxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  "twilioStatus": "queued"
}
```

### 2) Plain webhook receiver

`POST /webhooks/plain`

Headers required:

- `Plain-Request-Signature: <signature>`

Behavior:

- verifies the raw webhook body with `@team-plain/webhooks` (`verifyPlainWebhook`)
- checks `thread.chat_sent` events and extracts outbound content from typed payload
- uses `thread.customer.externalId` as WhatsApp destination (must be E.164 phone string)
- deduplicates repeated events by webhook event `id` (in-memory)
- dispatches to Twilio send flow when payload has valid destination + text
- returns `202` for accepted/ignored unsupported events

### 3) Twilio inbound webhook

`POST /webhooks/twilio/inbound` (form-encoded)

- Validates `X-Twilio-Signature`
- Parses fields like `From`, `To`, `Body`, `NumMedia`, `MediaUrl0`
- Forwards normalized event to Plain adapter

### 4) Twilio status callback webhook

`POST /webhooks/twilio/status` (form-encoded)

- Validates `X-Twilio-Signature`
- Parses fields like `MessageSid`, `MessageStatus`, `ErrorCode`, `ErrorMessage`
- Enriches event with correlation data (`plainThreadId`, `plainCustomerId`) when available
- Forwards normalized event to Plain adapter

## Local verification flow

1. Run `npm run dev`.
2. Trigger outbound send (simulating Plain):

```bash
REQUEST_BODY='{
  "plainThreadId":"th_123",
  "plainCustomerId":"c_123",
  "to":"+testno",
  "body":"Test from Plain middleware"
}'

SIGNATURE=$(node -e "const crypto=require('node:crypto');const body=process.argv[1];const secret=process.argv[2];process.stdout.write(crypto.createHmac('sha256',secret).update(body).digest('hex'));" "$REQUEST_BODY" "$PLAIN_WEBHOOK_SECRET")

curl -X POST "http://localhost:3000/api/plain/send" \
  -H "Plain-Request-Signature: $SIGNATURE" \
  -H "Content-Type: application/json" \
  -d "$REQUEST_BODY"
```

You can run the same check with:

```bash
PLAIN_WEBHOOK_SECRET=... TEST_WHATSAPP_TO=+testno ./scripts/e2e-sandbox.sh
```

3. Confirm WhatsApp message delivery in your device and Twilio console logs.
4. Reply from your WhatsApp device to sandbox number.
5. Confirm middleware logs for inbound webhook event and status callback events.
6. Security check: send webhook payload without a valid signature and confirm `403`.

## Current Plain adapter behavior

Inbound handling now follows this rule:

- first inbound WhatsApp message for a participant: `createThread`
- subsequent messages from that participant: `sendCustomerChat`

Customer identity mapping for WhatsApp is:

- Plain customer `externalId` = WhatsApp phone number in E.164 (without `whatsapp:` prefix)
- inbound flow always runs `upsertCustomer` before thread write
- if customer exists, `onUpdate` path is used; otherwise `onCreate`
- if `upsertCustomer` by `externalId` fails due to existing email, middleware retries by `emailAddress` and updates `externalId`
- customer name uses Twilio `ProfileName` when present, otherwise falls back to phone number

Thread and message flow in Plain:

- create thread with `createThread` using `customerIdentifier.customerId` from the preceding `upsertCustomer` (Plain only allows one identifier field; `externalId` lookup can fail immediately after upsert even when the customer exists)
- customer `externalId` is still set to the WhatsApp phone on create/update via `upsertCustomer`
- write inbound customer messages with `sendCustomerChat` (not `replyToThread`, which is email-specific)
- if `CUSTOM_CHANNEL_PLAIN_LABEL_ID` is configured, include it in `createThread.labelTypeIds`

The Plain integration wrapper uses `@team-plain/graphql` with this customer upsert + thread routing strategy. Participant-to-thread mapping is currently in-memory, so restarting the service clears that map.

For production, replace the placeholder logging in `src/integrations/plainClient.ts` with your concrete Plain mutations for:

- message creation/update in the target thread object
- delivery status timeline updates
- any customer/thread linking strategy your Plain workspace expects

## Commands

- `npm run dev`: run in watch mode
- `npm run check`: type-check only
- `npm run build`: compile to `dist`
- `npm run start`: run compiled app

## Reference docs

- [Plain GraphQL SDK](https://www.plain.com/docs/graphql/sdk)
- [Twilio WhatsApp Quickstart](https://www.twilio.com/docs/whatsapp/quickstart)
