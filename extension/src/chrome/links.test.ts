import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { onPageStart, type PageStart, startedBy } from "./links";

let pretend: PretendChrome;
beforeEach(() => void (pretend = pretendChrome()));
afterEach(() => {
  vi.restoreAllMocks();
  pretend.remove();
});

test.each([
  ["start_page", [], "app"],
  ["start_page", ["server_redirect"], "app"],
  ["start_page", ["forward_back"], "other"],
  ["link", ["client_redirect", "forward_back"], "other"],
  ["link", ["client_redirect"], "redirect"],
  ["link", [], "other"],
  ["typed", ["from_address_bar"], "other"],
  ["auto_bookmark", [], "other"],
  ["reload", [], "other"],
] as const)("a page labelled %s %j counts as %s", (type, qualifiers, by) => {
  expect(startedBy(type, [...qualifiers])).toBe(by);
});

test("a redirected link from another app reports the address that was clicked", async () => {
  const starts: PageStart[] = [];
  onPageStart((start) => starts.push(start));
  const tabId = await pretend.person.fromApp("https://acme.example/go", {
    leadsTo: "https://acme.example/orders",
  });

  expect(starts).toEqual([
    { tabId, asked: "https://acme.example/go", url: "https://acme.example/orders", by: "app" },
  ]);
});

test("only main pages in use are reported, and a start that was missed has no address", () => {
  const committed = vi.spyOn(chrome.webNavigation.onCommitted, "addListener");
  const starts: PageStart[] = [];
  onPageStart((start) => starts.push(start));
  const [heard] = committed.mock.calls[0]!;
  const page = {
    tabId: 7,
    url: "https://acme.example/",
    frameId: 0,
    documentLifecycle: "active",
    transitionType: "start_page",
    transitionQualifiers: [],
  };
  const commit = (change: object) => heard({ ...page, ...change } as never);
  commit({ frameId: 3 });
  commit({ documentLifecycle: "prerender" });
  commit({});

  expect(starts).toEqual([{ tabId: 7, asked: null, url: "https://acme.example/", by: "app" }]);
});
