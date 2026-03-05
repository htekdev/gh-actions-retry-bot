import { describe, it, expect } from "vitest";
import crypto from "crypto";
import { verifyWebhookSignature } from "../src/services/webhookValidator.js";

function computeSignature(payload: string, secret: string): string {
  const hmac = crypto.createHmac("sha256", secret);
  return "sha256=" + hmac.update(payload).digest("hex");
}

describe("verifyWebhookSignature", () => {
  const secret = "test-webhook-secret";

  it("returns true for a valid signature", () => {
    const payload = '{"action":"completed"}';
    const signature = computeSignature(payload, secret);

    expect(verifyWebhookSignature(payload, signature, secret)).toBe(true);
  });

  it("returns false for an invalid signature", () => {
    const payload = '{"action":"completed"}';
    const signature = "sha256=deadbeef0000000000000000000000000000000000000000000000000000abcd";

    expect(verifyWebhookSignature(payload, signature, secret)).toBe(false);
  });

  it("returns false when signature header is null", () => {
    const payload = '{"action":"completed"}';

    expect(verifyWebhookSignature(payload, null, secret)).toBe(false);
  });

  it("returns false when signature has wrong prefix (sha1= instead of sha256=)", () => {
    const payload = '{"action":"completed"}';
    const hmac = crypto.createHmac("sha256", secret);
    const digest = hmac.update(payload).digest("hex");
    const signature = `sha1=${digest}`;

    expect(verifyWebhookSignature(payload, signature, secret)).toBe(false);
  });

  it("throws Error when secret is empty", () => {
    const payload = '{"action":"completed"}';
    const signature = "sha256=abc123";

    expect(() => verifyWebhookSignature(payload, signature, "")).toThrow(
      "GITHUB_WEBHOOK_SECRET is not configured"
    );
  });

  it("returns true for empty payload with valid signature", () => {
    const payload = "";
    const signature = computeSignature(payload, secret);

    expect(verifyWebhookSignature(payload, signature, secret)).toBe(true);
  });

  it("returns false when signature length differs from expected", () => {
    const payload = '{"action":"completed"}';
    const signature = "sha256=short";

    expect(verifyWebhookSignature(payload, signature, secret)).toBe(false);
  });
});
