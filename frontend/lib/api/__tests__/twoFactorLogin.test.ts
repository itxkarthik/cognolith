import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Answers like the backend: the password step asks for a code, then /login/2fa signs in
let calls: { url: string; body: unknown }[] = [];
let passwordStepStatus = 403;

const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
  const url = config.url ?? "";
  calls.push({ url, body: typeof config.data === "string" ? config.data : null });
  const respond = (status: number, data: unknown) => {
    const response = { data, status, statusText: String(status), headers: {}, config };
    if (status >= 400) throw Object.assign(new Error(`HTTP ${status}`), { isAxiosError: true, response, config });
    return response;
  };
  if (url.includes("/login/access-token")) {
    return respond(passwordStepStatus, {
      status: "error",
      error: "two_factor_required",
      message: "Enter the code from your authenticator app.",
      details: [{ code: "two_factor_challenge", message: "Send this with the code.", field: "challenge", value: "the-challenge" }],
    });
  }
  if (url.includes("/login/2fa")) return respond(200, { access_token: "token", token_type: "bearer" });
  return respond(401, {});
};
axios.defaults.adapter = adapter;
// The client refuses writes while offline; this runtime reports no connection state
vi.stubGlobal("navigator", { onLine: true });

const { completeTwoFactorLogin, login, twoFactorChallengeFrom } = await import("../auth");

describe("signing in with a second factor", () => {
  beforeEach(() => {
    calls = [];
    passwordStepStatus = 403;
  });

  it("hands the page the challenge, then sends it with the code", async () => {
    const error = await login({ email: "a@example.com", password: "secret" }).then(
      () => null,
      (caught: unknown) => caught,
    );

    expect(twoFactorChallengeFrom(error)).toBe("the-challenge");
    // Not mistaken for an expired session: nothing tried to refresh
    expect(calls.map((call) => call.url).some((url) => url.includes("refresh"))).toBe(false);

    await expect(completeTwoFactorLogin("the-challenge", "123456")).resolves.toMatchObject({ access_token: "token" });
    expect(JSON.parse(String(calls.at(-1)?.body))).toEqual({ challenge: "the-challenge", code: "123456" });
  });

  it("finds no challenge in other errors", () => {
    expect(twoFactorChallengeFrom(new Error("Incorrect Email or Password"))).toBeNull();
    expect(twoFactorChallengeFrom(null)).toBeNull();
  });
});
