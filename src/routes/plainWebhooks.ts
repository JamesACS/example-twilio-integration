import {
  type ThreadChatSentPublicEventPayload,
  verifyPlainWebhook
} from "@team-plain/webhooks";
import { Router, type Request } from "express";
import { env } from "../config/env.js";
import type { MessageBridgeService } from "../services/messageBridge.js";

const normalizePhone = (raw: string): string | undefined => {
  const normalized = raw.replace(/^whatsapp:/, "");
  return /^\+?\d{7,15}$/.test(normalized) ? normalized : undefined;
};

const getRawBody = (req: Request): string | undefined => {
  const withRaw = req as Request & { rawBody?: string };
  if (withRaw.rawBody) {
    return withRaw.rawBody;
  }
  if (typeof req.body === "string") {
    return req.body;
  }
  return undefined;
};

const toOutboundFromChatSent = (
  payload: ThreadChatSentPublicEventPayload
):
  | {
      plainThreadId: string;
      plainCustomerId: string;
      to: string;
      body: string;
    }
  | undefined => {
  const plainThreadId = payload.thread.id;
  const plainCustomerId = payload.thread.customer.id;
  const toExternalId = payload.thread.customer.externalId;
  const body = payload.chat.text?.trim() ?? "";

  if (!toExternalId || body.length === 0) {
    return undefined;
  }

  const to = normalizePhone(toExternalId);
  if (!to) {
    return undefined;
  }

  return {
    plainThreadId,
    plainCustomerId,
    to,
    body
  };
};

export const buildPlainWebhookRouter = (bridge: MessageBridgeService): Router => {
  const router = Router();
  const processedEventIds = new Set<string>();

  router.post("/", async (req, res) => {
    const rawBody = getRawBody(req);
    if (!rawBody) {
      return res.status(400).json({ error: "Missing raw webhook body." });
    }

    const signature = req.get("plain-request-signature");
    if (!signature) {
      return res.status(401).json({ error: "Missing Plain signature header." });
    }

    const verification = verifyPlainWebhook(rawBody, signature, env.PLAIN_WEBHOOK_SECRET);
    if (verification.error) {
      return res.status(401).json({
        error: verification.error.message
      });
    }

    const webhook = verification.data;
    if (processedEventIds.has(webhook.id)) {
      return res.status(200).json({ accepted: true, deduplicated: true });
    }
    processedEventIds.add(webhook.id);

    if (webhook.type !== "thread.chat_sent" || webhook.payload.eventType !== "thread.chat_sent") {
      return res.status(202).json({
        accepted: true,
        reason: `Ignoring unsupported Plain event type: ${webhook.type}`
      });
    }

    const outbound = toOutboundFromChatSent(webhook.payload as ThreadChatSentPublicEventPayload);
    if (!outbound) {
      return res.status(202).json({
        accepted: true,
        reason: "thread.chat_sent payload did not include a valid customer externalId and chat text."
      });
    }

    try {
      const result = await bridge.sendFromPlain({
        plainThreadId: outbound.plainThreadId,
        plainCustomerId: outbound.plainCustomerId,
        to: outbound.to,
        body: outbound.body
      });

      return res.status(202).json({
        accepted: true,
        twilioMessageSid: result.twilioMessageSid,
        twilioStatus: result.twilioStatus
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      return res.status(500).json({ error: message });
    }
  });

  return router;
};
