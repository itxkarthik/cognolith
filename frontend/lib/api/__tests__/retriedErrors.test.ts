import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { describe, expect, it } from "vitest";

// Both axios instances in the client copy the default adapter when created
let calls = 0;
const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
  calls += 1;
  const response = {
    data: { status: "error", error: "GOOGLE_DRIVE_NOT_CONFIGURED", message: "Google Drive backups are not configured." },
    status: 503,
    statusText: "503",
    headers: {},
    config,
  };
  throw Object.assign(new Error("Request failed with status code 503"), { isAxiosError: true, response, config });
};
axios.defaults.adapter = adapter;

const { apiClient, APIRequestError } = await import("../client");

describe("a request that still fails after its retries", () => {
  it("keeps the server's error code and message", async () => {
    const failure = await apiClient.get("/users/me/google-drive/status").catch((error: unknown) => error);

    expect(calls).toBeGreaterThan(1);
    expect(failure).toBeInstanceOf(APIRequestError);
    expect((failure as InstanceType<typeof APIRequestError>).errorCode).toBe("GOOGLE_DRIVE_NOT_CONFIGURED");
    expect((failure as Error).message).not.toContain("status code 503");
  });
});
