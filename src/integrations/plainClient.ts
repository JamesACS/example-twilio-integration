import { PlainClient } from "@team-plain/graphql";
import { env } from "../config/env.js";

export type PlainOutboundMessageRequest = {
  plainThreadId: string;
  plainCustomerId: string;
  to: string;
  body: string;
};

export type PlainOutboundResult = {
  accepted: boolean;
  reason?: string;
};

export type PlainInboundEvent = {
  from: string;
  to: string;
  profileName?: string;
  body: string;
  twilioMessageSid: string;
  mediaUrls: string[];
  receivedAt: string;
};

export type PlainStatusEvent = {
  twilioMessageSid: string;
  status: string;
  errorCode?: string;
  errorMessage?: string;
  updatedAt: string;
  plainThreadId?: string;
  plainCustomerId?: string;
};

type PlainClientWithAnyMethods = PlainClient & {
  mutation: {
    upsertCustomer?: (args: unknown) => Promise<unknown>;
    createThread?: (args: unknown) => Promise<unknown>;
    replyToThread?: (args: unknown) => Promise<unknown>;
    sendCustomerChat?: (args: unknown) => Promise<unknown>;
  };
};

type ThreadWriteResult = {
  plainThreadId: string;
};

export class PlainGraphqlClient {
  private readonly client: PlainClientWithAnyMethods;

  constructor() {
    this.client = new PlainClient({
      apiKey: env.PLAIN_API_KEY
    }) as PlainClientWithAnyMethods;
  }

  async validateOutboundRequest(_: PlainOutboundMessageRequest): Promise<PlainOutboundResult> {
    if (!this.client.mutation?.upsertCustomer) {
      return {
        accepted: true,
        reason: "Skipping upsertCustomer validation because mutation is unavailable in current Plain schema."
      };
    }

    return {
      accepted: true
    };
  }

  async publishInboundWhatsAppEvent(event: PlainInboundEvent): Promise<void> {
    await this.createOrReplyToThread(event);
  }

  async publishInboundWhatsAppEventToExistingThread(
    event: PlainInboundEvent,
    plainThreadId: string
  ): Promise<ThreadWriteResult> {
    return this.createOrReplyToThread(event, plainThreadId);
  }

  async createOrReplyToThread(
    event: PlainInboundEvent,
    plainThreadId?: string
  ): Promise<ThreadWriteResult> {
    const normalizedPhone = this.normalizeWhatsAppAddress(event.from);
    const preferredName = this.resolvePreferredCustomerName(event);
    const threadTitle = this.buildThreadTitleFromMessage(event);
    const customerExternalId = normalizedPhone;
    const exampleEmail = this.toCustomerPlaceholderEmail(normalizedPhone);
    const plainCustomerId = await this.upsertCustomerWithFallback({
      customerName: preferredName,
      customerExternalId,
      exampleEmail
    });
    if (!plainCustomerId) {
      throw new Error("Unable to resolve Plain customer ID from upsertCustomer.");
    }

    if (plainThreadId && this.client.mutation?.sendCustomerChat) {
      const chatResult = (await this.client.mutation.sendCustomerChat({
        input: {
          threadId: plainThreadId,
          customerId: plainCustomerId,
          text: event.body
        }
      })) as Record<string, unknown>;

      this.throwIfMutationError("sendCustomerChat", chatResult);
      return { plainThreadId };
    }

    if (!this.client.mutation?.createThread) {
      throw new Error(
        "Plain createThread mutation is unavailable. Ensure your API key has thread write permissions."
      );
    }

    // Use customerId from upsertCustomer — Plain only allows one of customerId,
    // emailAddress, or externalId on CustomerIdentifierInput. Lookup by externalId
    // can fail right after upsert (e.g. indexing / update path) even though the
    // customer exists; customerId is authoritative for the same request.
    const createResult = (await this.client.mutation.createThread({
      input: {
        title: threadTitle,
        customerIdentifier: {
          customerId: plainCustomerId
        },
        ...(env.CUSTOM_CHANNEL_PLAIN_LABEL_ID
          ? { labelTypeIds: [env.CUSTOM_CHANNEL_PLAIN_LABEL_ID] }
          : {})
      }
    })) as Record<string, unknown>;

    this.throwIfMutationError("createThread", createResult);
    const createdThreadId = this.extractThreadId(createResult);
    if (!createdThreadId) {
      throw new Error("createThread succeeded but no thread ID was returned.");
    }

    if (!this.client.mutation?.sendCustomerChat) {
      throw new Error(
        "Plain sendCustomerChat mutation is unavailable. Ensure your API key has thread write permissions."
      );
    }

    const firstChatResult = (await this.client.mutation.sendCustomerChat({
      input: {
        threadId: createdThreadId,
        customerId: plainCustomerId,
        text: event.body
      }
    })) as Record<string, unknown>;

    this.throwIfMutationError("sendCustomerChat", firstChatResult);

    return { plainThreadId: createdThreadId };
  }

  async publishDeliveryStatusEvent(event: PlainStatusEvent): Promise<void> {
    // Replace with your domain-specific Plain mutation after selecting target object model.
    console.log("plain.twilio.delivery_status", event);
  }

  private async upsertCustomerWithFallback(args: {
    customerName: string;
    customerExternalId: string;
    exampleEmail: string;
  }): Promise<string | undefined> {
    const { customerName, customerExternalId, exampleEmail } = args;
    if (!this.client.mutation?.upsertCustomer) {
      return undefined;
    }

    const baseInput = {
      onCreate: {
        fullName: customerName,
        email: {
          email: exampleEmail,
          isVerified: false
        }
      },
      onUpdate: {
        fullName: {
          value: customerName
        },
        email: {
          email: exampleEmail,
          isVerified: false
        },
        externalId: {
          value: customerExternalId
        }
      }
    };

    const firstResult = (await this.client.mutation.upsertCustomer({
      input: {
        identifier: { externalId: customerExternalId },
        ...baseInput
      }
    })) as Record<string, unknown>;

    const firstError = this.getMutationError(firstResult);
    if (!firstError) {
      return this.extractCustomerId(firstResult);
    }

    const emailAlreadyExists = (firstError.message ?? "").includes(
      "already exists with the provided email address"
    );
    if (!emailAlreadyExists) {
      this.throwIfMutationError("upsertCustomer", firstResult);
    }

    const fallbackResult = (await this.client.mutation.upsertCustomer({
      input: {
        identifier: { emailAddress: exampleEmail },
        ...baseInput
      }
    })) as Record<string, unknown>;

    this.throwIfMutationError("upsertCustomer", fallbackResult);
    return this.extractCustomerId(fallbackResult);
  }

  private getMutationError(result: Record<string, unknown>):
    | {
        message?: string;
        type?: string;
        code?: string;
        fields?: Array<{ field?: string; message?: string }>;
      }
    | undefined {
    return result.error as
      | {
          message?: string;
          type?: string;
          code?: string;
          fields?: Array<{ field?: string; message?: string }>;
        }
      | undefined;
  }

  private throwIfMutationError(mutationName: string, result: Record<string, unknown>): void {
    const error = this.getMutationError(result);
    if (error?.message) {
      const details = (error.fields ?? [])
        .map((fieldError) => `${fieldError.field ?? "unknown"}: ${fieldError.message ?? "invalid"}`)
        .join("; ");
      const suffix = details.length > 0 ? ` (${details})` : "";
      throw new Error(
        `Plain ${mutationName} failed: ${error.message}${suffix}`
      );
    }
  }

  private extractThreadId(result: Record<string, unknown>): string | undefined {
    const directThreadId = result.threadId;
    if (typeof directThreadId === "string" && directThreadId.length > 0) {
      return directThreadId;
    }

    const thread = result.thread as { id?: string } | undefined;
    if (typeof thread?.id === "string" && thread.id.length > 0) {
      return thread.id;
    }

    const createThread = result.createThread as { thread?: { id?: string } } | undefined;
    if (typeof createThread?.thread?.id === "string" && createThread.thread.id.length > 0) {
      return createThread.thread.id;
    }

    return undefined;
  }

  private normalizeWhatsAppAddress(rawAddress: string): string {
    return rawAddress.replace(/^whatsapp:/, "");
  }

  private toCustomerPlaceholderEmail(phoneNumber: string): string {
    const localPart = phoneNumber.replace(/^\+/, "").replace(/[^\d]/g, "");
    return `${localPart}@plain-customer.com`;
  }

  private resolvePreferredCustomerName(event: PlainInboundEvent): string {
    const cleanedProfileName = event.profileName?.trim();
    if (cleanedProfileName && cleanedProfileName.length > 0) {
      return cleanedProfileName;
    }
    return this.normalizeWhatsAppAddress(event.from);
  }

  private buildThreadTitleFromMessage(event: PlainInboundEvent): string {
    const trimmedBody = event.body.trim();
    if (trimmedBody.length === 0) {
      return `WhatsApp ${this.normalizeWhatsAppAddress(event.from)}`;
    }

    const words = trimmedBody.split(/\s+/).slice(0, 6);
    const title = words.join(" ");
    const truncated = words.join(" ") !== trimmedBody;
    return truncated ? `${title}...` : title;
  }

  private extractCustomerId(result: Record<string, unknown>): string | undefined {
    const customer = result.customer as { id?: string } | undefined;
    if (typeof customer?.id === "string" && customer.id.length > 0) {
      return customer.id;
    }

    const upsertCustomer = result.upsertCustomer as { customer?: { id?: string } } | undefined;
    if (typeof upsertCustomer?.customer?.id === "string" && upsertCustomer.customer.id.length > 0) {
      return upsertCustomer.customer.id;
    }

    return undefined;
  }
}
