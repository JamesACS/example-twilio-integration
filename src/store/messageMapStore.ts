export type MessageCorrelation = {
  twilioMessageSid: string;
  plainThreadId: string;
  plainCustomerId?: string;
  createdAt: string;
};

export interface MessageMapStore {
  set(correlation: MessageCorrelation): Promise<void>;
  getByTwilioSid(twilioMessageSid: string): Promise<MessageCorrelation | undefined>;
  setThreadForParticipant(participantAddress: string, plainThreadId: string): Promise<void>;
  getThreadForParticipant(participantAddress: string): Promise<string | undefined>;
}

export class InMemoryMessageMapStore implements MessageMapStore {
  private readonly map = new Map<string, MessageCorrelation>();
  private readonly participantThreadMap = new Map<string, string>();

  async set(correlation: MessageCorrelation): Promise<void> {
    this.map.set(correlation.twilioMessageSid, correlation);
  }

  async getByTwilioSid(twilioMessageSid: string): Promise<MessageCorrelation | undefined> {
    return this.map.get(twilioMessageSid);
  }

  async setThreadForParticipant(participantAddress: string, plainThreadId: string): Promise<void> {
    this.participantThreadMap.set(participantAddress, plainThreadId);
  }

  async getThreadForParticipant(participantAddress: string): Promise<string | undefined> {
    return this.participantThreadMap.get(participantAddress);
  }
}
