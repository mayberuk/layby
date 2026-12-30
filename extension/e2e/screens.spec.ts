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
  "snooze",
  "back",
  "first-week",
  "question-wrong",
  "question-moved",
  "question-saved",
  "question-open",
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

const settingsScenes = [
  "rules",
  "settings-closing",
  "settings-closing-off",
  "settings-closing-explain",
  "settings-snooze",
  "settings-data",
  "profiles-working",
  "profiles-missing",
  "profiles-old",
  "profiles-silent",
  "links-helper",
  "links-on",
  "links-helper-lost",
  "rule-editor",
  "rule-new",
  "rule-pin",
  "rules-empty",
  "rules-long",
];

for (const scene of settingsScenes) {
  for (const { suffix, surface, scheme } of themes) {
    test(`${scene}${suffix} opens cleanly with targets big enough`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const errors = await open(page, `${scene}${suffix}`);

      await expect(page.locator("[data-settings]")).toHaveCSS("background-color", surface);
      // Neither a dropdown's hidden input nor the file chooser's is pressed.
      const sizes = await page
        .locator('button, input:not([aria-hidden="true"]):not([hidden]), a[href], select')
        .evaluateAll((found) => found.map((each) => each.getBoundingClientRect().toJSON()));
      expect(sizes.length).toBeGreaterThan(0);
      expect(sizes.filter(({ width, height }) => width < 24 || height < 24)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

const savedRows = (page: Page) => page.locator("[data-rule]");
const anyOther = (page: Page) => page.getByRole("listitem").filter({ hasText: "Any other tab" });

test("the Rules pane lists the made-up rules, what they match, and the order", async ({ page }) => {
  await open(page, "rules");

  await expect(savedRows(page)).toHaveText([
    /gitlab\.acme\.example\/pay\/\*.*Reviews.*closes after 3 days.*3 open$/,
    /localhost.*Claude.*closes after 12 hours.*1 open$/,
    /docs\.example\.com or pgnotes\.example.*Reading.*closes after 2 weeks.*1 open$/,
    /on sale.*Errands.*closes after 3 days.*1 open$/,
    /search\.example.*closes after 2 hours.*1 open$/,
    /calendar\.example.*pinned.*1 open$/,
  ]);
  await expect(anyOther(page)).toContainText("dormant after 12 hours");
  await expect(anyOther(page)).toContainText("closes after 3 days");
  await expect(page.locator("button[draggable=true]")).toHaveText([
    "Reviews",
    "Claude",
    "Reading",
    "Errands",
    "Other tabs",
    "Dormant",
  ]);
  await expect(page.getByRole("button", { name: /^Rules/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

const INSTALL =
  "curl -fsSL https://github.com/mayberuk/layby/releases/latest/download/install.sh | sh";

for (const [scene, status, command] of [
  ["profiles-missing", "Not installed", INSTALL],
  ["profiles-old", "Needs an update", INSTALL],
  ["profiles-silent", "Not answering", "~/.layby/layby-helper check"],
] as const) {
  test(`the ${scene} scene says what is wrong with the helper`, async ({ page }) => {
    await open(page, scene);

    await expect(page.getByText(status, { exact: true })).toBeVisible();
    await expect(page.locator("[data-helper] code")).toHaveText(command);
  });
}

test("Try again with no helper shows that it looked again, each time", async ({ page }) => {
  await open(page, "profiles-missing");
  const fix = page.locator("[data-helper]");
  for (let press = 0; press < 2; press++) {
    await fix.getByRole("button", { name: "Try again" }).click();
    await expect(fix.getByRole("button", { name: "Looking…" })).toBeFocused();
    await expect(fix.getByRole("button", { name: "Try again" })).toBeFocused();
  }
});

test("the editor scene has the mock's two conditions and their matches", async ({ page }) => {
  await open(page, "rule-editor");

  await expect(page.getByRole("button", { name: "anything" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Value for “title contains”" })).toHaveValue(
    "retry",
  );
  await expect(page.getByRole("combobox", { name: "And or or" })).toHaveText("or");
  await expect(page.locator("li", { hasText: /(Open|Closed)$/ })).toHaveText([
    "!471 Retry backoffOpen",
    "!482 Fix flaky testOpen",
    "!479 Rate limitsOpen",
    "Retry design docOpen",
    "!465 Idempotency keysClosed",
  ]);
});

test("the new-rule scene offers the open tabs, and the pin scene the pinning rule", async ({
  page,
}) => {
  await open(page, "rule-new");
  await expect(page.getByRole("heading", { name: "Start from a tab" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Go time package/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Has a rule$/ })).toHaveCount(8);

  await open(page, "rule-pin");
  await expect(page.getByText("Pinned tabs come first")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Value for “site is”" })).toHaveValue(
    "calendar.example",
  );
});

test("with no rules the list has only Any other tab and the button", async ({ page }) => {
  await open(page, "rules-empty");

  await expect(anyOther(page)).toBeVisible();
  await expect(savedRows(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New tab rule" })).toBeVisible();
});

test("a very long pattern and group name stay inside a narrow page", async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 800 });
  await open(page, "rules-long");

  const widest = await page.evaluate(() =>
    Math.max(
      ...[...document.querySelectorAll("main *")].map((each) => each.getBoundingClientRect().right),
    ),
  );
  expect(widest).toBeLessThanOrEqual(600);
});

test("the other open tabs are listed by when they close", async ({ page }) => {
  await open(page, "tabs");

  await expect(page.getByRole("region", { name: "Current tab" })).toHaveText(
    "!471 Retry backoffReviews, closes after 3 days unusedEdit ruleSnoozeKeepPinMove",
  );
  await expect(page.getByRole("heading")).toHaveText(["Closes today", "Closes tomorrow", "Later"]);
  await expect(page.locator("[data-row]")).toHaveText([
    "jitter vs backoff42 min",
    "localhost:41009 h",
    "!479 Rate limits14 h",
    "Q1 keyboard, on sale2 days",
    "Backoff in Go, explainedDormant2 days",
    "!482 Fix flaky test3 days",
    "Go time package3 days",
    "Retry design doc12 days",
    "Calendar, this weekPinned",
  ]);
  // Times under 10 hours are ink and heavier.
  await expect(page.getByText("42 min")).toHaveCSS("font-weight", "600");
  await expect(page.getByText("14 h")).toHaveCSS("font-weight", "400");
});

test("a returned tab is first, and search says which tabs are dormant", async ({ page }) => {
  await open(page, "back");

  await expect(page.getByRole("heading").first()).toHaveText("Just back");
  await expect(page.locator("[data-row]").first()).toHaveText(
    "!471 Retry backoffSnoozed until now",
  );

  await page.getByRole("textbox").fill("explained");
  await expect(page.locator("[data-row]").first()).toHaveText(/Dormant$/);
});

test("the snooze scene spells out tomorrow morning", async ({ page }) => {
  await open(page, "snooze");

  await expect(page.getByRole("button", { name: "Snooze until tomorrow, 9:00 am" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Find any tab, open or closed" })).toHaveCount(0);
});

test("the last open tab is not snoozed", async ({ page }) => {
  await open(page, "empty");

  await page.getByRole("button", { name: "Snooze", exact: true }).click();
  await page.getByRole("button", { name: "Snooze until tomorrow, 9:00 am" }).click();

  await expect(page.getByRole("status")).toHaveText("That’s your last open tab, so it stays.");
  await expect(page.getByRole("region", { name: "Current tab" })).toContainText("Retry backoff");
});

test("the first week's list says when closing starts and why each is on it", async ({ page }) => {
  await open(page, "first-week");

  await expect(page.getByRole("heading", { name: "Would have closed" })).toBeVisible();
  // Two days into the week that began on Sunday 27 December.
  await expect(page.getByText("Closing starts on Sunday, 2:10 pm.")).toBeVisible();
  await expect(page.locator("[data-row]")).toHaveText([
    "Invoice 2041 for Bright CoUnused for 3 days",
    "Connection pool limits, explainedUnused for 3 days",
  ]);
});

test("search results show title, address and state, open ones first", async ({ page }) => {
  await open(page, "search");

  await expect(page.locator("li")).toHaveText([
    "!471 Retry backoffgitlab.acme.example/pay/471Open",
    "jitter vs backoffsearch.example/?q=jitterOpen",
    "Backoff with jittergoblog.example/jitterSnoozed",
    "Backoff in Go, explainedgoblog.example/backoffClosed",
  ]);
  await expect(page.locator("mark")).toHaveText([
    "backoff",
    "backoff",
    "Backoff",
    "Backoff",
    "backoff",
  ]);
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

  await expect(page.getByText("Tabs you or the timer close are kept here.")).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("4 closed tabs cleared.Undo");
  await expect(page.getByRole("button", { name: "Clear all" })).toHaveCount(0);
  await expect(page.locator("li")).toHaveCount(0);
});

test("a pinned current tab has its button pressed and offers to pin the site", async ({ page }) => {
  await open(page, "pinned");

  await expect(page.getByRole("button", { name: "Pinned", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("status")).toHaveText("Pinned.Always pin this siteUndo");
});

test("reopening goes back to the tabs with a message", async ({ page }) => {
  await open(page, "reopened");

  await expect(page.getByRole("status")).toHaveText(
    "Connection pool limits, explained is open again.Undo",
  );
  await expect(page.getByRole("region", { name: "Current tab" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Closed tabs 3" })).toBeVisible();
});

const cardScenes = ["card-wrong", "card-no-access", "card-moved", "card-saved", "card-open"];

for (const scene of cardScenes) {
  for (const { suffix, surface, scheme } of themes) {
    test(`${scene}${suffix} opens cleanly with targets big enough`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const errors = await open(page, `${scene}${suffix}`);

      await expect(page.locator("section")).toHaveCSS("background-color", surface);
      await expect(page.locator("section")).toHaveCSS("width", "320px");
      const sizes = await page
        .locator("button, select")
        .evaluateAll((found) => found.map((each) => each.getBoundingClientRect().toJSON()));
      expect(sizes.length).toBeGreaterThan(0);
      expect(sizes.filter(({ width, height }) => width < 24 || height < 24)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

const card = (page: Page) => page.locator("section");
const sent = (page: Page) => page.locator("body").getAttribute("data-sent");
const answered = (answer: unknown) => JSON.stringify({ do: "card", key: "offsite", answer });

async function openCard(page: Page, scene: string): Promise<void> {
  await page.clock.install();
  await open(page, scene);
  await expect(card(page)).toBeVisible();
}

test("typing carries on in the page while the card shows", async ({ page }) => {
  await openCard(page, "card-wrong");

  await expect(page.getByRole("status")).toContainText("Wrong profile?");
  await expect(page.getByRole("textbox", { name: "Notes" })).toBeFocused();
  await page.keyboard.type("bring snacks");

  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("bring snacks");
  await expect(card(page)).toBeVisible();
});

test("an untouched card goes after 8 seconds and says so", async ({ page }) => {
  await openCard(page, "card-moved");

  await page.clock.fastForward(8_000);

  await expect(card(page)).toHaveCount(0);
  await expect.poll(() => sent(page)).toBe(answered("gone"));
});

test("the card waits under the pointer", async ({ page }) => {
  await openCard(page, "card-moved");

  await card(page).hover();
  await page.clock.fastForward(60_000);
  await expect(card(page)).toBeVisible();

  await page.mouse.move(5, 500);
  await page.clock.fastForward(8_000);
  await expect(card(page)).toHaveCount(0);
});

test("the card waits while it has the focus", async ({ page }) => {
  await openCard(page, "card-moved");

  await page.getByRole("button", { name: "Just this once" }).focus();
  await page.clock.fastForward(60_000);
  await expect(card(page)).toBeVisible();

  await page.getByRole("textbox", { name: "Notes" }).focus();
  await page.clock.fastForward(8_000);
  await expect(card(page)).toHaveCount(0);
});

test("a page this profile can't open keeps its card", async ({ page }) => {
  await openCard(page, "card-no-access");

  await page.clock.fastForward(60_000);

  await expect(card(page)).toContainText("Acme can’t open this page. Move it to:");
  expect(await sent(page)).toBeNull();
});

test("Escape dismisses the card only when the card has the focus", async ({ page }) => {
  await openCard(page, "card-no-access");

  await page.keyboard.press("Escape");
  await expect(card(page)).toBeVisible();
  expect(await sent(page)).toBeNull();

  await page.getByRole("combobox", { name: "Profile" }).focus();
  await page.keyboard.press("Escape");
  await expect(card(page)).toHaveCount(0);
  await expect.poll(() => sent(page)).toBe(answered("gone"));
});

for (const [scene, button, answer] of [
  ["card-moved", "Always", "always"],
  ["card-moved", "Just this once", "once"],
  ["card-saved", "Edit rule", "edit-rule"],
  ["card-open", "Open another copy", "another-copy"],
] as const) {
  test(`${button} sends its answer and takes the card away`, async ({ page }) => {
    await openCard(page, scene);

    // The card ignores the pointer at first. questions.spec.ts clicks it with the mouse.
    await page.getByRole("button", { name: button }).press("Enter");

    await expect(card(page)).toHaveCount(0);
    await expect.poll(() => sent(page)).toBe(answered(answer));
  });
}

test("Move sends the chosen profile", async ({ page }) => {
  await openCard(page, "card-wrong");
  const profile = page.getByRole("combobox", { name: "Profile" });
  await expect(profile).toHaveValue("Freelance");

  await profile.selectOption("Home");
  await page.getByRole("button", { name: "Move" }).press("Enter");

  await expect(card(page)).toHaveCount(0);
  await expect.poll(() => sent(page)).toBe(answered({ move: "Home" }));
});

test("a second card takes the first one's place", async ({ page }) => {
  await openCard(page, "card-replaced");

  await expect(card(page)).toHaveCount(1);
  await expect(card(page)).toContainText("This was already open");
});

test("a refused answer shows why and resumes the countdown when the card is left", async ({
  page,
}) => {
  await openCard(page, "card-refused");

  const always = page.getByRole("button", { name: "Always" });
  await always.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("The other profile can’t open this page.");
  await expect(always).toBeFocused();
  await page.clock.fastForward(60_000);
  await expect(card(page)).toBeVisible();

  await page.mouse.move(5, 500);
  await page.getByRole("textbox", { name: "Notes" }).focus();
  await page.clock.fastForward(8_000);
  await expect(card(page)).toHaveCount(0);
});

test("Escape dismisses the card while its answer is still pending", async ({ page }) => {
  await openCard(page, "card-moved");
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.assign(chrome.runtime, {
      sendMessage(message: { do: string; answer: string }) {
        if (message.do === "card" && message.answer === "always") return new Promise(() => {});
        return send(message);
      },
    });
  });

  const always = page.getByRole("button", { name: "Always" });
  await always.press("Enter");
  await expect(card(page)).toHaveAttribute("aria-busy", "true");
  await always.press("Escape");

  await expect(card(page)).toHaveCount(0);
  await expect.poll(() => sent(page)).toBe(answered("gone"));
});

for (const scene of ["question-wrong", "question-moved", "question-saved", "question-open"]) {
  test(`the ${scene} card is shown whole in the popup`, async ({ page }) => {
    await open(page, scene);

    // Only a question's card has aria-busy.
    const cut = await page
      .locator("section[aria-busy]")
      .evaluate((element) => element.scrollHeight - element.clientHeight);
    expect(cut).toBe(0);
  });
}

test("the popup asks about the current tab and keeps asking", async ({ page }) => {
  await page.clock.install();
  await open(page, "question-wrong");
  const question = page.getByRole("region", { name: "Wrong profile?" });

  await page.clock.fastForward(60_000);

  await expect(question).toContainText("Opened here. Move it to:");
  await expect(question.getByRole("combobox", { name: "Profile" })).toHaveValue("Acme");
  await expect(question.getByRole("button", { name: "Move" })).toBeVisible();
});

const LIME = "rgb(228, 242, 34)";

for (const [scene, snooze, move] of [
  ["question-wrong", "plain", 0],
  ["question-moved", "plain", 1],
  ["question-open", "lime", 1],
] as const) {
  test(`beside the ${scene} card there is one lime button and one Move`, async ({ page }) => {
    await open(page, scene);
    const current = page.getByRole("region", { name: "Current tab" });
    const button = current.getByRole("button", { name: "Snooze" });

    if (snooze === "lime") await expect(button).toHaveCSS("background-color", LIME);
    else await expect(button).not.toHaveCSS("background-color", LIME);
    await expect(current.getByRole("button", { name: "Move", exact: true })).toHaveCount(move);
  });
}

test("the Move view gives a cut title a line to itself and names no unpicked profile", async ({
  page,
}) => {
  await open(page, "move");
  const sentence = page.locator("p", { hasText: "closes here" });

  await expect(sentence).toContainText("closes here and opens in the profile you pick.");
  const [title, rest] = await sentence.locator("span").all();
  const [whole, cut, after] = await Promise.all(
    [sentence, title!, rest!].map(async (each) => (await each.boundingBox())!),
  );
  expect(after!.y).toBeGreaterThanOrEqual(cut!.y + cut!.height);
  // The cut title runs to the paragraph's right padding, so nothing is left blank after it.
  expect(whole!.x + whole!.width - (cut!.x + cut!.width)).toBeCloseTo(8, 0);
});

test("the focus outline around the Links section stays clear of its words", async ({ page }) => {
  await open(page, "links-helper");
  const section = page.locator("[data-links]");

  await expect(section).toBeFocused();
  const outer = (await section.boundingBox())!;
  const heading = (await page
    .getByRole("heading", { name: "Links from other apps" })
    .boundingBox())!;
  const scope = (await section.getByText("Only in this profile").boundingBox())!;
  // A 2px outline drawn inside the edge, and some air.
  expect(heading.x - outer.x).toBeGreaterThanOrEqual(6);
  expect(outer.x + outer.width - (scope.x + scope.width)).toBeGreaterThanOrEqual(6);
});

test("a card's line never wraps a single word onto the next", async ({ page }) => {
  await open(page, "card-open");

  const lines = await page.locator("section p").evaluate((line) => {
    // Just too narrow for one line, which is where a lone last word happens.
    line.style.width = "max-content";
    line.style.width = `${line.getBoundingClientRect().width - 2}px`;
    const text = line.firstChild as Text;
    const topOf = (word: string) => {
      const range = document.createRange();
      range.setStart(text, text.data.indexOf(word));
      range.setEnd(text, text.data.indexOf(word) + word.length);
      return range.getBoundingClientRect().top;
    };
    return { first: topOf("You"), beforeLast: topOf("left"), last: topOf("it.") };
  });

  expect(lines.last).toBeGreaterThan(lines.first);
  expect(lines.beforeLast).toBe(lines.last);
});
