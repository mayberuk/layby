import type { Edit, Rule, RuleGroup } from "@layby/shared";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type MockInstance,
  test,
  vi,
} from "vite-plus/test";
import { ask } from "../../chrome/messages";
import { openStore } from "../../chrome/store";
import * as chromeTabs from "../../chrome/tabs";
import type { Feature } from "../../tabs/feature";
import type { OpenTab } from "../../tabs/saved-tab";
import { startBackground } from "../../tabs/start";
import { type PretendChrome, type PretendTab, pretendChrome } from "../../testing/pretend-chrome";
import { rulesFeature } from "./round";

const NOON = Date.UTC(2026, 11, 29, 12);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const ACME = "https://acme.example/";
const ACME_TWO = "https://acme.example/two";
const BIRCH = "https://birch.example/";
const ELM = "https://elm.example/";
const FIR = "https://fir.example/";

const work: RuleGroup = { id: "g-work", name: "Work", color: "blue" };
const trees: RuleGroup = { id: "g-trees", name: "Trees", color: "green" };

const saveRule = (id: string, value: string, then: Rule["then"], group?: RuleGroup): Edit => ({
  type: "save-rule",
  rule: { id, when: "tab", any: false, conditions: [{ look: "site", value }], then },
  group,
});
const acmeToWork = saveRule("acme", "acme.example", { group: work.id }, work);
const birchToTrees = saveRule("birch", "birch.example", { group: trees.id }, trees);
const pinElm = saveRule("elm", "elm.example", { pin: true });
const linksJoin: Edit = { type: "links-join", on: true };

let pretend: PretendChrome;
let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  pretend.remove();
  const unexpected = [...logged.mock.calls];
  vi.restoreAllMocks();
  expect(unexpected).toEqual([]);
});

function expectLogged(times: number): void {
  expect(logged).toHaveBeenCalledTimes(times);
  logged.mockClear();
}

const start = () => pretend.start(() => startBackground([rulesFeature]));

/** Long enough that Chrome would have stopped the background code for being idle. */
async function stopIdle(): Promise<void> {
  await pretend.tick(MINUTE);
  pretend.stop();
  await pretend.settle();
}

async function edit(...edits: Edit[]): Promise<string> {
  const answer = await ask({ do: "edit", edit: { type: "batch", edits } });
  await pretend.settle();
  if (!answer.ok || answer.undo === null) throw new Error("The edit changed nothing.");
  return answer.undo;
}

/** Opens these pages, in windows, and then makes these edits. */
async function begin(windows: (string | PretendTab)[][], ...edits: Edit[]): Promise<void> {
  const tabs = windows.map((each) =>
    each.map((tab) => (typeof tab === "string" ? { url: tab } : tab)),
  );
  pretend = pretendChrome({ now: NOON, windows: tabs });
  await start();
  if (edits.length > 0) await edit(...edits);
}

function idOf(url: string): number {
  const found = pretend.tabs().find((tab) => tab.url === url);
  if (!found) throw new Error(`No tab shows ${url}.`);
  return found.tabId;
}

/** Each page with where it is, in the order of the tab bar. */
const strip = () =>
  pretend.tabs().map(({ url, pinned, group }) => [url, pinned ? "pinned" : group]);
const placeOf = (url: string) => strip().find(([shown]) => shown === url)?.[1];

const groups = async () => {
  const live = await chromeTabs.liveTabs();
  const byId = new Map(live.flatMap(({ group }) => (group ? [[group.id, group] as const] : [])));
  return [...byId.values()];
};

const records = async () => (await openStore()).open();
async function recordOf(url: string): Promise<OpenTab> {
  const found = (await records()).find((tab) => tab.url === url);
  if (!found) throw new Error(`No record of ${url}.`);
  return found;
}
const marked = async () => (await records()).filter((tab) => tab.movedByHand).map((tab) => tab.url);
const moving = async () => (await records()).filter((tab) => tab.moving).map((tab) => tab.url);

/** Runs `act` while Layby compares with Chrome for the `nth` time from now, before it's answered. */
function during(nth: number, act: () => unknown): void {
  const real = chromeTabs.liveTabs;
  let calls = 0;
  vi.spyOn(chromeTabs, "liveTabs").mockImplementation(() => {
    // Not awaited, because settling would wait for this comparison.
    if (++calls === nth) void act();
    return real();
  });
}

describe("rules are applied", () => {
  test("when a tab opens, in a group with the name and colour of the rules'", async () => {
    await begin([[FIR]], acmeToWork, pinElm);
    await pretend.person.open(ACME);
    await pretend.person.open(ELM);
    expect(strip()).toEqual([
      [ELM, "pinned"],
      [FIR, null],
      [ACME, "Work"],
    ]);
    expect(await groups()).toEqual([
      { id: expect.any(Number), title: "Work", color: "blue", collapsed: false },
    ]);
    expect((await recordOf(ELM)).pinnedBy).toBe("rule");
    expect(await marked()).toEqual([]);
  });

  test("when a tab changes address, into another group, and it stays when no rule matches", async () => {
    await begin([[FIR, ACME, BIRCH]], acmeToWork, birchToTrees);
    await pretend.person.navigate(idOf(ACME), "https://birch.example/new");
    expect(placeOf("https://birch.example/new")).toBe("Trees");
    await pretend.person.navigate(idOf(BIRCH), "https://gum.example/");
    expect(placeOf("https://gum.example/")).toBe("Trees");
    expect(await marked()).toEqual([]);
  });

  test("when a tab changes title", async () => {
    const byTitle: Edit = {
      type: "save-rule",
      rule: {
        id: "invoice",
        when: "tab",
        any: false,
        conditions: [{ look: "title", value: "invoice" }],
        then: { group: work.id },
      },
      group: work,
    };
    await begin([[FIR, BIRCH]], byTitle);
    expect(placeOf(BIRCH)).toBeNull();
    await pretend.person.navigate(idOf(BIRCH), BIRCH, "Invoice 12");
    expect(placeOf(BIRCH)).toBe("Work");
    await pretend.person.navigate(idOf(BIRCH), BIRCH, "Paid");
    expect(placeOf(BIRCH)).toBe("Work");
  });

  test("in each window apart", async () => {
    await begin([[FIR, ACME], [ACME_TWO]], acmeToWork);
    const windowOf = (url: string) => pretend.tabs().find((tab) => tab.url === url)?.windowId;
    expect(windowOf(ACME)).not.toBe(windowOf(ACME_TWO));
    expect(strip()).toEqual([
      [FIR, null],
      [ACME, "Work"],
      [ACME_TWO, "Work"],
    ]);
    expect(await groups()).toHaveLength(2);
  });
});

describe("an edit", () => {
  test("moves the open tabs at once, and undoing it unpins but takes none out of a group", async () => {
    await begin([[FIR, ACME, ELM]]);
    const undo = await edit(acmeToWork, pinElm);
    expect(strip()).toEqual([
      [ELM, "pinned"],
      [FIR, null],
      [ACME, "Work"],
    ]);

    expect(await ask({ do: "undo", id: undo })).toEqual({ ok: true, undo: null });
    await pretend.settle();
    expect([placeOf(FIR), placeOf(ACME), placeOf(ELM)]).toEqual([null, "Work", null]);
    expect(await marked()).toEqual([]);
  });

  test("can be undone after the background code stopped", async () => {
    await begin([[FIR, ELM]]);
    const undo = await edit(pinElm);
    await stopIdle();
    await pretend.start(() => {
      startBackground([rulesFeature]);
      void ask({ do: "undo", id: undo });
    });
    expect(placeOf(ELM)).toBeNull();
  });

  test("that made a group leaves a link's tab in it too when it's undone", async () => {
    await begin([[FIR, ACME]], linksJoin);
    const undo = await edit(acmeToWork);
    await pretend.person.link(idOf(ACME), BIRCH);
    expect(placeOf(BIRCH)).toBe("Work");
    await ask({ do: "undo", id: undo });
    await pretend.settle();
    expect([placeOf(ACME), placeOf(BIRCH)]).toEqual(["Work", "Work"]);
    expect(await marked()).toEqual([]);
  });

  test("that made a group leaves its name free for the person once it's undone", async () => {
    await begin([[FIR, ACME]]);
    await ask({ do: "undo", id: await edit(acmeToWork) });
    await pretend.settle();
    await pretend.person.group([idOf(FIR)], "Work");
    await pretend.person.link(idOf(FIR), BIRCH);
    expect([placeOf(FIR), placeOf(BIRCH)]).toEqual(["Work", "Work"]);
  });

  test("that deletes a rule leaves its tabs in the group and unpins, and undoing pins again", async () => {
    await begin([[FIR, ACME, ACME_TWO, ELM]], acmeToWork, pinElm);
    const undo = await edit(
      { type: "delete-rule", id: "acme" },
      { type: "delete-rule", id: "elm" },
    );
    expect([FIR, ACME, ACME_TWO, ELM].map(placeOf)).toEqual([null, "Work", "Work", null]);
    expect(await marked()).toEqual([]);

    await ask({ do: "undo", id: undo });
    await pretend.settle();
    expect([placeOf(ACME), placeOf(ACME_TWO), placeOf(ELM)]).toEqual(["Work", "Work", "pinned"]);
  });

  test("from pinning to grouping unpins the tab and groups it", async () => {
    await begin([[FIR, ELM]], pinElm);
    await edit(saveRule("elm", "elm.example", { group: work.id }, work));
    expect(placeOf(ELM)).toBe("Work");
    expect(await recordOf(ELM)).toMatchObject({ pinnedBy: null, movedByHand: false });
    await edit({ type: "delete-rule", id: "elm" });
    expect(placeOf(ELM)).toBe("Work");
  });

  test("doesn't unpin what the person pinned, though a rule had pinned that site too", async () => {
    await begin([[FIR, ELM]]);
    await pretend.person.pin(idOf(ELM), true);
    await edit(pinElm);
    expect((await recordOf(ELM)).pinnedBy).toBeNull();
    await edit({ type: "delete-rule", id: "elm" });
    expect(placeOf(ELM)).toBe("pinned");
  });
});

describe("what the person did by hand", () => {
  type Case = {
    name: string;
    act: () => Promise<void>;
    url: string;
    place: string | null;
  };
  const byHand: Case[] = [
    {
      name: "a tab moved out of its group",
      act: () => pretend.person.move(idOf(ACME), 4),
      url: ACME,
      place: null,
    },
    {
      name: "a tab taken out of its group",
      act: () => pretend.person.ungroup(idOf(ACME)),
      url: ACME,
      place: null,
    },
    {
      name: "a tab put in another group",
      act: () => pretend.person.group([idOf(ACME)], "Trees"),
      url: ACME,
      place: "Trees",
    },
    {
      name: "a tab put in a group, which no rule puts in one",
      act: () => pretend.person.group([idOf(FIR)], "Work"),
      url: FIR,
      place: "Work",
    },
    {
      name: "an unpinned tab",
      act: () => pretend.person.pin(idOf(ELM), false),
      url: ELM,
      place: null,
    },
  ];
  const tabs = [[ELM, ACME, ACME_TWO, BIRCH, FIR]];
  /** Anything that would sort the tab again if it weren't marked. */
  async function sortAgain(url: string): Promise<void> {
    await pretend.person.navigate(idOf(url), url, "Another title");
    await edit(saveRule("more", "gum.example", { group: work.id }, work));
  }

  test.each(byHand)("$name stays there", async ({ act, url, place }) => {
    await begin(tabs, acmeToWork, birchToTrees, pinElm);
    expect(await marked()).toEqual([]);
    await act();
    expect(placeOf(url)).toBe(place);
    expect(await marked()).toEqual([url]);
    await sortAgain(url);
    expect(placeOf(url)).toBe(place);
  });

  test.each(byHand)(
    "$name stays there after the background code stopped",
    async ({ act, url, place }) => {
      await begin(tabs, acmeToWork, birchToTrees, pinElm);
      await stopIdle();
      // The move itself is what makes Chrome start the code again.
      await pretend.start(() => {
        startBackground([rulesFeature]);
        void act();
      });
      expect(placeOf(url)).toBe(place);
      await stopIdle();
      await start();
      await sortAgain(url);
      expect(placeOf(url)).toBe(place);
    },
  );

  test.each(byHand)("$name stays there after Chrome restarted", async ({ act, url, place }) => {
    await begin(tabs, acmeToWork, birchToTrees, pinElm);
    await act();
    pretend.quit();
    await pretend.restart({ restore: true });
    await start();
    // Chrome answers nothing while it quits.
    logged.mockClear();
    expect(placeOf(url)).toBe(place);
    await sortAgain(url);
    expect(placeOf(url)).toBe(place);
  });

  test("lasts until the tab closes, and the site is sorted again when it's opened next", async () => {
    await begin(tabs, acmeToWork);
    await pretend.person.ungroup(idOf(ACME));
    await pretend.person.close(idOf(ACME));
    await pretend.person.open(ACME);
    expect(placeOf(ACME)).toBe("Work");
  });

  test("a tab grouped before Layby came is theirs", async () => {
    await begin([[FIR, { url: ACME, group: { title: "Trip" } }]], acmeToWork);
    expect(placeOf(ACME)).toBe("Trip");
  });
});

describe("a group the person renames in the tab bar", () => {
  test.each([
    ["while the background code runs", async () => {}, async () => {}],
    ["after it stopped", stopIdle, start],
  ])("is theirs %s, and the rule makes its own again", async (_, before, after) => {
    await begin([[FIR, ACME]], acmeToWork);
    await before();
    // Chrome tells of each letter.
    await pretend.person.renameGroup("Work", "Mi");
    await after();
    await pretend.person.renameGroup("Mi", "Mine");
    expect(placeOf(ACME)).toBe("Mine");
    expect(await marked()).toEqual([ACME]);

    await pretend.person.open(ACME_TWO);
    expect([placeOf(ACME), placeOf(ACME_TWO)]).toEqual(["Mine", "Work"]);
  });

  test("is theirs too when they give it the name of another group of the rules", async () => {
    await begin([[FIR, ACME]], acmeToWork, birchToTrees);
    await pretend.person.renameGroup("Work", "Trees");
    expect(placeOf(ACME)).toBe("Trees");
    await pretend.person.navigate(idOf(ACME), ACME, "Another title");
    expect(placeOf(ACME)).toBe("Trees");
  });
});

describe("a link opened from a group", () => {
  test("stays in one of Layby's with the checkbox off, without joining it", async () => {
    await begin([[FIR, ACME]], acmeToWork);
    await pretend.person.link(idOf(ACME), BIRCH);
    expect([placeOf(ACME), placeOf(BIRCH)]).toEqual(["Work", "Work"]);
    expect(await recordOf(BIRCH)).toMatchObject({ joined: null, movedByHand: false });
    // It isn't new any more.
    await edit(linksJoin);
    expect((await recordOf(BIRCH)).joined).toBeNull();
  });

  test("stays in it with the checkbox on, and once the opener has gone", async () => {
    await begin([[FIR, ACME, ACME_TWO]], acmeToWork, linksJoin);
    await pretend.person.link(idOf(ACME), BIRCH);
    expect(placeOf(BIRCH)).toBe("Work");
    expect(await recordOf(BIRCH)).toMatchObject({ joined: work.id, movedByHand: false });

    await pretend.person.close(idOf(ACME));
    await stopIdle();
    await start();
    await pretend.person.navigate(idOf(BIRCH), BIRCH, "Another title");
    expect(placeOf(BIRCH)).toBe("Work");
  });

  test("stays in it when opening the link is what starts the background code", async () => {
    await begin([[FIR, ACME]], acmeToWork, linksJoin);
    await stopIdle();
    await pretend.start(() => {
      startBackground([rulesFeature]);
      void pretend.person.link(idOf(ACME), BIRCH);
    });
    expect(placeOf(BIRCH)).toBe("Work");
  });

  test("stays in it though the background code stopped just after recording the tab", async () => {
    await begin([[FIR, ACME]], acmeToWork, linksJoin);
    pretend.stopAt("save", "after");
    await pretend.person.link(idOf(ACME), BIRCH);
    expect(await recordOf(BIRCH)).toMatchObject({ joined: null, linked: true });
    await pretend.tick(SECOND);
    await start();
    expect(placeOf(BIRCH)).toBe("Work");
    expect((await recordOf(BIRCH)).joined).toBe(work.id);
  });

  test("goes where a rule puts it, with the checkbox on", async () => {
    await begin([[FIR, ACME]], acmeToWork, birchToTrees, pinElm, linksJoin);
    await pretend.person.link(idOf(ACME), BIRCH);
    await pretend.person.link(idOf(ACME), ELM);
    expect([placeOf(BIRCH), placeOf(ELM)]).toEqual(["Trees", "pinned"]);
    expect((await records()).map(({ joined }) => joined)).toEqual([null, null, null, null]);
  });

  test("stays where a rule moved it once its address stops matching", async () => {
    await begin([[FIR, ACME]], acmeToWork, birchToTrees, linksJoin);
    await pretend.person.link(idOf(ACME), ELM);
    expect((await recordOf(ELM)).joined).toBe(work.id);
    await pretend.person.navigate(idOf(ELM), BIRCH);
    expect(placeOf(BIRCH)).toBe("Trees");
    await pretend.person.navigate(idOf(BIRCH), "https://gum.example/");
    expect(placeOf("https://gum.example/")).toBe("Trees");
    expect(await marked()).toEqual([]);
  });

  test.each([
    ["at once", async () => {}],
    [
      "after the background code stopped",
      async () => {
        await stopIdle();
        await start();
      },
    ],
  ])("didn't join by itself when a rule grouped it, and stays (%s)", async (_, meanwhile) => {
    await begin([[FIR, ACME]], acmeToWork, linksJoin);
    await pretend.person.link(idOf(ACME), ACME_TWO);
    await meanwhile();
    await pretend.person.navigate(idOf(ACME_TWO), BIRCH);
    expect([placeOf(ACME), placeOf(BIRCH)]).toEqual(["Work", "Work"]);
    expect((await recordOf(BIRCH)).joined).toBeNull();
  });

  test.each([
    ["off", []],
    ["on", [linksJoin]],
  ])("stays in the person's own group with the checkbox %s", async (_, edits) => {
    await begin([[FIR, { url: ELM, group: { title: "Trip" } }]], acmeToWork, ...edits);
    await pretend.person.link(idOf(ELM), BIRCH);
    expect(placeOf(BIRCH)).toBe("Trip");
    await pretend.person.link(idOf(ELM), ACME);
    expect([placeOf(BIRCH), placeOf(ACME)]).toEqual(["Trip", "Trip"]);
    // A new address leaves it there too.
    await pretend.person.navigate(idOf(ACME), "https://gum.example/");
    expect(placeOf("https://gum.example/")).toBe("Trip");
  });
});

describe("a tab that comes back", () => {
  test("isn't taken for a link's when Chrome puts it in a group no rule gives it now", async () => {
    await begin([[FIR, ACME, ACME_TWO]], acmeToWork, linksJoin);
    await pretend.person.close(idOf(ACME_TWO));
    await edit({ type: "delete-rule", id: "acme" });
    await pretend.person.reopenLast();
    expect(placeOf(ACME_TWO)).toBe("Work");
    expect((await recordOf(ACME_TWO)).joined).toBeNull();
  });

  test("has no group when the one it joined through a link is gone", async () => {
    await begin([[FIR, ACME]], linksJoin);
    const undo = await edit(acmeToWork);
    await pretend.person.link(idOf(ACME), BIRCH);
    const { key, windowId } = await recordOf(BIRCH);
    await pretend.person.close(idOf(BIRCH));
    await ask({ do: "undo", id: undo });
    await pretend.settle();
    expect(await ask({ do: "reopen", key, windowId })).toMatchObject({ ok: true });
    await pretend.settle();
    expect(placeOf(BIRCH)).toBeNull();
  });
});

test("Layby's Dormant group can change its count, but another name makes it theirs", async () => {
  const dormant = { title: "Dormant 1", color: "grey" };
  await begin([[FIR, { url: ELM, group: dormant }]], acmeToWork);
  const elm = await recordOf(ELM);
  const parked = { ...elm, movedByHand: false, dormant: true, parkedIn: elm.group!.id };
  await (await openStore()).write({ put: [parked] });
  await pretend.person.link(idOf(ELM), BIRCH);
  await pretend.person.renameGroup("Dormant 1", "Dormant 2");
  expect(await marked()).toEqual([]);
  await pretend.person.renameGroup("Dormant 2", "Later");
  await pretend.person.navigate(idOf(BIRCH), ACME);
  expect([placeOf(ELM), placeOf(ACME)]).toEqual(["Later", "Later"]);
});

test("the features that run after it see each tab where it was put", async () => {
  await begin([[FIR, ACME]]);
  const seen: (string | undefined)[] = [];
  const next: Feature = {
    name: "next",
    async round({ saved }) {
      seen.push(saved.find((tab) => tab.url === ACME)?.group?.title);
      return false;
    },
  };
  await pretend.start(() => startBackground([rulesFeature, next]));
  expect(seen).toEqual([undefined]);
  await edit(acmeToWork);
  expect(new Set(seen.slice(1))).toEqual(new Set(["Work"]));
});

describe("renaming a group on the Rules page", () => {
  const toOffice: Edit = { type: "rename-group", id: work.id, name: "Office" };

  test("renames it in Chrome, with the tabs that joined it, and undoing renames it back", async () => {
    await begin([[FIR, ACME]], acmeToWork, linksJoin);
    await pretend.person.link(idOf(ACME), BIRCH);
    const [group] = await groups();

    const undo = await edit(toOffice);
    expect(await groups()).toEqual([{ ...group, title: "Office" }]);
    expect([placeOf(ACME), placeOf(BIRCH)]).toEqual(["Office", "Office"]);
    expect(await marked()).toEqual([]);

    await ask({ do: "undo", id: undo });
    await pretend.settle();
    expect(await groups()).toEqual([group]);
    expect([placeOf(ACME), placeOf(BIRCH)]).toEqual(["Work", "Work"]);
    expect(await marked()).toEqual([]);
  });

  test("renames one the person gave another colour, which it keeps", async () => {
    await begin([[FIR, ACME, ACME_TWO]], acmeToWork);
    const [group] = await groups();
    await chromeTabs.setGroup(group!.id, { color: "red" });
    await pretend.settle();
    await edit(toOffice);
    expect(await groups()).toEqual([{ ...group, title: "Office", color: "red" }]);
    expect([placeOf(ACME), placeOf(ACME_TWO)]).toEqual(["Office", "Office"]);
  });

  test("undone at once, before the new name was noticed, renames it back", async () => {
    await begin([[FIR, ACME]], acmeToWork);
    const first = await ask({ do: "edit", edit: toOffice });
    if (!first.ok || first.undo === null) throw new Error("The rename changed nothing.");
    await ask({ do: "undo", id: first.undo });
    await pretend.settle();
    expect(placeOf(ACME)).toBe("Work");
    expect(await marked()).toEqual([]);
  });

  test("to the name of another joins the two, with the tabs that joined through a link", async () => {
    const gum = "https://gum.example/";
    const oaks: RuleGroup = { id: "g-oaks", name: "Oaks", color: "red" };
    const elmToOaks = saveRule("elm", "elm.example", { group: oaks.id }, oaks);
    await begin([[FIR, ACME, BIRCH, ELM]], acmeToWork, birchToTrees, elmToOaks, linksJoin);
    await pretend.person.link(idOf(ACME), gum);
    await pretend.person.group([idOf(ELM)], "Work");
    await edit({ type: "rename-group", id: work.id, name: "Trees" });
    expect([ACME, BIRCH, gum].map(placeOf)).toEqual(["Trees", "Trees", "Trees"]);
    // The person put this one there, and that says nothing about where the others go.
    expect(placeOf(ELM)).toBe("Work");
    expect(await marked()).toEqual([ELM]);
  });

  test("renames it when all it holds is a tab that joined through a link", async () => {
    await begin([[FIR, ACME]], acmeToWork, linksJoin);
    await pretend.person.link(idOf(ACME), BIRCH);
    await pretend.person.close(idOf(ACME));
    await edit(toOffice);
    expect(placeOf(BIRCH)).toBe("Office");
  });

  test("leaves a tab the person put there under the old name", async () => {
    await begin([[FIR, ACME]], acmeToWork);
    await pretend.person.group([idOf(FIR)], "Work");
    await edit(toOffice);
    expect([placeOf(FIR), placeOf(ACME)]).toEqual(["Work", "Office"]);
  });
});

test("a group the person renames just before Layby does keeps their name", async () => {
  await begin([[FIR, ACME]], acmeToWork);
  during(2, () => pretend.person.renameGroup("Work", "Mine"));
  await edit({ type: "rename-group", id: work.id, name: "Office" });
  expect(placeOf(ACME)).toBe("Mine");
});

test.each(["Mine", ""])(
  "a tab the person puts in a group of their own (“%s”) as Layby takes its steps stays there",
  async (title) => {
    await begin([[FIR, ACME, ELM]]);
    const pin = chromeTabs.setPinned;
    vi.spyOn(chromeTabs, "setPinned").mockImplementationOnce((tabId, pinned) => {
      void pretend.person.group([idOf(ACME)], title);
      return pin(tabId, pinned);
    });
    await edit(acmeToWork, pinElm);
    expect([placeOf(ACME), placeOf(ELM)]).toEqual([title, "pinned"]);
    expect(await marked()).toEqual([ACME]);
    expect(await moving()).toEqual([]);
    await pretend.person.navigate(idOf(ACME), ACME, "Another title");
    expect(placeOf(ACME)).toBe(title);
  },
);

describe("a drag", () => {
  test("that stops a group being renamed only holds the new name back", async () => {
    await begin([[FIR, ACME]], acmeToWork);
    pretend.drag(true);
    await edit({ type: "rename-group", id: work.id, name: "Office" });
    expect(placeOf(ACME)).toBe("Work");
    pretend.drag(false);
    await pretend.tick(SECOND);
    expect(placeOf(ACME)).toBe("Office");
    expect(await marked()).toEqual([]);
  });

  test("holds sorting back until it's over", async () => {
    await begin([[FIR, ACME]]);
    pretend.drag(true);
    await edit(acmeToWork);
    await pretend.tick(3 * SECOND);
    expect(placeOf(ACME)).toBeNull();

    pretend.drag(false);
    await pretend.tick(SECOND);
    expect(placeOf(ACME)).toBe("Work");
    expect(await marked()).toEqual([]);
  });
});

describe("when something goes wrong", () => {
  test("a failed save moves nothing, and it's tried again a minute later", async () => {
    await begin([[FIR, ACME, ELM]]);
    // The edit saves its undo first, and the save after that is the one before the moves.
    pretend.fail("save", "The disk is full.", 1);
    await edit(acmeToWork, pinElm);
    expectLogged(1);
    expect(strip().map(([, place]) => place)).toEqual([null, null, null]);

    await pretend.tick(MINUTE - 1);
    expect(placeOf(ACME)).toBeNull();
    await pretend.tick(1);
    expect([placeOf(ACME), placeOf(ELM)]).toEqual(["Work", "pinned"]);
  });

  test("a failed save of a link's group leaves the tab there, and it still joins", async () => {
    await begin([[FIR, ACME]], acmeToWork, linksJoin);
    // The first save is the new tab's record.
    pretend.fail("save", "The disk is full.", 1);
    await pretend.person.link(idOf(ACME), BIRCH);
    expectLogged(1);
    await pretend.tick(MINUTE);
    expect(placeOf(BIRCH)).toBe("Work");
    expect((await recordOf(BIRCH)).joined).toBe(work.id);
  });

  const stops = [
    ["save", "after"],
    ["tabs.update", "before"],
    ["tabs.update", "after"],
    ["tabs.group", "before"],
    ["tabs.group", "after"],
    ["tabGroups.update", "before"],
    ["tabGroups.update", "after"],
  ] as const;

  test.each(stops)("a stop at %s, %s it, is finished at the next start", async (call, when) => {
    await begin([[FIR, ACME, ELM, BIRCH]], birchToTrees);
    // An edit saves its undo first, so this waits for the save that comes before the moves.
    if (call === "save") during(2, () => pretend.stopAt(call, when));
    else pretend.stopAt(call, when);
    void ask({ do: "edit", edit: { type: "batch", edits: [pinElm, acmeToWork] } });
    await pretend.settle();
    // Stopped, so opening a page isn't recorded.
    const recorded = (await records()).length;
    await pretend.person.open("https://gum.example/", { active: false });
    expect(await records()).toHaveLength(recorded);
    await pretend.person.close(idOf("https://gum.example/"));

    await start();
    expect(strip()).toEqual([
      [ELM, "pinned"],
      [FIR, null],
      [ACME, "Work"],
      [BIRCH, "Trees"],
    ]);
    expect(await marked()).toEqual([]);
    expect(await moving()).toEqual([]);
    expect((await recordOf(ELM)).pinnedBy).toBe("rule");

    await edit({ type: "delete-rule", id: "elm" });
    expect(placeOf(ELM)).toBeNull();
  });

  test.each(["before", "after"] as const)(
    "a stop %s Chrome renames a group isn't taken for the person renaming it",
    async (when) => {
      await begin([[FIR, ACME]], acmeToWork);
      await pretend.tick(MINUTE);
      pretend.stopAt("tabGroups.update", when);
      void ask({ do: "edit", edit: { type: "rename-group", id: work.id, name: "Office" } });
      await pretend.settle();
      await start();
      expect(placeOf(ACME)).toBe("Office");
      expect(await marked()).toEqual([]);
    },
  );

  test("a tab the person moves in between stays where they put it, and is theirs", async () => {
    await begin([[FIR, ACME, ACME_TWO]]);
    // The first comparison is the round's own, and the second is just before the moves.
    during(2, () => pretend.person.move(idOf(ACME), 0));
    await edit(acmeToWork);
    expect(strip()).toEqual([
      [ACME, null],
      [FIR, null],
      [ACME_TWO, "Work"],
    ]);
    expect(await marked()).toEqual([ACME]);
  });

  test("a tab the person pins in between stays pinned, though no rule pins it", async () => {
    await begin([[FIR, ACME, ACME_TWO]]);
    during(2, () => pretend.person.pin(idOf(ACME), true));
    await edit(acmeToWork);
    expect([placeOf(ACME), placeOf(ACME_TWO)]).toEqual(["pinned", "Work"]);
  });

  test("a tab the person pins just before its rule does is theirs, and stays pinned", async () => {
    const other = "https://elm.example/other";
    await begin([[FIR, other, ELM]]);
    during(2, () => pretend.person.pin(idOf(ELM), true));
    await edit(pinElm);
    expect([placeOf(other), placeOf(ELM)]).toEqual(["pinned", "pinned"]);
    expect((await recordOf(other)).pinnedBy).toBe("rule");
    expect((await recordOf(ELM)).pinnedBy).toBeNull();
    await edit({ type: "delete-rule", id: "elm" });
    expect(placeOf(ELM)).toBe("pinned");
  });

  test("a tab that has gone doesn't stop the others being sorted, and isn't an error", async () => {
    await begin([[FIR, ACME, ACME_TWO, ELM]]);
    during(2, () => pretend.person.close(idOf(ACME)));
    await edit(acmeToWork, pinElm);
    expect(strip()).toEqual([
      [ELM, "pinned"],
      [FIR, null],
      [ACME_TWO, "Work"],
    ]);
    expect(await marked()).toEqual([]);
  });

  test("a tab that goes as it's being grouped leaves the others to the next round", async () => {
    await begin([[FIR, ACME, ACME_TWO]]);
    pretend.fail("tabs.group", `No tab with id: ${idOf(ACME)}.`);
    await edit(acmeToWork);
    await pretend.person.close(idOf(ACME));
    expect(placeOf(ACME_TWO)).toBe("Work");
  });

  test("a refusal because of a drag halfway leaves nobody's mark", async () => {
    await begin([[FIR, ACME, ELM]]);
    const take = chromeTabs.groupTabs;
    vi.spyOn(chromeTabs, "groupTabs").mockImplementationOnce((...wanted) => {
      pretend.drag(true);
      return take(...wanted);
    });
    await edit(acmeToWork, pinElm);
    expect([placeOf(ACME), placeOf(ELM)]).toEqual([null, "pinned"]);
    expect((await recordOf(ELM)).pinnedBy).toBe("rule");
    expect(await moving()).toEqual([]);
    pretend.drag(false);
    await pretend.tick(SECOND);
    expect(placeOf(ACME)).toBe("Work");
    expect(await marked()).toEqual([]);
  });
});

describe("started again with nothing remembered", () => {
  const TRIP = { title: "Trip" };

  /** Opens a link whose tab gets a record, though what the round has to say about it isn't saved. */
  async function linkUnsaved(from: string, url: string): Promise<void> {
    // The page's title arrives in a second round, so the same goes for that one.
    pretend.fail("save", "The disk is full.", 1);
    pretend.fail("save", "The disk is full.", 1);
    await pretend.person.link(idOf(from), url);
    expectLogged(2);
    expect((await recordOf(url)).joined).toBeNull();
  }

  /** Stops the code before it can try again, and starts it when the retry is due. */
  async function retryAfresh(meanwhile: () => unknown = () => {}): Promise<void> {
    pretend.stop();
    await pretend.settle();
    await meanwhile();
    await pretend.tick(MINUTE);
    await start();
  }

  test.each([
    ["save", "before"],
    ["save", "after"],
    ["tabs.update", "before"],
    ["tabs.update", "after"],
  ] as const)(
    "a stop at %s, %s it, still finishes an undo's unpin, and the grouped tabs stay",
    async (call, when) => {
      await begin([[ELM, ACME, FIR]], linksJoin);
      await pretend.tick(MINUTE);
      const undo = await edit(acmeToWork, pinElm);
      await pretend.person.link(idOf(ACME), BIRCH);
      await pretend.person.group([idOf(FIR)], "Work");
      expect([ACME, BIRCH, FIR, ELM].map(placeOf)).toEqual(["Work", "Work", "Work", "pinned"]);
      await pretend.tick(MINUTE);

      // The first save after the settings are changed is the one that drops the undo.
      pretend.stopAt(call, when);
      void ask({ do: "undo", id: undo });
      await pretend.settle();
      expect(placeOf(ACME)).toBe("Work");
      await pretend.tick(MINUTE);
      await start();
      expect([ACME, BIRCH, FIR, ELM].map(placeOf)).toEqual(["Work", "Work", "Work", null]);
      expect(await marked()).toEqual([FIR]);
      expect(await moving()).toEqual([]);
    },
  );

  test("a failed save after an undo still unpins what the edit had pinned", async () => {
    await begin([[FIR, ELM]]);
    await pretend.tick(MINUTE);
    const undo = await edit(pinElm);
    // The first save drops the undo, and the next is the one before the moves.
    pretend.fail("save", "The disk is full.", 1);
    await ask({ do: "undo", id: undo });
    await pretend.settle();
    expectLogged(1);
    expect(placeOf(ELM)).toBe("pinned");
    await retryAfresh();
    expect(placeOf(ELM)).toBeNull();
    expect(await marked()).toEqual([]);
  });

  test("a link opened from a group an undo removed stays in it with the others", async () => {
    await begin([[FIR, ACME]], linksJoin);
    await pretend.tick(MINUTE);
    const undo = await edit(acmeToWork);
    pretend.stopAt("save", "after");
    void ask({ do: "undo", id: undo });
    await pretend.settle();
    await pretend.tick(MINUTE);
    await pretend.start(() => {
      startBackground([rulesFeature]);
      void pretend.person.link(idOf(ACME), BIRCH);
    });
    expect([placeOf(ACME), placeOf(BIRCH)]).toEqual(["Work", "Work"]);
    expect(await marked()).toEqual([]);
  });

  test("a link's tab stays in the person's own group, whatever is edited or undone", async () => {
    await begin([[FIR, { url: ELM, group: TRIP }]], acmeToWork);
    await pretend.person.link(idOf(ELM), BIRCH);
    await pretend.person.close(idOf(ELM));
    await pretend.tick(MINUTE);
    const undo = await edit(birchToTrees, { type: "delete-rule", id: "birch" });
    pretend.stopAt("save", "after");
    void ask({ do: "undo", id: undo });
    await pretend.settle();
    await pretend.tick(MINUTE);
    await start();
    expect(placeOf(BIRCH)).toBe("Trip");
    expect(await marked()).toEqual([]);
  });

  test.each([
    ["with its opener there", () => {}],
    ["with its opener gone", () => pretend.person.close(idOf(ACME))],
  ])("a link's tab still joins after a failed save, %s", async (_, meanwhile) => {
    await begin([[FIR, ACME, ACME_TWO]], acmeToWork, linksJoin);
    await pretend.tick(MINUTE);
    await linkUnsaved(ACME, BIRCH);
    await retryAfresh(meanwhile);
    expect(placeOf(BIRCH)).toBe("Work");
    expect(await recordOf(BIRCH)).toMatchObject({ joined: work.id, movedByHand: false });
  });

  test("a tab whose new address has no rule stays in its group, also after a stop", async () => {
    await begin([[FIR, ACME]], acmeToWork, linksJoin);
    await pretend.person.link(idOf(ACME), ACME_TWO);
    await pretend.tick(MINUTE);
    pretend.stopAt("save", "after");
    await pretend.person.navigate(idOf(ACME_TWO), BIRCH);
    expect(placeOf(BIRCH)).toBe("Work");
    await pretend.tick(MINUTE);
    await start();
    expect([placeOf(ACME), placeOf(BIRCH)]).toEqual(["Work", "Work"]);
  });

  test("a renamed group gets its new name when it only holds a tab that joined it", async () => {
    await begin([[FIR, ACME]], acmeToWork, linksJoin);
    await pretend.person.link(idOf(ACME), BIRCH);
    await pretend.person.close(idOf(ACME));
    await pretend.tick(MINUTE);
    // The edit saves its undo first, and the save after that is the one that notes the new name.
    pretend.fail("save", "The disk is full.", 1);
    await edit({ type: "rename-group", id: work.id, name: "Office" });
    expectLogged(1);
    await retryAfresh();
    expect(placeOf(BIRCH)).toBe("Office");
    expect(await marked()).toEqual([]);
  });
});

describe("where every open tab ends up", () => {
  const GUM = "https://gum.example/";
  const TRIP = { title: "Trip" };

  /** Rewrites the records as version 0.1 saved them, before any of the fields for rules. */
  async function asFirstVersion(): Promise<void> {
    const store = await openStore();
    const later = ["audible", "joined", "backAt", "moving", "notBefore", "putIn", "linked"];
    const old = (await store.open()).map(
      (tab) =>
        Object.fromEntries(
          Object.entries(tab).filter(([field]) => !later.includes(field)),
        ) as OpenTab,
    );
    await store.write({ put: old.map((tab) => ({ ...tab, movedByHand: false })) });
  }

  test("after updating, with the person's own groups open and no rules", async () => {
    pretend = pretendChrome({
      now: NOON,
      windows: [[{ url: FIR }, { url: ACME, group: TRIP }, { url: BIRCH, group: TRIP }]],
    });
    await pretend.start(() => startBackground([]));
    await asFirstVersion();
    await stopIdle();
    await start();
    expect(strip()).toEqual([
      [FIR, null],
      [ACME, "Trip"],
      [BIRCH, "Trip"],
    ]);
    // An edit is what would give the groups another look.
    await edit(acmeToWork, birchToTrees, pinElm);
    expect(strip()).toEqual([
      [FIR, null],
      [ACME, "Trip"],
      [BIRCH, "Trip"],
    ]);
  });

  test("after updating, with a rule whose group has the name of the person's own", async () => {
    pretend = pretendChrome({
      now: NOON,
      windows: [[{ url: FIR, group: { title: "Work" } }, { url: BIRCH }, { url: ACME }]],
    });
    await pretend.start(() => startBackground([]));
    await asFirstVersion();
    await edit(acmeToWork);
    await stopIdle();
    await start();
    expect([FIR, BIRCH, ACME].map(placeOf)).toEqual(["Work", null, "Work"]);
    await edit({ type: "delete-rule", id: "acme" });
    expect([FIR, BIRCH, ACME].map(placeOf)).toEqual(["Work", null, "Work"]);
  });

  test("after a pin and its undo in the person's own group", async () => {
    await begin([[FIR, { url: ELM, group: TRIP }]], linksJoin);
    await pretend.person.link(idOf(ELM), BIRCH);
    await pretend.person.link(idOf(BIRCH), GUM);
    await edit(acmeToWork);
    const before = [
      [FIR, null],
      [ELM, "Trip"],
      [BIRCH, "Trip"],
      [GUM, "Trip"],
    ];
    expect(strip()).toEqual(before);
    const pinned = await ask({ do: "pin", key: (await recordOf(BIRCH)).key, pinned: true });
    await pretend.settle();
    if (!pinned.ok || pinned.undo === null) throw new Error("Nothing was pinned.");
    expect(placeOf(BIRCH)).toBe("pinned");
    expect(await ask({ do: "undo", id: pinned.undo })).toMatchObject({ ok: true });
    await pretend.settle();
    expect(strip()).toEqual(before);
    expect(await groups()).toHaveLength(1);
  });

  test("after a pin and its undo in one of Layby's groups, which a rule can still move", async () => {
    await begin([[FIR, ACME, ACME_TWO]], acmeToWork);
    const pinned = await ask({ do: "pin", key: (await recordOf(ACME)).key, pinned: true });
    await pretend.settle();
    if (!pinned.ok || pinned.undo === null) throw new Error("Nothing was pinned.");
    await ask({ do: "undo", id: pinned.undo });
    await pretend.settle();
    expect([FIR, ACME, ACME_TWO].map(placeOf)).toEqual([null, "Work", "Work"]);
    await edit(saveRule("acme", "acme.example", { group: trees.id }, trees));
    expect([FIR, ACME, ACME_TWO].map(placeOf)).toEqual([null, "Trees", "Trees"]);
  });

  test("after a stop while a pin in one of Layby's groups is undone", async () => {
    await begin([[FIR, ACME, ACME_TWO]], acmeToWork);
    const pinned = await ask({ do: "pin", key: (await recordOf(ACME)).key, pinned: true });
    await pretend.settle();
    if (!pinned.ok || pinned.undo === null) throw new Error("Nothing was pinned.");
    pretend.stopAt("tabs.group", "after");
    void ask({ do: "undo", id: pinned.undo });
    await pretend.settle();
    await start();
    expect([FIR, ACME, ACME_TWO].map(placeOf)).toEqual([null, "Work", "Work"]);
    await edit(saveRule("acme", "acme.example", { group: trees.id }, trees));
    expect([FIR, ACME, ACME_TWO].map(placeOf)).toEqual([null, "Trees", "Trees"]);
  });

  test("after Chrome restarts and the rule for one of Layby's groups changes", async () => {
    await begin([[FIR, ACME, { url: ELM, group: TRIP }]], acmeToWork);
    pretend.quit();
    await pretend.restart({ restore: true });
    await start();
    // Chrome answers nothing while it quits.
    logged.mockClear();
    expect([FIR, ACME, ELM].map(placeOf)).toEqual([null, "Work", "Trip"]);
    await edit(saveRule("acme", "acme.example", { group: trees.id }, trees));
    expect([FIR, ACME, ELM].map(placeOf)).toEqual([null, "Trees", "Trip"]);
  });

  test("after merging two groups and undoing it, with links' tabs in both", async () => {
    const YEW = "https://yew.example/";
    const [KAURI, LARCH] = ["https://kauri.example/", "https://larch.example/"];
    await begin(
      [[FIR, ACME, BIRCH, { url: KAURI, group: TRIP }, LARCH]],
      acmeToWork,
      birchToTrees,
      linksJoin,
    );
    await pretend.person.link(idOf(ACME), GUM);
    await pretend.person.link(idOf(BIRCH), YEW);
    await pretend.person.group([idOf(LARCH)], "Work");
    const all = [FIR, ACME, GUM, LARCH, BIRCH, YEW, KAURI];
    const before = [null, "Work", "Work", "Work", "Trees", "Trees", "Trip"];
    expect(all.map(placeOf)).toEqual(before);

    const undo = await edit({ type: "rename-group", id: work.id, name: "Trees" });
    // The person put Larch there.
    expect(all.map(placeOf)).toEqual([null, "Trees", "Trees", "Work", "Trees", "Trees", "Trip"]);
    await ask({ do: "undo", id: undo });
    await pretend.settle();
    expect(all.map(placeOf)).toEqual(before);
  });

  test("after an edit that made a group is undone, and the background code stops", async () => {
    await begin([[FIR, ACME, BIRCH, { url: ELM, group: TRIP }]], linksJoin);
    await pretend.tick(MINUTE);
    const undo = await edit(acmeToWork);
    await pretend.person.link(idOf(ACME), GUM);
    await pretend.person.group([idOf(BIRCH)], "Work");
    expect([FIR, ACME, GUM, BIRCH, ELM].map(placeOf)).toEqual([
      null,
      "Work",
      "Work",
      "Work",
      "Trip",
    ]);
    await pretend.tick(MINUTE);
    // The save that follows the change of settings drops the undo.
    pretend.stopAt("save", "after");
    void ask({ do: "undo", id: undo });
    await pretend.settle();
    await pretend.tick(MINUTE);
    await start();
    expect([FIR, ACME, GUM, BIRCH, ELM].map(placeOf)).toEqual([
      null,
      "Work",
      "Work",
      "Work",
      "Trip",
    ]);
    expect((await marked()).sort()).toEqual([BIRCH, ELM]);
  });

  test("after a rename by hand that couldn't be saved before the code stopped", async () => {
    await begin([[FIR, ACME, ACME_TWO]], acmeToWork);
    await pretend.tick(MINUTE);
    pretend.fail("save");
    await pretend.person.renameGroup("Work", "Mine");
    expectLogged(1);
    pretend.stop();
    await pretend.settle();
    await start();
    expect([FIR, ACME, ACME_TWO].map(placeOf)).toEqual([null, "Mine", "Mine"]);
    await pretend.person.navigate(idOf(ACME), ACME, "Another title");
    expect([FIR, ACME, ACME_TWO].map(placeOf)).toEqual([null, "Mine", "Mine"]);
  });

  test("after a rename by hand while Layby's own rename waits to be saved", async () => {
    await begin([[FIR, ACME, ACME_TWO]], acmeToWork);
    await pretend.tick(MINUTE);
    // The undo, the moves about to be made, and then what they came to.
    pretend.fail("save", "The disk is full.", 2);
    await edit({ type: "rename-group", id: work.id, name: "Office" });
    expectLogged(1);
    pretend.stop();
    await pretend.settle();
    await pretend.person.renameGroup("Office", "Mine");
    await start();
    expect([FIR, ACME, ACME_TWO].map(placeOf)).toEqual([null, "Mine", "Mine"]);
  });
});

test("a round with nothing to do changes nothing in Chrome and saves nothing", async () => {
  await begin([[ELM, ACME, FIR, BIRCH]], acmeToWork, pinElm, linksJoin);
  await pretend.person.link(idOf(ACME), "https://gum.example/");
  const before = { strip: strip(), records: await records() };
  const calls = [
    "save",
    "storage.set",
    "alarms.create",
    "tabs.update",
    "tabs.group",
    "tabs.ungroup",
    "tabs.move",
    "tabGroups.move",
    "tabGroups.update",
  ] as const;
  // Any of these would now fail, and be logged.
  for (const call of calls) pretend.fail(call);
  await ask({ do: "look" });
  await pretend.settle();
  expect({ strip: strip(), records: await records() }).toEqual(before);
});
