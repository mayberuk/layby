import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NameSchema } from "@layby/shared/protocol";
import * as v from "valibot";

const LocalStateSchema = v.object({
  profile: v.object({ info_cache: v.record(v.string(), v.unknown()) }),
});
const EntrySchema = v.object({ name: NameSchema });

export function readProfileName(browserFolder: string, profileFolder: string): string | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(browserFolder, "Local State"), "utf8"));
    const cache = v.parse(LocalStateSchema, raw).profile.info_cache;
    return v.parse(EntrySchema, cache[profileFolder]).name;
  } catch {
    return null;
  }
}
