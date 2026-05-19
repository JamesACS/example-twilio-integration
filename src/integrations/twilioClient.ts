import twilio, { type Twilio } from "twilio";
import { env } from "../config/env.js";

export type SendWhatsAppInput = {
  to: string;
  body: string;
};

export type SendWhatsAppResult = {
  sid: string;
  status: string;
};

const toWhatsappAddress = (phoneNumber: string): string => {
  if (phoneNumber.startsWith("whatsapp:")) {
    return phoneNumber;
  }
  return `whatsapp:${phoneNumber}`;
};

const statusCallbackUrl = (): string => {
  const base = env.PUBLIC_BASE_URL.endsWith("/")
    ? env.PUBLIC_BASE_URL.slice(0, -1)
    : env.PUBLIC_BASE_URL;
  return `${base}/webhooks/twilio/status`;
};

export class TwilioMessagingClient {
  private readonly client: Twilio;

  constructor() {
    this.client = twilio(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN);
  }

  async sendWhatsAppMessage(input: SendWhatsAppInput): Promise<SendWhatsAppResult> {
    const message = await this.client.messages.create({
      from: env.TWILIO_WHATSAPP_FROM,
      to: toWhatsappAddress(input.to),
      body: input.body,
      statusCallback: statusCallbackUrl()
    });

    return {
      sid: message.sid,
      status: message.status ?? "queued"
    };
  }
}
