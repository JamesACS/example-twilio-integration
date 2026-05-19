import { validateRequest } from "twilio";

type TwilioWebhookPayload = Record<string, string | undefined>;

export const verifyTwilioSignature = (args: {
  authToken: string;
  signatureHeader: string | undefined;
  requestUrl: string;
  payload: TwilioWebhookPayload;
}): boolean => {
  const { authToken, signatureHeader, requestUrl, payload } = args;
  if (!signatureHeader) {
    return false;
  }
  return validateRequest(authToken, signatureHeader, requestUrl, payload);
};
