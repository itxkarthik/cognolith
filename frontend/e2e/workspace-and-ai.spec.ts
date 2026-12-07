import { expect, test } from "@playwright/test";

import { registerAndVerify } from "./helpers";

test("uploads a document and finds its content through workspace search", async ({ page, request }) => {
  test.setTimeout(300_000);
  await registerAndVerify(page, request, `search-${Date.now()}@example.com`);
  const marker = `heliotrope-${Date.now()}`;

  await page.goto("/dashboard/documents/upload");
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: "release-foundation.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(`Cognolith release validation marker: ${marker}.`),
  });
  await page.getByLabel("Title (optional)").fill("Release Foundation Document");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/documents\/\d+/, { timeout: 240_000 });
  await expect(page.getByRole("heading", { name: /Release Foundation Document/ })).toBeVisible();
  // Text is extracted in the background after upload; the word count appears once it is searchable
  await expect(page.getByText(/^\d+ words?$/).first()).toBeVisible({ timeout: 240_000 });

  await page.goto("/dashboard/search");
  await page.getByPlaceholder("Search notes, documents and chats").fill(marker);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText("Release Foundation Document", { exact: true })).toBeVisible({ timeout: 60_000 });
});

test("receives a real response from Ollama", async ({ page, request }, testInfo) => {
  test.setTimeout(240_000);
  test.skip(testInfo.project.name.includes("mobile"), "Run the model-backed assertion once per workflow.");
  await registerAndVerify(page, request, `ai-${Date.now()}@example.com`);
  await page.goto("/dashboard/chat");
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(page).toHaveURL(/\/dashboard\/chat\/\d+/);
  const prompt = "Reply with a short greeting and mention Cognolith.";
  await page.getByRole("textbox", { name: "Message" }).fill(prompt);
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled({ timeout: 30_000 });
  await page.getByRole("button", { name: "Send" }).click();
  // The reply's byline reads "Cognolith · <seconds>" once the answer has finished streaming
  await expect(page.getByText(/^Cognolith · \d/)).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText(prompt, { exact: true })).toBeVisible();
});
