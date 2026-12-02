export interface TwilioVerifyCredentials {
  accountSid: string;
  authToken: string;
  serviceSid: string;
}

export interface PhoneOtpProvider {
  send(phone: string): Promise<void>;
  verify(phone: string, code: string): Promise<boolean>;
}

export class SmsConfigurationError extends Error {
  constructor() {
    super("Twilio Verify is not configured.");
    this.name = "SmsConfigurationError";
  }
}

export class SmsProviderError extends Error {
  constructor(readonly status: number) {
    super("Twilio Verify request failed.");
    this.name = "SmsProviderError";
  }
}

export function getTwilioVerifyProvider(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): PhoneOtpProvider {
  const accountSid = env.TWILIO_ACCOUNT_SID;
  const authToken = env.TWILIO_AUTH_TOKEN;
  const serviceSid = env.TWILIO_VERIFY_SERVICE_SID;
  if (
    !accountSid ||
    !authToken ||
    !serviceSid ||
    accountSid.toLowerCase().includes("replace-with") ||
    authToken.toLowerCase().includes("replace-with") ||
    serviceSid.toLowerCase().includes("replace-with")
  ) {
    throw new SmsConfigurationError();
  }
  return createTwilioVerifyProvider({ accountSid, authToken, serviceSid }, fetchImpl);
}

export function createTwilioVerifyProvider(
  credentials: TwilioVerifyCredentials,
  fetchImpl: typeof fetch = fetch,
): PhoneOtpProvider {
  const endpoint = `https://verify.twilio.com/v2/Services/${encodeURIComponent(credentials.serviceSid)}`;
  const headers = {
    authorization: `Basic ${Buffer.from(`${credentials.accountSid}:${credentials.authToken}`).toString("base64")}`,
    "content-type": "application/x-www-form-urlencoded",
  };

  async function post(path: string, fields: URLSearchParams): Promise<Response> {
    return fetchImpl(`${endpoint}/${path}`, {
      method: "POST",
      headers,
      body: fields,
      signal: AbortSignal.timeout(10_000),
    });
  }

  return {
    async send(phone) {
      const response = await post("Verifications", new URLSearchParams({ To: phone, Channel: "sms" }));
      if (!response.ok) throw new SmsProviderError(response.status);
    },
    async verify(phone, code) {
      const response = await post("VerificationCheck", new URLSearchParams({ To: phone, Code: code }));
      if (response.status === 400 || response.status === 404) return false;
      if (!response.ok) throw new SmsProviderError(response.status);
      const result = await response.json() as { status?: string };
      return result.status === "approved";
    },
  };
}
