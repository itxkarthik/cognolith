import { describe, expect, it } from "vitest";

import { APIRequestError } from "../client";
import { searchErrorMessage } from "../search";

describe("searchErrorMessage", () => {
  it("passes on the server's words for a problem the reader can act on", () => {
    const offline = new APIRequestError("You are offline. Try again once the connection is back.", { statusCode: 0, errorCode: "OFFLINE" });
    expect(searchErrorMessage(offline)).toBe("You are offline. Try again once the connection is back.");
  });

  it("says search isn't available for a server failure, keeping the request ID", () => {
    const failed = new APIRequestError("Request failed with status code 503", { statusCode: 503, requestId: "req-1" });
    expect(searchErrorMessage(failed)).toBe("Search isn't available right now. Try again in a moment. (Request ID: req-1)");
  });

  it("says search isn't available for an unknown error", () => {
    expect(searchErrorMessage(new Error("boom"))).toBe("Search isn't available right now. Try again in a moment.");
  });
});
