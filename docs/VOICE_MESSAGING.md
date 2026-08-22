# WhatsApp Voice Messaging

This optional feature records a transaction from a WhatsApp text or voice note.
Twilio delivers the message, Whisper transcribes audio, and the AI parser asks
the sender to confirm the extracted transaction.

## Prerequisites

Set the following environment variables:

```env
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_WHATSAPP_FROM=whatsapp:+14155238886
TWILIO_WEBHOOK_URL=https://your-public-domain.example/webhook/whatsapp
SUPABASE_SERVICE_ROLE_KEY=...
OPENAI_API_KEY=...
```

`TWILIO_WEBHOOK_URL` must exactly match the public URL configured in Twilio.
The backend validates each request with Twilio's `X-Twilio-Signature` before it
parses or stores any data.

## Tenant Routing

There is no default organization. Map every inbound destination number to the
organization that owns it before enabling the webhook:

```sql
INSERT INTO messaging_endpoints (organization_id, provider, channel, address)
VALUES ('<organization UUID>', 'twilio', 'whatsapp', '+14155551212');
```

The endpoint address is the normalized E.164 destination number, without the
`whatsapp:` prefix. An unknown or disabled endpoint is rejected.

## Flow

1. A user sends a text or voice note to the configured WhatsApp number.
2. The backend verifies the Twilio signature and resolves the organization.
3. Audio is transcribed and the text is parsed into a proposed transaction.
4. The user replies `SI` or `NO`.
5. A confirmed transaction is stored with status `posted` in the mapped organization.

Confirmation sessions currently live in memory for five minutes. For multiple
instances or restart resilience, replace `SessionManager` with durable storage
before production rollout.
