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

test("two readers share a post, attachment comment and like but keep bookmarks private", async ({ page, browser }, info) => {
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
  await page.getByRole("button", { name: "Only me", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Everyone" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(card(page).getByRole("button", { name: "Like", exact: true })).toBeVisible();

  const reader = await browser.newPage({ locale: "en-US" });
  await register(reader, "meadow");
  const item = card(reader);
  await expect(item).toBeVisible();
  await expect(reader.getByText(privatePost)).toHaveCount(0);
  await item.getByRole("button", { name: "Like", exact: true }).click();
  await expect(item.getByRole("button", { name: /Unlike/ })).toBeEnabled();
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
  await reader.getByRole("button", { name: "Bookmarks", exact: true }).click();
  await expect(reader).toHaveURL(/bookmarks=1/);
  await reader.reload();
  await expect(item.getByRole("button", { name: "Remove bookmark" })).toBeVisible();
  await expect(item.locator("article")).toHaveCount(1);
  await expect
    .poll(() => item.locator("article img").evaluateAll((images) => images.some((img) => (img as HTMLImageElement).naturalWidth === 240)))
    .toBe(true);
  await reader.screenshot({ path: info.outputPath("desktop.png") });
  await page.reload();
  await expect(card(page).getByText("The light was beautiful")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Bookmark", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Bookmarks", exact: true }).click();
  await expect(page.getByText(/No bookmarks yet/)).toBeVisible();

  await reader.setViewportSize({ width: 390, height: 844 });
  await expect(item.getByRole("button", { name: /Unlike/ })).toBeVisible();
  await reader.screenshot({ path: info.outputPath("mobile.png") });
  expect(await reader.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await item.getByRole("button", { name: /Unlike/ }).click();
  await expect(item.getByRole("button", { name: "Like", exact: true })).toBeEnabled();
  await item.getByRole("button", { name: "Remove bookmark" }).click();
  await expect(reader.getByText(/No bookmarks yet/)).toBeVisible();
  await reader.close();
});
