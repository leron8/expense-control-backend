# Caja Facil Backend

Express API for the Caja Facil multi-tenant expenses SaaS. It uses Supabase
Auth and row-level security; protected requests require a bearer token and an
active organization header.

## Setup

1. Run `db/01_core_schema.sql`, `db/02_rls_policies.sql`,
   `db/03_messaging_endpoints.sql`, and `db/04_personal_workspace.sql` in
   Supabase.
2. Copy `.env.example` to `.env` and provide your Supabase keys.
3. Run `npm install` followed by `npm run dev`.

The API listens on `http://localhost:3001` by default.

## Authentication

Protected routes use:

```text
Authorization: Bearer <Supabase access token>
x-org-id: <organization UUID>
```

Each request gets its own Supabase client with the caller's JWT, so RLS applies
to all organization data.

## Routes

- `POST /auth/login`, `POST /auth/register`, `POST /auth/forgot-password`
- `POST /auth/update-password`, `POST /auth/onboarding`, `GET /auth/me`
- `/api/transactions`, `/api/dashboard`, `/api/accounts`, `/api/categories`
- `/api/clients`, `/api/suppliers`, `/api/ai/parse`

The legacy `POST /auth/magic-link` route is still present in the backend for a
future rollback, but the current UI no longer calls it.

`GET /auth/me` now guarantees that a first-time user has at least one
workspace. If the caller has no memberships yet, the database creates a
personal workspace, attaches the user as `owner`, and returns it with the rest
of their organizations.

## WhatsApp

Inbound WhatsApp is optional. It is enabled only when Twilio credentials,
`TWILIO_WEBHOOK_URL`, and `SUPABASE_SERVICE_ROLE_KEY` are set. The webhook
validates Twilio's signature and maps its destination number to an organization
through `messaging_endpoints`; it never falls back to a default organization.

Create an active endpoint mapping before enabling a webhook:

```sql
INSERT INTO messaging_endpoints (organization_id, provider, channel, address)
VALUES ('<organization UUID>', 'twilio', 'whatsapp', '+14155551212');
```

`TWILIO_WEBHOOK_URL` must exactly match the public URL configured in Twilio.
Confirmation sessions are still in memory, so WhatsApp ingestion is currently
intended for a single server instance.
