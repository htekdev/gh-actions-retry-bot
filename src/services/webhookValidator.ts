import crypto from "crypto";

export function verifyWebhookSignature(
  payload: string,
  signatureHeader: string | null,
  secret: string
): boolean {
  if (!signatureHeader) {
    return false;
  }

  if (!secret) {
    throw new Error("GITHUB_WEBHOOK_SECRET is not configured");
  }

  const expectedPrefix = "sha256=";
  if (!signatureHeader.startsWith(expectedPrefix)) {
    return false;
  }

  const hmac = crypto.createHmac("sha256", secret);
  const digest = expectedPrefix + hmac.update(payload).digest("hex");

  const sig = Buffer.from(signatureHeader, "utf8");
  const expected = Buffer.from(digest, "utf8");

  if (sig.length !== expected.length) {
    return false;
  }

  return crypto.timingSafeEqual(sig, expected);
}
