import { expect, type Page, test } from "@playwright/test";

const screens = "http://127.0.0.1:5179";

async function open(page: Page, path: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${screens}/${path}`);
  await expect(page.locator("html[data-scene]")).toBeAttached();
  return errors;
}

// The surface colours in docs/DESIGN.md.
const themes = [
  { suffix: "", surface: "rgb(253, 253, 253)", scheme: "dark" },
  { suffix: "/dark", surface: "rgb(26, 28, 31)", scheme: "light" },
] as const;

for (const scene of [
  "tabs",
  "search",
  "long",
  "empty",
  "many",
  "failed",
  "closed",
  "closed-cleared",
  "pinned",
  "reopened",
]) {
  for (const { suffix, surface, scheme } of themes) {
    test(`${scene}${suffix} opens cleanly with targets big enough`, async ({ page }) => {
      // The page's own theme has to win over the system's, so ask for the other one.
      await page.emulateMedia({ colorScheme: scheme });
      const errors = await open(page, `${scene}${suffix}`);

      await expect(page.locator("[data-popup]")).toHaveCSS("background-color", surface);
      const sizes = await page
        .locator("button, input, a[href], select")
        .evaluateAll((found) => found.map((each) => each.getBoundingClientRect().toJSON()));
      expect(sizes.length).toBeGreaterThan(0);
      expect(sizes.filter(({ width, height }) => width < 24 || height < 24)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

test("the other open tabs are listed last used first", async ({ page }) => {
  await open(page, "tabs");

  await expect(page.getByRole("region", { name: "Current tab" })).toHaveText(
    "!471 Retry backoffReviewsPin",
  );
  await expect(page.getByRole("heading", { name: "Recently used" })).toBeVisible();
  await expect(page.locator("[data-row]")).toHaveText([
    "Go time packageJust now",
    "jitter vs backoff1 h ago",
    "localhost:41003 h ago",
    "Calendar, this weekPinned",
    "!482 Fix flaky test9 h ago",
    "Backoff in Go, explained16 h ago",
    "Q1 keyboard, on sale1 day ago",
    "Retry design doc1 day ago",
    "!479 Rate limits2 days ago",
  ]);
});

test("search results show title, address and state, open ones first", async ({ page }) => {
  await open(page, "search");

  await expect(page.locator("li")).toHaveText([
    "!471 Retry backoffgitlab.acme.example/pay/471Open",
    "jitter vs backoffsearch.example/?q=jitterOpen",
    "Backoff in Go, explainedgoblog.example/backoffClosed",
  ]);
  await expect(page.locator("mark")).toHaveText(["backoff", "backoff", "Backoff", "backoff"]);
});

test("with no other tabs there is only the current one, and no heading", async ({ page }) => {
  await open(page, "empty");

  await expect(page.getByRole("region", { name: "Current tab" })).toBeVisible();
  await expect(page.getByRole("heading")).toHaveCount(0);
  await expect(page.locator("li")).toHaveCount(0);
});

test("when the tabs can't be read, Try again reads them", async ({ page }) => {
  await open(page, "failed");
  await expect(page.getByRole("alert")).toHaveText("Layby couldn’t read your tabs.");

  await page.getByRole("button", { name: "Try again" }).click();

  await expect(page.locator("[data-row]")).toHaveCount(9);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the closed list is newest first and says why each closed", async ({ page }) => {
  await open(page, "closed");

  await expect(page.getByRole("heading", { name: "Closed tabs" })).toBeVisible();
  await expect(page.locator("[data-row]")).toHaveText([
    "Connection pool limits, explainedUnused for 2 weeksReopen",
    "!465 Idempotency keysUnused for 3 daysReopen",
    "Invoice 2041 for Bright CoUnused for 1 dayReopen",
    "Checkout error rateSame address as another tabReopen",
  ]);
  await expect(page.getByRole("button", { name: "Clear all" })).toBeVisible();
});

test("after Clear all there is one line of text and the message with Undo", async ({ page }) => {
  await open(page, "closed-cleared");

  await expect(page.getByText("Tabs you close are kept here.")).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("4 closed tabs cleared.Undo");
  await expect(page.getByRole("button", { name: "Clear all" })).toHaveCount(0);
  await expect(page.locator("li")).toHaveCount(0);
});

test("a pinned current tab has its button pressed and offers Undo", async ({ page }) => {
  await open(page, "pinned");

  await expect(page.getByRole("button", { name: "Pinned", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("status")).toHaveText("Pinned.Undo");
});

test("reopening goes back to the tabs with a message", async ({ page }) => {
  await open(page, "reopened");

  await expect(page.getByRole("status")).toHaveText(
    "Connection pool limits, explained is open again.Undo",
  );
  await expect(page.getByRole("region", { name: "Current tab" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Closed tabs 3" })).toBeVisible();
});
