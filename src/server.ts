import express from "express";
import { env } from "./config/env.js";
import { PlainGraphqlClient } from "./integrations/plainClient.js";
import { TwilioMessagingClient } from "./integrations/twilioClient.js";
import { buildPlainRouter } from "./routes/plain.js";
import { buildPlainWebhookRouter } from "./routes/plainWebhooks.js";
import { buildTwilioRouter } from "./routes/twilio.js";
import { MessageBridgeService } from "./services/messageBridge.js";
import { InMemoryMessageMapStore } from "./store/messageMapStore.js";

const app = express();

app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: string }).rawBody = buf.toString("utf8");
    }
  })
);
app.use(express.urlencoded({ extended: false }));

const twilioClient = new TwilioMessagingClient();
const plainClient = new PlainGraphqlClient();
const messageStore = new InMemoryMessageMapStore();
const bridge = new MessageBridgeService(twilioClient, plainClient, messageStore);

app.get("/health", (_req, res) => {
  res.status(200).json({ ok: true });
});

app.use("/api/plain", buildPlainRouter(bridge));
app.use("/webhooks/plain", buildPlainWebhookRouter(bridge));
app.use("/webhooks/twilio", buildTwilioRouter(bridge));

app.listen(env.PORT, () => {
  console.log(`plain-twilio middleware listening on port ${env.PORT}`);
});
