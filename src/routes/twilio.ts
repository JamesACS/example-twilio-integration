import { Router } from "express";
import { env } from "../config/env.js";
import { verifyTwilioSignature } from "../security/verifyTwilioSignature.js";
import type { MessageBridgeService } from "../services/messageBridge.js";

type TwilioFormPayload = Record<string, string | undefined>;

const asFormPayload = (body: unknown): TwilioFormPayload => {
  if (!body || typeof body !== "object") {
    return {};
  }

  const payload: TwilioFormPayload = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (typeof value === "string") {
      payload[key] = value;
      continue;
    }
    if (Array.isArray(value) && value.length > 0) {
      const first = value[0];
      if (typeof first === "string") {
        payload[key] = first;
      }
    }
  }
  return payload;
};

const webhookUrl = (path: string): string => {
  const base = env.PUBLIC_BASE_URL.endsWith("/")
    ? env.PUBLIC_BASE_URL.slice(0, -1)
    : env.PUBLIC_BASE_URL;
  return `${base}${path}`;
};

export const buildTwilioRouter = (bridge: MessageBridgeService): Router => {
  const router = Router();

  router.post("/inbound", async (req, res) => {
    const payload = asFormPayload(req.body);
    console.log("twilio.inbound.received", {
      messageSid: payload.MessageSid,
      from: payload.From,
      to: payload.To
    });

    const isValid = verifyTwilioSignature({
      authToken: env.TWILIO_AUTH_TOKEN,
      signatureHeader: req.get("x-twilio-signature"),
      requestUrl: webhookUrl(req.originalUrl),
      payload
    });

    if (!isValid) {
      console.warn("twilio.inbound.invalid_signature");
      return res.status(403).json({ error: "Invalid Twilio signature." });
    }

    if (!payload.MessageSid || !payload.From || !payload.To) {
      return res.status(400).json({ error: "Missing required Twilio fields." });
    }

    try {
      await bridge.handleTwilioInbound({
        MessageSid: payload.MessageSid,
        From: payload.From,
        To: payload.To,
        Body: payload.Body,
        NumMedia: payload.NumMedia,
        ...payload
      });
      return res.status(204).send();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      console.error("twilio.inbound.processing_error", { message });
      return res.status(500).json({ error: message });
    }
  });

  router.post("/status", async (req, res) => {
    const payload = asFormPayload(req.body);
    console.log("twilio.status.received", {
      messageSid: payload.MessageSid,
      status: payload.MessageStatus
    });

    const isValid = verifyTwilioSignature({
      authToken: env.TWILIO_AUTH_TOKEN,
      signatureHeader: req.get("x-twilio-signature"),
      requestUrl: webhookUrl(req.originalUrl),
      payload
    });

    if (!isValid) {
      console.warn("twilio.status.invalid_signature");
      return res.status(403).json({ error: "Invalid Twilio signature." });
    }

    if (!payload.MessageSid || !payload.MessageStatus) {
      return res.status(400).json({ error: "Missing status callback fields." });
    }

    try {
      await bridge.handleTwilioStatus({
        MessageSid: payload.MessageSid,
        MessageStatus: payload.MessageStatus,
        ErrorCode: payload.ErrorCode,
        ErrorMessage: payload.ErrorMessage
      });
      return res.status(204).send();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      console.error("twilio.status.processing_error", { message });
      return res.status(500).json({ error: message });
    }
  });

  return router;
};
