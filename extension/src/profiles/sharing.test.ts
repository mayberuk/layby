import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyEdit, type Edit, newShared, type Rule, type Shared } from "@layby/shared";
import type { SharedCopy } from "@layby/shared/protocol";
import { describe, expect, onTestFinished, test } from "vite-plus/test";
import { openRecords } from "../../../helper/src/records";
import { arriving, copyOf } from "./sharing";

const rule = (id: string, site = `${id}.example`): Rule => ({
  id,
  when: "tab",
  any: false,
  conditions: [{ look: "site", value: site }],
  then: { pin: true },
});
const rules = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => rule(`${prefix}${i}`));
const value = (rest: Partial<Shared>): Shared => ({ ...newShared(), changedAt: 100, ...rest });
const copy = (shared: Shared): SharedCopy => ({ changedAt: shared.changedAt, value: shared });
const sites = (shared: Shared | undefined) =>
  shared?.rules.map(({ conditions }) => conditions[0]?.value).sort();

/** Profiles that hear each other at once, as through the helper. */
function network(profiles: Record<string, Shared>) {
  const has = { ...profiles };
  let sent = 0;
  function send(from: string): void {
    // Two profiles that answer each other for good would never finish.
    if (++sent > 20) throw new Error("The profiles don't stop sending.");
    const theirs = copyOf(has[from]!, from);
    if (!theirs) return;
    for (const me of Object.keys(has)) {
      if (me === from) continue;
      const next = arriving(theirs, has[me]!, me, 1000 + sent);
      if (!next) continue;
      has[me] = next.shared;
      if (next.isJoined) send(me);
    }
  }
  return { has, send, sent: () => sent };
}

/** Profiles that are never open together, so only the helper's saved copy passes between them. */
function apart() {
  const folder = mkdtempSync(join(tmpdir(), "layby-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const records = openRecords(folder);
  const has: Record<string, Shared> = {};
  let time = 1000;
  let sent = 0;

  function send(me: string): void {
    const mine = copyOf(has[me]!, me);
    if (mine) records.saveShared(mine);
  }
  function open(me: string): void {
    has[me] ??= newShared();
    const saved = records.shared();
    send(me);
    const next = saved && arriving(saved, has[me], me, ++time);
    if (!next) return;
    has[me] = next.shared;
    if (!next.isJoined) return;
    sent++;
    send(me);
  }
  function edit(me: string, change: Edit): void {
    const next = applyEdit(has[me] ?? newShared(), change, ++time);
    has[me] = { ...next, members: [...new Set([...(next.members ?? []), me])] };
    if (records.shared()) send(me);
  }
  const add = (me: string, id: string) => edit(me, { type: "save-rule", rule: rule(id) });
  return { has, open, send, edit, add, sent: () => sent };
}

describe("two profiles that meet for the first time", () => {
  test.each([
    ["the one with four rules changed last", 200, 100],
    ["the one with ten rules changed last", 100, 200],
  ])("both end with all fourteen rules when %s", (_, homeAt, acmeAt) => {
    const { has, send, sent } = network({
      home: value({ rules: rules("h", 4), changedAt: homeAt }),
      acme: value({ rules: rules("a", 10), changedAt: acmeAt }),
    });
    const later = homeAt > acmeAt ? "home" : "acme";
    send(later);

    const all = [...rules("a", 10), ...rules("h", 4)].map(({ id }) => `${id}.example`);
    expect(sites(has.home)).toEqual(all);
    expect(sites(has.acme)).toEqual(all);
    // The later value, and the joined one once.
    expect(sent()).toBe(2);

    const before = structuredClone(has);
    send("home");
    send("acme");
    expect(has).toEqual(before);
  });

  test("leave no rule out when a third one joins", () => {
    const { has, send } = network({
      acme: value({ rules: rules("a", 2), changedAt: 100 }),
      home: value({ rules: rules("h", 2), changedAt: 200 }),
      freelance: value({ rules: rules("f", 2), changedAt: 300 }),
    });
    for (const name of ["home", "freelance", "acme"]) send(name);

    const all = ["a0", "a1", "f0", "f1", "h0", "h1"].map((id) => `${id}.example`);
    for (const name of ["acme", "home", "freelance"]) expect(sites(has[name])).toEqual(all);
  });
});

test("a rule deleted elsewhere stays deleted in a profile that only received the rules", () => {
  const { has, send } = network({
    acme: value({ rules: rules("a", 3), members: ["acme"] }),
    home: newShared(),
  });
  send("acme");
  expect(sites(has.home)).toEqual(["a0.example", "a1.example", "a2.example"]);

  has.acme = applyEdit(has.acme!, { type: "delete-rule", id: "a1" }, 500);
  send("acme");
  expect(sites(has.home)).toEqual(["a0.example", "a2.example"]);
  expect(sites(has.acme)).toEqual(["a0.example", "a2.example"]);
});

test("a rule changed elsewhere isn't kept twice after a first meeting", () => {
  const { has, send } = network({
    acme: value({ rules: rules("a", 2), changedAt: 100 }),
    home: value({ rules: rules("h", 1), changedAt: 200 }),
  });
  send("home");
  const changed = { type: "save-rule", rule: rule("a0", "new.example") } as const;
  has.home = applyEdit(has.home!, changed, 5000);
  send("home");

  expect(sites(has.acme)).toEqual(["a1.example", "h0.example", "new.example"]);
  expect(sites(has.home)).toEqual(["a1.example", "h0.example", "new.example"]);
});

test("rules received from a closed profile are kept when a new one brings its own", () => {
  const received = value({ rules: rules("a", 2), members: ["acme"] });
  const theirs = value({ rules: rules("f", 1), members: ["freelance"], changedAt: 200 });

  const next = arriving(copy(theirs), received, "home", 1000);

  expect(next?.isJoined).toBe(true);
  expect(sites(next?.shared)).toEqual(["a0.example", "a1.example", "f0.example"]);
});

describe("when a profile passes on an older copy of another's rules to a third", () => {
  /** Home has Acme's x and z, and joins them to Freelance's newer rules while Acme is closed. */
  function passedOn(whileHomeIsClosed: (acme: ReturnType<typeof apart>) => void) {
    const profiles = apart();
    const { open, add, has } = profiles;
    add("acme", "x");
    add("acme", "z");
    open("acme");
    open("home");
    whileHomeIsClosed(profiles);
    has.freelance = value({ rules: [rule("f")], changedAt: 5000 });
    open("freelance");
    open("home");
    return profiles;
  }
  function openAll({ has, open }: ReturnType<typeof apart>) {
    for (const name of ["acme", "freelance", "home"]) open(name);
    return Object.values(has).map(sites);
  }
  const everywhere = (...ids: string[]) => Array(3).fill(ids.map((id) => `${id}.example`));

  test("a rule added since is kept, no rule is doubled, and the sending ends", () => {
    const profiles = passedOn(({ add }) => add("acme", "y"));
    expect(sites(profiles.has.home)).toEqual(["f.example", "x.example", "z.example"]);

    expect(openAll(profiles)).toEqual(everywhere("f", "x", "y", "z"));

    const before = structuredClone(profiles.has);
    // Home joined, and then Acme.
    expect(profiles.sent()).toBe(2);
    openAll(profiles);
    expect(profiles.has).toEqual(before);
    expect(profiles.sent()).toBe(2);
  });

  test("a rule deleted after that stays deleted when its first profile opens", () => {
    const profiles = passedOn(() => {});
    profiles.open("freelance");
    profiles.edit("freelance", { type: "delete-rule", id: "x" });

    expect(openAll(profiles)).toEqual(everywhere("f", "z"));
  });

  test("a rule changed after that isn't doubled when its first profile opens", () => {
    const profiles = passedOn(() => {});
    const changed = rule("x", "new.example");
    profiles.edit("home", { type: "save-rule", rule: changed });

    expect(openAll(profiles)).toEqual(everywhere("f", "new", "z"));
  });
});

test.each([
  ["older", 99],
  ["the same", 100],
])("a value that is %s changes nothing", (_, changedAt) => {
  const mine = value({ rules: rules("h", 1), members: ["home"] });
  const theirs = changedAt === 100 ? mine : value({ changedAt, rules: rules("a", 1) });
  expect(arriving(copy(theirs), mine, "home", 1000)).toBeNull();
});

test.each<[string, unknown]>([
  ["nothing", null],
  ["text", "rules"],
  ["no rules", { changedAt: 500 }],
  ["a rule without conditions", { ...value({ changedAt: 500 }), rules: [{ id: "a" }] }],
  ["a color Layby doesn't have", { ...value({}), groups: [{ id: "g", name: "G", color: "grey" }] }],
])("a value that is or has %s is ignored", (_, raw) => {
  expect(arriving({ changedAt: 500, value: raw }, newShared(), "home", 1000)).toBeNull();
});

describe("sharing while some profiles still use version 1", () => {
  const choices = {
    closesUnused: false,
    closesDuplicates: false,
    otherLink: "home",
    snooze: { morning: 10, afternoon: 15, evening: 19, tonight: 21 },
  };

  test.each([false, true])(
    "keeps the new choices when a version 1 edit arrives (join: %s)",
    (join) => {
      const mine = value({ ...choices, rules: [rule("home")], members: ["home"] });
      const theirs = {
        changedAt: 200,
        rules: [rule("acme")],
        groups: [],
        order: ["other", "dormant"],
        dormantAfter: 12 * 3_600_000,
        closeAfter: null,
        linksJoinGroup: false,
        members: join ? ["acme"] : ["home", "acme"],
      };

      const next = arriving(copy(theirs), mine, "home", 1000);

      expect(next?.isJoined).toBe(true);
      expect(next!.shared.changedAt).toBeGreaterThan(200);
      expect(next?.shared).toMatchObject({ ...choices, closeAfter: null });
      expect(sites(next?.shared)).toEqual(
        join ? ["acme.example", "home.example"] : ["acme.example"],
      );
    },
  );

  test.each([
    ["the one that was on version 1", ["acme", "home"]],
    ["the other", ["home", "acme"]],
  ])("both keep a switched-off choice when %s opens first", (_, order) => {
    const { has, open, send } = apart();
    has.home = value({ ...choices, rules: [rule("x")], members: ["home", "acme"] });
    open("home");
    // Version 1 saves an edit without the new choices.
    has.acme = {
      ...has.home,
      closesUnused: undefined,
      closesDuplicates: undefined,
      otherLink: undefined,
      snooze: undefined,
      changedAt: 500,
    };
    send("acme");

    // The first one opens again, to get what the second sent back.
    for (const name of [...order, order[0]!]) open(name);

    expect(has.home).toMatchObject(choices);
    expect(has.acme).toMatchObject(choices);
  });

  test("a version 1 edit leaves open profiles with the same choices", () => {
    const { has, send } = network({
      home: value({ ...choices, members: ["home", "acme", "old"] }),
      acme: value({ ...choices, members: ["home", "acme", "old"] }),
      old: value({ changedAt: 200, members: ["home", "acme", "old"] }),
    });

    send("old");

    expect(has.home).toMatchObject(choices);
    expect(has.acme).toEqual(has.home);
  });

  test("an explicit reset reaches other profiles even if another field is absent", () => {
    const mine = value({ ...choices, members: ["home", "acme"] });
    const theirs = applyEdit(
      value({ ...choices, snooze: undefined, members: ["home", "acme"] }),
      {
        type: "batch",
        edits: [
          { type: "switches", closesUnused: true, closesDuplicates: true },
          { type: "other-link", profile: null },
        ],
      },
      200,
    );

    expect(arriving(copy(theirs), mine, "home", 1000)?.shared).toMatchObject({
      closesUnused: true,
      closesDuplicates: true,
      otherLink: null,
      snooze: choices.snooze,
    });
  });
});

describe("what a profile sends", () => {
  test("is nothing before its first edit", () => {
    expect(copyOf(newShared(), "home")).toBeNull();
  });

  test("says that rules made before sharing are its own", () => {
    const mine = value({ rules: rules("h", 1) });
    expect(copyOf(mine, "home")).toEqual({ changedAt: 100, value: { ...mine, members: ["home"] } });
  });

  test("doesn't claim rules that came from another profile", () => {
    const received = value({ rules: rules("a", 1), members: ["acme"] });
    expect(copyOf(received, "home")).toEqual({ changedAt: 100, value: received });
  });
});
