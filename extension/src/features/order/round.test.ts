import type { Edit, RuleGroup } from "@layby/shared";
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
import { loadSettings, saveSettings } from "../../chrome/settings";
import { openStore } from "../../chrome/store";
import * as chromeTabs from "../../chrome/tabs";
import type { Feature, Round } from "../../tabs/feature";
import { startBackground } from "../../tabs/start";
import { type PretendChrome, type PretendTab, pretendChrome } from "../../testing/pretend-chrome";
import { orderFeature } from "./round";

const NOON = Date.UTC(2026, 11, 29, 12);
const SECOND = 1000;
const MINUTE = 60 * SECOND;

const urlOf = (name: string) => `https://${name}.example/`;
const named = (name: string): RuleGroup => ({ id: `g-${name}`, name, color: "blue" });
/** What the saved order looks like when it starts with these. */
const orderOf = (names: string) =>
  names.split(" ").map((name) => (/^[A-Z]/.test(name) ? named(name).id : name));

const orderEdit = (names: string): Edit => ({ type: "order", order: orderOf(names) });
/** No open tab matches the rule, so this only makes the group known. */
const making = (name: string): Edit => ({
  type: "save-rule",
  rule: {
    id: name,
    when: "tab",
    any: false,
    conditions: [{ look: "site", value: `none.${name}.example` }],
    then: { group: named(name).id },
  },
  group: named(name),
});
const placing = (name: string, place: "start" | "end"): Edit => ({
  type: "save-rule",
  rule: {
    id: `place-${name}`,
    when: "tab",
    any: false,
    conditions: [{ look: "site", value: `${name}.example` }],
    then: { place },
  },
});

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

const start = (...others: Feature[]) =>
  pretend.start(() => startBackground([orderFeature, ...others]));

async function edit(...edits: Edit[]): Promise<string> {
  const answer = await ask({ do: "edit", edit: { type: "batch", edits } });
  await pretend.settle();
  if (!answer.ok || answer.undo === null) throw new Error("The edit changed nothing.");
  return answer.undo;
}

/** `Work(a b) c` is a group with two tabs, and then a tab without a group. */
function windowOf(text: string): PretendTab[] {
  return text.split(/ (?![^(]*\))/).flatMap((block) => {
    const [, title, inside = block] = /^(\w+)\((.*)\)$/.exec(block) ?? [];
    return inside
      .split(" ")
      .map((name) => ({ url: urlOf(name), group: title === undefined ? undefined : { title } }));
  });
}

/** Opens these windows. The order is Work, Trees, tabs without a group, and Dormant. */
async function begin(windows: string[], ...others: Feature[]): Promise<void> {
  pretend = pretendChrome({ now: NOON, windows: windows.map(windowOf) });
  await start(...others);
  // Layby only counts a group it recorded making as its own.
  const parked = (await records()).filter((tab) => tab.group?.title === "Dormant");
  const marks = { movedByHand: false, dormant: true };
  const put = parked.map((tab) => ({ ...tab, ...marks, parkedIn: tab.group!.id }));
  await (await openStore()).write({ put });
  await edit(making("Work"), making("Trees"));
}

/** Each window as `begin` takes it. */
function bars(): string[] {
  const windows = Map.groupBy(pretend.tabs(), (tab) => tab.windowId);
  return [...windows.values()].map((tabs) => {
    const blocks: { group: string | null; names: string[] }[] = [];
    for (const { url, group } of tabs) {
      const name = new URL(url).hostname.replace(".example", "");
      const last = blocks.at(-1);
      if (group !== null && last?.group === group) last.names.push(name);
      else blocks.push({ group, names: [name] });
    }
    return blocks
      .map(({ group, names }) => (group === null ? names[0] : `${group}(${names.join(" ")})`))
      .join(" ");
  });
}

function idOf(name: string): number {
  const found = pretend.tabs().find((tab) => tab.url === urlOf(name));
  if (!found) throw new Error(`No tab shows ${name}.`);
  return found.tabId;
}

const shared = async () => (await loadSettings(0)).shared;
const order = async () => (await shared()).order;
const records = async () => (await openStore()).open();
const isMarked = async (name: string) =>
  (await records()).find((tab) => tab.url === urlOf(name))?.movedByHand;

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

describe("an order edit", () => {
  test("moves the groups of every window, and undoing it moves them back", async () => {
    await begin(["Work(w) Trees(t) a", "Work(v) b Dormant(d)", "Trees(u) c"]);
    const undo = await edit(orderEdit("dormant other Trees Work"));
    expect(bars()).toEqual(["a Trees(t) Work(w)", "Dormant(d) b Work(v)", "c Trees(u)"]);

    expect(await ask({ do: "undo", id: undo })).toEqual({ ok: true, undo: null });
    await pretend.settle();
    expect(await order()).toEqual(orderOf("Work Trees other dormant"));
    expect(bars()).toEqual(["Work(w) Trees(t) a", "Work(v) b Dormant(d)", "Trees(u) c"]);
    expect([await isMarked("a"), await isMarked("b"), await isMarked("c")]).toEqual([
      false,
      false,
      false,
    ]);
  });

  test("waits while a tab is being dragged, and is made after it's let go", async () => {
    await begin(["Work(w) Trees(t) a"]);
    pretend.drag(true);
    await edit(orderEdit("Trees Work other dormant"));
    await pretend.tick(3 * SECOND);
    expect(bars()).toEqual(["Work(w) Trees(t) a"]);

    pretend.drag(false);
    await pretend.tick(SECOND);
    expect(bars()).toEqual(["Trees(t) Work(w) a"]);
    expect(await order()).toEqual(orderOf("Trees Work other dormant"));
  });

  test("leaves a tab the person moved between two groups where it is", async () => {
    await begin(["Work(w) Trees(t) Dormant(d) a"]);
    await pretend.person.move(idOf("a"), 1);
    expect(bars()).toEqual(["Work(w) a Trees(t) Dormant(d)"]);
    await edit(orderEdit("dormant Work Trees other"));
    expect(bars()).toEqual(["Dormant(d) Work(w) a Trees(t)"]);
    expect(await isMarked("a")).toBe(true);
  });
});

describe("a group dragged in the tab bar", () => {
  test("changes the saved order, and the other windows follow", async () => {
    await begin(["Work(w x) Trees(t) a", "Work(v) Trees(u) b"]);
    const { changedAt } = await shared();
    await pretend.tick(MINUTE);
    await pretend.person.moveGroup("Work", 1);
    expect(await order()).toEqual(orderOf("Trees Work other dormant"));
    expect(bars()).toEqual(["Trees(t) Work(w x) a", "Trees(u) Work(v) b"]);
    expect(changedAt).toBe(NOON);
    expect((await shared()).changedAt).toBe(NOON + MINUTE);
  });

  test("to the far right goes after the other tabs", async () => {
    await begin(["Work(w) Trees(t) a b", "Work(v) c"]);
    await pretend.person.moveGroup("Work", 3);
    expect(await order()).toEqual(orderOf("Trees other Work dormant"));
    expect(bars()).toEqual(["Trees(t) a b Work(w)", "c Work(v)"]);
  });

  test("next to a tab that was moved by hand goes after the block before that tab", async () => {
    await begin(["Work(w) Trees(t) Dormant(d) a b"]);
    await pretend.person.move(idOf("b"), 1);
    expect(bars()).toEqual(["Work(w) b Trees(t) a Dormant(d)"]);
    await pretend.person.moveGroup("Dormant", 2);
    expect(await order()).toEqual(orderOf("Work dormant Trees other"));
    expect(bars()).toEqual(["Work(w) b Dormant(d) Trees(t) a"]);
  });

  test("to the right of a tab a rule places at the start still goes first", async () => {
    await begin(["Work(w) Trees(t) a s"]);
    await edit(placing("s", "start"));
    expect(bars()).toEqual(["s Work(w) Trees(t) a"]);
    await pretend.person.moveGroup("Trees", 1);
    expect(await order()).toEqual(orderOf("Trees Work other dormant"));
    expect(bars()).toEqual(["s Trees(t) Work(w) a"]);
  });

  test("at the same time as another gives the order both ended up in", async () => {
    await begin(["Work(w) Trees(t) a Dormant(d)"]);
    void pretend.person.moveGroup("Trees", 3);
    await pretend.person.moveGroup("Work", 3);
    expect(bars()).toEqual(["a Dormant(d) Trees(t) Work(w)"]);
    expect(await order()).toEqual(orderOf("other dormant Trees Work"));
  });

  test("isn't mistaken for another with the same name", async () => {
    await begin(["Work(w) Trees(t) Trip(x)"]);
    await pretend.person.renameGroup("Trip", "Work");
    expect(bars()).toEqual(["Work(w) Work(x) Trees(t)"].map((bar) => bar.replace(") Work(", " ")));
    await pretend.person.moveGroup("Work", 2);
    expect(await order()).toEqual(orderOf("Trees Work other dormant"));
    expect(pretend.tabs().map(({ tabId }) => tabId)).toEqual(["t", "x", "w"].map(idOf));
  });

  test("past only what the order doesn't know leaves the order alone", async () => {
    await begin(["Work(w) Trees(t) a", "Trip(x) Dormant(d)"]);
    await pretend.person.moveGroup("Dormant", 0);
    expect(await order()).toEqual(orderOf("Work Trees other dormant"));
    expect(bars()).toEqual(["Work(w) Trees(t) a", "Dormant(d) Trip(x)"]);
  });

  test("keeps what the person can undo", async () => {
    await begin(["Work(w) Trees(t) a b"]);
    const key = (await records()).find((tab) => tab.url === urlOf("b"))?.key ?? "";
    const pinned = await ask({ do: "pin", key, pinned: true });
    if (!pinned.ok || pinned.undo === null) throw new Error("The tab wasn't pinned.");
    await pretend.settle();
    await pretend.person.moveGroup("Trees", 1);
    expect(await order()).toEqual(orderOf("Trees Work other dormant"));

    expect(await ask({ do: "undo", id: pinned.undo })).toEqual({ ok: true, undo: null });
    await pretend.settle();
    expect(bars()).toEqual(["Trees(t) Work(w) a b"]);
  });

  const windows = ["Work(w) Trees(t)", "Work(v) Trees(u)"];
  test.each([
    { count: 1, places: { t: 0, w: 1 } },
    { count: 2, places: { t: 0, w: 1, u: 0, v: 1 } },
  ])("is followed in $count windows before the next feature's round", async (each) => {
    const seen: Pick<Round, "settings" | "watch" | "saved">[] = [];
    const later: Feature = {
      name: "later",
      round: async ({ settings, watch, saved }) => {
        seen.push({ settings, watch, saved });
        return false;
      },
    };
    await begin(windows.slice(0, each.count), later);
    await pretend.tick(MINUTE);
    seen.length = 0;
    await pretend.person.moveGroup("Trees", 0);
    expect(seen[0]?.settings.shared.order).toEqual(orderOf("Trees Work other dormant"));
    expect(seen[0]?.watch.editedAt).toBe(NOON + MINUTE);
    const placeOf = (name: string) => seen[0]?.saved.find((tab) => tab.url === urlOf(name))?.index;
    const names = Object.keys(each.places);
    expect(Object.fromEntries(names.map((name) => [name, placeOf(name)]))).toEqual(each.places);
  });

  test("twice, the second time as Layby follows the first, ends where it was let go", async () => {
    await begin(["Work(w) Trees(t) a", "Work(v) Trees(u) b"]);
    during(2, () => pretend.person.moveGroup("Trees", 2));
    await pretend.person.moveGroup("Trees", 0);
    expect(await order()).toEqual(orderOf("Work other Trees dormant"));
    expect(bars()).toEqual(["Work(w) a Trees(t)", "Work(v) b Trees(u)"]);
  });

  test("while Layby lines up is followed next", async () => {
    await begin(["Work(w) Trees(t) a", "Work(v) Trees(u) b"]);
    // The first comparison is the round's own, and the second is just before the moves.
    during(2, () => pretend.person.moveGroup("Trees", 2));
    await edit(orderEdit("Trees Work other dormant"));
    expect(await order()).toEqual(orderOf("Work other Trees dormant"));
    expect(bars()).toEqual(["Work(w) a Trees(t)", "Work(v) b Trees(u)"]);
  });
});

describe("a tab", () => {
  test("opened at the far right goes before Dormant", async () => {
    await begin(["Work(w) a Dormant(d e)"]);
    await pretend.person.open(urlOf("n"));
    expect(bars()).toEqual(["Work(w) a n Dormant(d e)"]);
    expect(await isMarked("n")).toBe(false);
  });

  test("a rule places goes to the start or end of its group, or of the window", async () => {
    await begin(["Work(w) Trees(t) a b c"]);
    await pretend.person.link(idOf("t"), urlOf("s"));
    expect(bars()).toEqual(["Work(w) Trees(t s) a b c"]);
    await edit(placing("s", "start"), placing("a", "end"), placing("c", "start"));
    expect(bars()).toEqual(["c Work(w) Trees(s t) b a"]);
    expect(await isMarked("a")).toBe(false);
  });
});

describe("when something goes wrong", () => {
  test.each(["before", "after"] as const)(
    "a stop %s one of the moves is finished at the next start",
    async (when) => {
      await begin(["Work(w) Trees(t) a b c"]);
      pretend.stopAt("tabGroups.move", when);
      void ask({ do: "edit", edit: orderEdit("other Trees Work dormant") });
      await pretend.settle();
      expect(bars()).toEqual([
        when === "before" ? "Work(w) Trees(t) a b c" : "Work(w) a b c Trees(t)",
      ]);

      await start();
      expect(bars()).toEqual(["a b c Trees(t) Work(w)"]);
      expect(await order()).toEqual(orderOf("other Trees Work dormant"));
      expect(await isMarked("a")).toBe(false);
      expect((await records()).filter((tab) => tab.moving)).toEqual([]);
    },
  );

  test("a tab that has gone doesn't stop the others", async () => {
    await begin(["Work(w) a b s u"]);
    const move = chromeTabs.moveTab;
    vi.spyOn(chromeTabs, "moveTab").mockImplementationOnce((...wanted) => {
      void pretend.person.close(wanted[0]);
      return move(...wanted);
    });
    await edit(placing("s", "start"), placing("u", "start"));
    expect(bars()).toEqual(["u Work(w) a b"]);
  });

  test("an order that can't be saved leaves the drag alone, and is saved a minute later", async () => {
    await begin(["Work(w) Trees(t)", "Work(v) Trees(u)"]);
    // Chrome tells of the tab and then of its group, and each starts a round.
    // The first save notes the drag, and the next two would save the order.
    pretend.fail("storage.set", "The disk is full.", 1);
    pretend.fail("storage.set", "The disk is full.");
    await pretend.person.moveGroup("Trees", 0);
    expectLogged(2);
    expect(await order()).toEqual(orderOf("Work Trees other dormant"));
    expect(bars()).toEqual(["Trees(t) Work(w)", "Work(v) Trees(u)"]);

    // Chrome stops idle background code long before the retry is due.
    pretend.stop();
    await pretend.tick(MINUTE);
    await start();
    expect(await order()).toEqual(orderOf("Trees Work other dormant"));
    expect(bars()).toEqual(["Trees(t) Work(w)", "Trees(u) Work(v)"]);
  });

  test.each(["before", "after"] as const)(
    "a stop %s a drag's new places are saved still changes the order",
    async (when) => {
      await begin(["Work(w) Trees(t)", "Work(v) Trees(u)"]);
      pretend.stopAt("save", when);
      await pretend.person.moveGroup("Trees", 0);
      await start();
      expect(await order()).toEqual(orderOf("Trees Work other dormant"));
      expect(bars()).toEqual(["Trees(t) Work(w)", "Trees(u) Work(v)"]);
    },
  );

  test("a drag is followed once, though its left neighbour closes after another feature failed", async () => {
    let isBroken = false;
    const broken: Feature = {
      name: "broken",
      round: async () => {
        if (isBroken) throw new Error("It broke.");
        return false;
      },
    };
    pretend = pretendChrome({ now: NOON, windows: [windowOf("Ash(a) Birch(b) Cedar(c)")] });
    await start(broken);
    await edit(...["Ash", "Birch", "Cedar"].map(making));
    isBroken = true;
    await pretend.person.moveGroup("Ash", 2);
    expect(await order()).toEqual(orderOf("Birch Cedar Ash other dormant"));
    expect(logged).toHaveBeenCalled();
    logged.mockClear();

    isBroken = false;
    await pretend.person.close(idOf("c"));
    expect(await order()).toEqual(orderOf("Birch Cedar Ash other dormant"));
    expect(bars()).toEqual(["Birch(b) Ash(a)"]);
  });

  test("an edit after a drag wins, though another feature failed in between", async () => {
    let isBroken = false;
    const broken: Feature = {
      name: "broken",
      round: async () => {
        if (isBroken) throw new Error("It broke.");
        return false;
      },
    };
    await begin(["Work(w) Trees(t)"], broken);
    isBroken = true;
    await pretend.person.moveGroup("Trees", 0);
    expect(await order()).toEqual(orderOf("Trees Work other dormant"));
    isBroken = false;
    await edit(orderEdit("Work Trees other dormant"));
    expect(logged).toHaveBeenCalled();
    logged.mockClear();
    expect(await order()).toEqual(orderOf("Work Trees other dormant"));
    expect(bars()).toEqual(["Work(w) Trees(t)"]);
  });

  test("a second drag that stops the moves halfway doesn't change what the first one meant", async () => {
    pretend = pretendChrome({
      now: NOON,
      windows: [windowOf("Cedar(c) Ash(a) Dogwood(d e) Elm(f g)")],
    });
    await start();
    await edit(...["Cedar", "Ash", "Dogwood", "Elm"].map(making));
    pretend.drag(true);
    await edit(orderEdit("Dogwood Elm Cedar Ash other dormant"));
    await pretend.person.moveGroup("Cedar", 1);
    expect(await order()).toEqual(orderOf("Dogwood Elm Ash Cedar other dormant"));

    pretend.drag(false);
    const move = chromeTabs.moveGroup;
    vi.spyOn(chromeTabs, "moveGroup")
      .mockImplementationOnce(move)
      .mockImplementationOnce((...wanted) => {
        pretend.drag(true);
        return move(...wanted);
      });
    await pretend.tick(SECOND);
    expect(bars()).toEqual(["Cedar(c) Dogwood(d e) Elm(f g) Ash(a)"]);
    pretend.drag(false);
    await pretend.tick(SECOND);
    expect(await order()).toEqual(orderOf("Dogwood Elm Ash Cedar other dormant"));
    expect(bars()).toEqual(["Dogwood(d e) Elm(f g) Ash(a) Cedar(c)"]);
  });
});

test("an order from an older version, without some of the groups, is only saved again by a change", async () => {
  await begin(["Work(w) Trees(t) a"]);
  const settings = await loadSettings(0);
  const old = { ...settings.shared, order: orderOf("Work other") };
  await saveSettings({ ...settings, shared: old });
  await ask({ do: "look" });
  await pretend.settle();
  expect(await shared()).toEqual(old);
  expect(bars()).toEqual(["Work(w) Trees(t) a"]);
});

test("a round with nothing to do changes nothing in Chrome and saves nothing", async () => {
  await begin(["s Work(w) Trip(x) Trees(t) a Dormant(d)", "Trees(u) b"]);
  await edit(placing("s", "start"));
  const before = { bars: bars(), records: await records(), shared: await shared() };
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
  expect({ bars: bars(), records: await records(), shared: await shared() }).toEqual(before);
});
