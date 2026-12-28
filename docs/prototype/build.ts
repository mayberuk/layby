import { chromium } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const read = (path: string) => readFileSync(at(path), "utf8");
const pkg = (path: string) => fileURLToPath(import.meta.resolve(path));

const hold =
  "document.head.insertAdjacentHTML('beforeend','<style>.tick{animation:none!important}</style>');";
const mocks: { name: string; state?: string; picture?: string; height?: number }[] = [
  { name: "index", picture: "tabs" },
  { name: "dark", state: "dark(true);paint();" },
  { name: "search", state: "S.q='backoff';paint();" },
  { name: "closed", state: "A.view('closed');paint();" },
  { name: "closed-cleared", state: "A.view('closed');A.clear();paint();" },
  { name: "move", state: "A.view('move');paint();" },
  { name: "snooze", state: "A.view('snooze');S.w='fri 2pm';paint();" },
  { name: "back", state: "S.w='tomorrow';A.snooze();A.morning();paint();" },
  { name: "pinned", state: "A.pin();paint();" },
  { name: "dormant", state: "A.nap();paint();" },
  { name: "link-wrong-profile", state: `${hold}A.screen('links');A.link('c');paint();` },
  { name: "link-moved", state: `${hold}A.screen('links');A.link('c');A.to();paint();` },
  { name: "link-no-access", state: "A.screen('links');A.link('d');paint();" },
  { name: "link-already-open", state: `${hold}A.screen('links');A.link('a');paint();` },
  { name: "rules", state: "A.screen('rules');paint();", height: 1230 },
  {
    name: "rule-editor",
    state:
      "A.screen('rules');S.edit='r0';A.cond('r0');S.rules[0].any=true;S.rules[0].c[1].f='title';S.rules[0].c[1].v='retry';paint();",
    height: 1510,
  },
  { name: "rule-new", state: "A.screen('rules');A.new();paint();", height: 1560 },
  { name: "rule-link", state: "A.screen('rules');S.edit='r5';paint();", height: 1430 },
  { name: "rule-pin", state: "A.screen('rules');S.edit='r7';paint();", height: 1430 },
  { name: "links-off", state: "A.demo('off');paint();", height: 1230 },
  { name: "links-helper", state: "A.demo('helper');paint();", height: 1360 },
  { name: "links-access", state: "A.demo('ask');paint();", height: 1400 },
  { name: "links-helper-lost", state: "A.demo('lost');paint();", height: 1300 },
  { name: "first-run", state: "A.first();paint();", height: 960 },
];

const app = read("app.js");
const icons: Record<string, string> = {};
for (const name of new Set([...app.matchAll(/'([a-z]+(?:-[a-z]+)*)'/g)].map((m) => m[1]!).sort())) {
  const file = pkg("lucide-static/package.json").replace("package.json", `icons/${name}.svg`);
  if (!existsSync(file)) continue;
  const body = /<svg[^>]*>(.*)<\/svg>/s.exec(readFileSync(file, "utf8"))![1]!;
  icons[name] = body.replace(/\s+/g, " ").trim();
}

const font = readFileSync(
  pkg("@fontsource-variable/hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2"),
).toString("base64");
const css = read("style.css").replace("%%HANKEN%%", () => `data:font/woff2;base64,${font}`);
const js = app.replace("%%ICONS%%", () => JSON.stringify(icons));
const page = read("page.html")
  .replace("%%CSS%%", () => css)
  .replace("%%JS%%", () => js);
const withScript = (code: string) =>
  page.replace("</script></body>", () => `${code}</script></body>`);

const browser = await chromium.launch();

const checks = await browser.newPage({ viewport: { width: 1100, height: 800 } });
const report = checks.waitForEvent("console", (message) => /^(\d+ ok|ERR)/.test(message.text()));
const failures: string[] = [];
checks.on("console", (message) => {
  if (/^(FAIL|ERR)/.test(message.text())) failures.push(message.text());
});
await checks.setContent(withScript(read("test.js")));
console.log("prototype checks:", (await report).text());
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

for (const { name, state = "", picture = name, height = 800 } of mocks) {
  const file = at(`../mocks/${name}.html`);
  writeFileSync(file, withScript(state));
  const tab = await browser.newPage({ viewport: { width: 1100, height }, deviceScaleFactor: 1.5 });
  await tab.goto(`file://${file}`);
  await tab.evaluate(() => document.fonts.ready);
  await tab.screenshot({ path: at(`../mocks/${picture}.png`) });
  await tab.close();
}
await browser.close();
console.log(`${mocks.length} mocks written to docs/mocks`);
