import { expect, type Page, test } from "@playwright/test";

async function register(page: Page, name: string) {
  await page.goto("/auth/signup");
  await page.getByRole("textbox", { name: "Username" }).fill(name);
  await page.getByRole("textbox", { name: "Password" }).fill("Explore-local-only-1");
  await page.locator("button[type=submit]").click();
  await expect(page.locator(".memo-editor-root[contenteditable=true]").first()).toBeVisible();
  const guide = page.getByRole("dialog");
  if (await guide.isVisible()) await page.keyboard.press("Escape");
  await page.goto("/explore");
  await expect(page.getByRole("button", { name: "Bookmarks", exact: true })).toBeVisible();
}

test("two readers share a post, attachment comment and like but keep bookmarks private", async ({ page, browser, request }, info) => {
  await register(page, "river");
  const privatePost = "Only the author should read this";
  await page.getByRole("button", { name: "New memo", exact: true }).last().click();
  await page.locator(".memo-editor-root[contenteditable=true]").first().click();
  await page.keyboard.type(privatePost);
  await expect(page.getByRole("button", { name: "Only me", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page.locator("article").filter({ hasText: privatePost }).getByRole("button", { name: "Like", exact: true })).toBeVisible();
  const post = "A walk by the river";
  const card = (target: Page) => target.locator("article").filter({ hasText: post }).first();
  await page.getByRole("button", { name: "New memo", exact: true }).last().click();
  await page.locator(".memo-editor-root[contenteditable=true]").first().click();
  await page.keyboard.type(post);
  const publicAudience = page.getByRole("menuitemradio", { name: "Everyone" });
  await expect(async () => {
    if (!(await publicAudience.isVisible())) {
      await page.getByRole("button", { name: "Only me", exact: true }).press("Enter");
    }
    await expect(publicAudience).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 12000 });
  await publicAudience.click();
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(card(page).getByRole("button", { name: "Like", exact: true })).toBeVisible();

  const reader = await browser.newPage({ locale: "en-US" });
  await register(reader, "meadow");
  const item = card(reader);
  await expect(item).toBeVisible();
  await expect(reader.getByText(privatePost)).toHaveCount(0);
  await item.getByRole("button", { name: "Like", exact: true }).click();
  await expect(item.getByRole("button", { name: /Unlike/ })).toBeEnabled();
  await item.getByRole("button", { name: /1\s*Like/ }).click();
  await expect(reader.getByRole("listitem").filter({ hasText: "meadow" })).toBeVisible();
  await reader.keyboard.press("Escape");
  await item.getByRole("button", { name: "Bookmark", exact: true }).click();
  await expect(item.getByRole("button", { name: "Remove bookmark" })).toBeEnabled();
  await item.getByRole("button", { name: "Comments", exact: true }).click();
  await item.locator(".memo-editor-root[contenteditable=true]").click();
  await reader.keyboard.type("The light was beautiful");
  const picture = await reader.evaluate(() => {
    const sample = document.createElement("canvas");
    sample.width = 240;
    sample.height = 112;
    const ctx = sample.getContext("2d")!;
    ctx.fillStyle = "#427967";
    ctx.fillRect(0, 0, 240, 112);
    ctx.fillStyle = "#f1ead0";
    ctx.font = "20px sans-serif";
    ctx.fillText("River notes", 24, 60);
    return sample.toDataURL().split(",")[1];
  });
  await item
    .locator("input[type=file]")
    .first()
    .setInputFiles([
      { name: "river.png", mimeType: "image/png", buffer: Buffer.from(picture, "base64") },
      {
        name: "river-notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("synthetic test attachment"),
      },
    ]);
  await item.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(item.locator("article").getByText("river-notes.txt", { exact: false }).first()).toBeVisible();
  await expect
    .poll(() => item.locator("article img").evaluateAll((images) => images.some((img) => (img as HTMLImageElement).naturalWidth === 240)))
    .toBe(true);
  await reader.getByRole("button", { name: "Bookmarks", exact: true }).click();
  await expect(reader).toHaveURL(/bookmarks=1/);
  await reader.reload();
  await expect(item.getByRole("button", { name: "Delete", exact: true })).toBeVisible();
  await item.getByRole("button", { name: post, exact: true }).click();
  const snapshot = reader.getByRole("dialog");
  await expect(snapshot.getByRole("heading", { name: "Saved version" })).toBeVisible();
  await expect(snapshot.getByText(post, { exact: true })).toBeVisible();
  await expect(snapshot.getByRole("button", { name: /like|comment|bookmark/i })).toHaveCount(0);
  await reader.keyboard.press("Escape");
  await reader.screenshot({ path: info.outputPath("desktop.png") });
  await page.reload();
  await expect(card(page).getByText("The light was beautiful")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Bookmark", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Bookmarks", exact: true }).click();
  await expect(page.getByText(/No bookmarks yet/)).toBeVisible();

  await page.goto("/");
  const homeItem = card(page);
  await expect(homeItem.getByRole("button", { name: /1\s*Like/ })).toBeVisible();
  const originalComment = homeItem.locator("article").filter({ hasText: "The light was beautiful" });
  const replyRow = originalComment.locator("..");
  await replyRow.getByRole("button", { name: "Comment", exact: true }).click();
  await replyRow.locator(".memo-editor-root[contenteditable=true]").fill("Let's walk there again");
  await replyRow.getByRole("button", { name: "Comment", exact: true }).last().click();
  await expect(homeItem.getByText("Let's walk there again")).toBeVisible();
  await expect(homeItem.getByText("@meadow")).toBeVisible();
  await homeItem.getByText(post, { exact: true }).click();
  await expect(page).toHaveURL(/\/memos\//);
  await expect(page.getByText("Let's walk there again")).toBeVisible();
  const sourceMemoName = new URL(page.url()).pathname.slice(1);

  await reader.goto("/?bookmarks=1");
  await expect(reader.getByRole("button", { name: "Bookmarks", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(item.getByText(post, { exact: true })).toBeVisible();
  await reader.goto("/explore");

  await reader.setViewportSize({ width: 390, height: 844 });
  await expect(item.getByRole("button", { name: /Unlike/ })).toBeVisible();
  await reader.screenshot({ path: info.outputPath("mobile.png") });
  expect(await reader.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await item.getByRole("button", { name: /Unlike/ }).click();
  await expect(item.getByRole("button", { name: "Like", exact: true })).toBeEnabled();
  await reader.getByRole("button", { name: "Bookmarks", exact: true }).click();
  const signIn = await request.post("/memos.api.AuthService/SignIn", {
    headers: { "Connect-Protocol-Version": "1" },
    data: { passwordCredentials: { username: "river", password: "Explore-local-only-1" } },
  });
  expect(signIn.ok()).toBe(true);
  const { accessToken } = (await signIn.json()) as { accessToken: string };
  const editPost = async (content: string, visibility: "PUBLIC" | "PRIVATE") => {
    const response = await request.post("/memos.api.MemoService/UpdateMemo", {
      headers: { "Connect-Protocol-Version": "1", Authorization: `Bearer ${accessToken}` },
      data: { memo: { name: sourceMemoName, content, visibility }, updateMask: "content,visibility" },
    });
    expect(response.ok()).toBe(true);
  };
  await editPost("Public revision", "PUBLIC");
  await item.getByRole("button", { name: post, exact: true }).click();
  await expect(snapshot.getByRole("heading", { name: "Latest version" })).toBeVisible();
  await expect(snapshot.getByText("Public revision", { exact: true })).toBeVisible();
  await expect(snapshot.getByText(post, { exact: true })).toBeVisible();
  await reader.keyboard.press("Escape");

  await editPost("Private revision", "PRIVATE");
  await item.getByRole("button", { name: post, exact: true }).click();
  await expect(snapshot.getByText(post, { exact: true })).toBeVisible();
  await expect(snapshot.getByText("Public revision", { exact: true })).toHaveCount(0);
  await expect(snapshot.getByRole("heading", { name: "Latest version" })).toHaveCount(0);
  await snapshot.getByRole("button", { name: "Close", exact: true }).click();
  await item.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(reader.getByText(/No bookmarks yet/)).toBeVisible();
  await reader.close();
});
