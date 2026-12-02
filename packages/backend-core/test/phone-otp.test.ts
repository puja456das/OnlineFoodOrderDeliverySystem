import assert from "node:assert/strict";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import test from "node:test";
import { requireRole, type JwtClaims } from "../src/security.js";
import {
  createTwilioVerifyProvider,
  getTwilioVerifyProvider,
  SmsConfigurationError,
  type PhoneOtpProvider,
} from "../src/phone-otp.js";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:5432/test";
const { authRouter } = await import("../src/routes/auth.js");

const jwtSecret = "a".repeat(48);
const phone = "+8801712345678";

test("Twilio Verify sends SMS requests and accepts only approved checks", async () => {
  const calls: { url: string; authorization: string | null; body: string }[] = [];
  const responses = [
    new Response("{}", { status: 201 }),
    new Response(JSON.stringify({ status: "approved" }), { status: 200 }),
    new Response(JSON.stringify({ status: "pending" }), { status: 200 }),
  ];
  const provider = createTwilioVerifyProvider(
    { accountSid: "ACtest", authToken: "test-secret", serviceSid: "VAtest" },
    async (input, init) => {
      calls.push({
        url: String(input),
        authorization: new Headers(init?.headers).get("authorization"),
        body: String(init?.body),
      });
      return responses.shift()!;
    },
  );

  await provider.send(phone);
  assert.equal(await provider.verify(phone, "123456"), true);
  assert.equal(await provider.verify(phone, "654321"), false);
  assert.equal(calls[0].url, "https://verify.twilio.com/v2/Services/VAtest/Verifications");
  assert.equal(calls[0].authorization, `Basic ${Buffer.from("ACtest:test-secret").toString("base64")}`);
  assert.equal(new URLSearchParams(calls[0].body).get("To"), phone);
  assert.equal(new URLSearchParams(calls[0].body).get("Channel"), "sms");
  assert.equal(new URLSearchParams(calls[1].body).get("Code"), "123456");
});

test("Twilio Verify rejects unconfigured credentials", () => {
  assert.throws(() => getTwilioVerifyProvider({}), SmsConfigurationError);
  assert.throws(
    () => getTwilioVerifyProvider({
      TWILIO_ACCOUNT_SID: "replace-with-account-sid",
      TWILIO_AUTH_TOKEN: "a".repeat(32),
      TWILIO_VERIFY_SERVICE_SID: "VAtest",
    }),
    SmsConfigurationError,
  );
});

test("phone OTP routes normalize Bangladesh numbers and issue a restricted proof", async () => {
  let sentPhone = "";
  const provider: PhoneOtpProvider = {
    send: async (value) => { sentPhone = value; },
    verify: async (value, code) => value === phone && code === "123456",
  };
  const app = Fastify();
  await app.register(jwt, { secret: jwtSecret });
  await app.register(authRouter({
    role: "customer",
    allowCustomerRegistration: true,
    phoneOtpProvider: provider,
  }), { prefix: "/api/v1" });
  app.get("/private", {
    preHandler: requireRole("customer"),
    handler: async () => ({ ok: true }),
  });
  await app.ready();

  try {
    const sent = await app.inject({
      method: "POST",
      url: "/api/v1/auth/otp/send",
      payload: { phone: "01712345678" },
    });
    assert.equal(sent.statusCode, 202);
    assert.equal(sentPhone, phone);

    const invalidCode = await app.inject({
      method: "POST",
      url: "/api/v1/auth/otp/verify",
      payload: { phone: "01712345678", code: "000000" },
    });
    assert.equal(invalidCode.statusCode, 400);

    const verified = await app.inject({
      method: "POST",
      url: "/api/v1/auth/otp/verify",
      payload: { phone: "01712345678", code: "123456" },
    });
    assert.equal(verified.statusCode, 200);
    const proof = verified.json<{ verificationToken: string }>();
    const claims = app.jwt.verify<JwtClaims>(proof.verificationToken);
    assert.equal(claims.tokenUse, "phone-verification");
    assert.equal(claims.phone, phone);

    const protectedRequest = await app.inject({
      method: "GET",
      url: "/private",
      headers: { authorization: `Bearer ${proof.verificationToken}` },
    });
    assert.equal(protectedRequest.statusCode, 401);

    const mismatchedPhone = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: {
        name: "Test User",
        email: "test@example.com",
        password: "A-strong-password-123",
        phone: "+8801812345678",
        phoneVerificationToken: proof.verificationToken,
      },
    });
    assert.equal(mismatchedPhone.statusCode, 400);
  } finally {
    await app.close();
  }
});
