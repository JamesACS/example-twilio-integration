import crypto from "node:crypto";

export const verifyPlainRequestSignature = (args: {
  rawBody: string;
  signatureHeader: string | undefined;
  secret: string;
}): boolean => {
  const { rawBody, signatureHeader, secret } = args;
  if (!signatureHeader) {
    return false;
  }

  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  if (signatureHeader.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(signatureHeader), Buffer.from(expected));
};
