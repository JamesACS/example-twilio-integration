import type { PlainGraphqlClient } from "../integrations/plainClient.js";
import type {
  PlainInboundEvent,
  PlainOutboundMessageRequest,
  PlainStatusEvent
} from "../integrations/plainClient.js";
import type { TwilioMessagingClient } from "../integrations/twilioClient.js";
import type { MessageMapStore } from "../store/messageMapStore.js";

type OutboundBridgeResult = {
  twilioMessageSid: string;
  twilioStatus: string;
};

type TwilioInboundPayload = {
  MessageSid: string;
  From: string;
  To: string;
  Body?: string;
  NumMedia?: string;
  [key: string]: string | undefined;
};

type TwilioStatusPayload = {
  MessageSid: string;
  MessageStatus: string;
  ErrorCode?: string;
  ErrorMessage?: string;
};

export class MessageBridgeService {
  constructor(
    private readonly twilioClient: TwilioMessagingClient,
    private readonly plainClient: PlainGraphqlClient,
    private readonly messageMapStore: MessageMapStore
  ) {}

  async sendFromPlain(request: PlainOutboundMessageRequest): Promise<OutboundBridgeResult> {
    const validation = await this.plainClient.validateOutboundRequest(request);
    if (!validation.accepted) {
      throw new Error(validation.reason ?? "Outbound request was not accepted.");
    }

    const twilioMessage = await this.twilioClient.sendWhatsAppMessage({
      to: request.to,
      body: request.body
    });

    await this.messageMapStore.set({
      twilioMessageSid: twilioMessage.sid,
      plainThreadId: request.plainThreadId,
      plainCustomerId: request.plainCustomerId,
      createdAt: new Date().toISOString()
    });
    await this.messageMapStore.setThreadForParticipant(
      this.normalizeParticipantAddress(request.to),
      request.plainThreadId
    );

    return {
      twilioMessageSid: twilioMessage.sid,
      twilioStatus: twilioMessage.status
    };
  }

  async handleTwilioInbound(payload: TwilioInboundPayload): Promise<void> {
    const numMedia = Number(payload.NumMedia ?? "0");
    const mediaUrls: string[] = [];

    for (let i = 0; i < numMedia; i += 1) {
      const mediaUrl = payload[`MediaUrl${i}`];
      if (mediaUrl) {
        mediaUrls.push(mediaUrl);
      }
    }

    const event: PlainInboundEvent = {
      from: payload.From,
      to: payload.To,
      profileName: payload.ProfileName,
      body: payload.Body ?? "",
      twilioMessageSid: payload.MessageSid,
      mediaUrls,
      receivedAt: new Date().toISOString()
    };

    const participantAddress = this.normalizeParticipantAddress(payload.From);
    const existingThreadId = await this.messageMapStore.getThreadForParticipant(participantAddress);

    const threadWrite = existingThreadId
      ? await this.plainClient.publishInboundWhatsAppEventToExistingThread(event, existingThreadId)
      : await this.plainClient.createOrReplyToThread(event);

    await this.messageMapStore.setThreadForParticipant(participantAddress, threadWrite.plainThreadId);
    await this.messageMapStore.set({
      twilioMessageSid: payload.MessageSid,
      plainThreadId: threadWrite.plainThreadId,
      createdAt: new Date().toISOString()
    });
  }

  async handleTwilioStatus(payload: TwilioStatusPayload): Promise<void> {
    const correlation = await this.messageMapStore.getByTwilioSid(payload.MessageSid);
    const event: PlainStatusEvent = {
      twilioMessageSid: payload.MessageSid,
      status: payload.MessageStatus,
      errorCode: payload.ErrorCode,
      errorMessage: payload.ErrorMessage,
      updatedAt: new Date().toISOString(),
      plainThreadId: correlation?.plainThreadId,
      plainCustomerId: correlation?.plainCustomerId
    };

    await this.plainClient.publishDeliveryStatusEvent(event);
  }

  private normalizeParticipantAddress(rawAddress: string): string {
    return rawAddress.replace(/^whatsapp:/, "");
  }
}
