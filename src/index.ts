import dotenv from "dotenv";
dotenv.config();

import express from "express";
import cors from "cors";
import { loadEnv } from "./env";
import { getAdminClient, getAnonClient } from "./services/supabase";
import { requireAuth } from "./middleware/auth";
import { createAuthRouter } from "./routes/auth";
import { createTransactionsRouter } from "./routes/transactions";
import { createDashboardRouter } from "./routes/dashboard";
import { createClientsRouter } from "./routes/clients";
import { createSuppliersRouter } from "./routes/suppliers";
import { createAccountsRouter } from "./routes/accounts";
import { createCategoriesRouter } from "./routes/categories";
import { createMessagingRouter } from "./routes/messaging";
import { createAIRouter } from "./routes/ai";
import { getMessagingRegistry } from "./messaging/registry";
import { TwilioProvider, TwilioIncomingHandler } from "./messaging/twilio-provider";
import { getAIRegistry } from "./ai/registry";
import { RuleEngineProvider } from "./ai/rule-engine";
import { OpenAIProvider } from "./ai/openai-provider";
import { HybridProvider } from "./ai/hybrid-provider";
import { SessionManager } from "./services/session";
import { OpenAIAudioTranscriber } from "./audio/openai-transcriber";

async function main() {
  const env = loadEnv();

  // Cliente anónimo (respeta RLS, usa auth.users)
  const db = getAnonClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY);

  // ── Inicializar AI ──────────────────────────────────────────────────
  const ai = getAIRegistry();

  const ruleEngine = new RuleEngineProvider();
  ai.registerProvider(ruleEngine, false);

  let openaiProvider = null;
  if (env.OPENAI_API_KEY) {
    openaiProvider = new OpenAIProvider({
      apiKey: env.OPENAI_API_KEY,
      model: env.OPENAI_MODEL,
    });
    ai.registerProvider(openaiProvider, false);
    console.log(`AI: OpenAI provider registered (model: ${env.OPENAI_MODEL})`);
  }

  const hybridProvider = new HybridProvider({
    ruleEngine,
    openaiProvider,
    metrics: ai.getMetrics(),
    confidenceThreshold: 0.6,
  });
  ai.registerProvider(hybridProvider, true);
  console.log("AI: Hybrid provider registered (rules first, then OpenAI fallback)");
  console.log(`AI: Metrics collector active: ${ai.getMetrics().getStats().totalRequests} requests so far`);

  // ── Inicializar mensajería ──────────────────────────────────────────
  const messaging = getMessagingRegistry();
  const sessionManager = new SessionManager();

  // Inicializar transcriptor de audio (Whisper) si hay API key de OpenAI
  let audioTranscriber: OpenAIAudioTranscriber | undefined;
  if (env.OPENAI_API_KEY) {
    audioTranscriber = new OpenAIAudioTranscriber({
      apiKey: env.OPENAI_API_KEY,
      model: "whisper-1",
    });
    console.log("Audio: OpenAI Whisper transcriber registered");
  }

  if (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_WHATSAPP_FROM) {
    const twilioProvider = new TwilioProvider({
      accountSid: env.TWILIO_ACCOUNT_SID,
      authToken: env.TWILIO_AUTH_TOKEN,
      whatsappFrom: env.TWILIO_WHATSAPP_FROM,
      smsFrom: env.TWILIO_SMS_FROM,
    });
    messaging.registerProvider(twilioProvider);
    if (env.TWILIO_WEBHOOK_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
      messaging.registerIncomingHandler(new TwilioIncomingHandler(env.TWILIO_AUTH_TOKEN, env.TWILIO_WEBHOOK_URL));
    } else {
      console.warn("Messaging: inbound webhooks disabled (set TWILIO_WEBHOOK_URL and SUPABASE_SERVICE_ROLE_KEY)");
    }
    console.log("Messaging: Twilio provider registered");
  } else {
    console.log("Messaging: Twilio not configured (set TWILIO_* env vars to enable)");
  }

  const app = express();
  app.use(cors({ origin: "*" }));
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));

  // Health
  app.get("/health", (_req, res) => res.json({ ok: true, service: "caja-facil" }));

  // Auth routes
  app.use("/auth", createAuthRouter(
    db,
    env.APP_URL,
    env.SUPABASE_URL,
    env.SUPABASE_ANON_KEY,
    env.SUPABASE_SERVICE_ROLE_KEY,
  ));

  // AI routes (parseo y métricas - requiere auth)
  app.use("/api/ai", requireAuth(db, env.SUPABASE_URL, env.SUPABASE_ANON_KEY), createAIRouter(ai));

  // Messaging webhooks (sin auth - Twilio firma)
  if (env.SUPABASE_SERVICE_ROLE_KEY) {
    const messagingDb = getAdminClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
    app.use(createMessagingRouter(messaging, messagingDb, ai, sessionManager, audioTranscriber));
  }

  // Protected routes
  app.use("/api/transactions", requireAuth(db, env.SUPABASE_URL, env.SUPABASE_ANON_KEY), createTransactionsRouter());
  app.use("/api/dashboard", requireAuth(db, env.SUPABASE_URL, env.SUPABASE_ANON_KEY), createDashboardRouter());
  app.use("/api/clients", requireAuth(db, env.SUPABASE_URL, env.SUPABASE_ANON_KEY), createClientsRouter());
  app.use("/api/suppliers", requireAuth(db, env.SUPABASE_URL, env.SUPABASE_ANON_KEY), createSuppliersRouter());
  app.use("/api/accounts", requireAuth(db, env.SUPABASE_URL, env.SUPABASE_ANON_KEY), createAccountsRouter());
  app.use("/api/categories", requireAuth(db, env.SUPABASE_URL, env.SUPABASE_ANON_KEY), createCategoriesRouter());

  app.listen(env.PORT, () => {
    console.log(`Caja Fácil API running on http://localhost:${env.PORT}`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
