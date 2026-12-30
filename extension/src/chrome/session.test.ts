import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { type Changed, onChanged } from "./changes";
import { loadProfiles, type ProfilesView, saveProfiles } from "./session";

let pretend: PretendChrome;
beforeEach(() => void (pretend = pretendChrome()));
afterEach(() => pretend.remove());

const view: ProfilesView = { helper: "here", others: [{ id: "p2", name: "Home", here: false }] };

test("profiles never saved are still being connected to", async () => {
  expect(await loadProfiles()).toEqual({ helper: "connecting", others: [] });
});

test("saved profiles come back, and pages hear of it", async () => {
  const heard: Changed[] = [];
  const stop = onChanged((changed) => heard.push(changed));
  await saveProfiles(view);
  await pretend.settle();
  stop();

  expect(await loadProfiles()).toEqual(view);
  expect(heard).toEqual(["profiles"]);
});

test("what the helper says about itself comes back with the profiles", async () => {
  const known: ProfilesView = { ...view, version: "2.0.0", can: ["search"] };
  await saveProfiles(known);
  await pretend.settle();

  expect(await loadProfiles()).toEqual(known);
});
