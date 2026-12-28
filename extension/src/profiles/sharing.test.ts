import { applyEdit, newShared, type Rule, type Shared } from "@layby/shared";
import type { SharedCopy } from "@layby/shared/protocol";
import { describe, expect, test } from "vite-plus/test";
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
