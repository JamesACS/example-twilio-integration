import { config as loadDotenv } from "dotenv";
import { z } from "zod";

loadDotenv();

const EnvSchema = z.object({
  PORT: z.coerce.number().default(3000),
  PUBLIC_BASE_URL: z.string().url(),
  TWILIO_ACCOUNT_SID: z.string().min(1),
  TWILIO_AUTH_TOKEN: z.string().min(1),
  TWILIO_WHATSAPP_FROM: z.string().regex(/^whatsapp:\+\d{7,15}$/),
  PLAIN_API_KEY: z.string().min(1),
  PLAIN_WEBHOOK_SECRET: z.string().min(12),
  CUSTOM_CHANNEL_PLAIN_LABEL_ID: z.string().min(1).optional()
});

export type Env = z.infer<typeof EnvSchema>;

export const env: Env = EnvSchema.parse(process.env);
