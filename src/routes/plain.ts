import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { verifyPlainRequestSignature } from "../security/verifyPlainRequestSignature.js";
import type { MessageBridgeService } from "../services/messageBridge.js";

const SendMessageSchema = z.object({
  plainThreadId: z.string().min(1),
  plainCustomerId: z.string().min(1),
  to: z.string().regex(/^\+?\d{7,15}$/),
  body: z.string().min(1).max(4096)
});

export const buildPlainRouter = (bridge: MessageBridgeService): Router => {
  const router = Router();

  router.post("/send", async (req, res) => {
    const rawBody = (req as { rawBody?: string }).rawBody;
    if (!rawBody) {
      return res.status(400).json({ error: "Missing raw request body." });
    }

    const signature = req.get("plain-request-signature");
    const isValid = verifyPlainRequestSignature({
      rawBody,
      signatureHeader: signature,
      secret: env.PLAIN_WEBHOOK_SECRET
    });
    if (!isValid) {
      return res.status(401).json({ error: "Invalid Plain request signature." });
    }

    const parsed = SendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid request body.",
        details: parsed.error.flatten()
      });
    }

    try {
      const result = await bridge.sendFromPlain(parsed.data);
      return res.status(202).json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      return res.status(500).json({ error: message });
    }
  });

  return router;
};
