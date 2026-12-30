import { LIMITS, type Settings, type Shared, SharedSchema } from "@layby/shared";
import * as v from "valibot";

export const FILE_NAME = "layby-settings.json";

export type Saved = { shared: Shared; ask: NonNullable<Settings["ask"]>; findable: boolean };

// A file can be edited by hand, and a limit of a few milliseconds would close every tab at once.
const isLimit = (ms: number | null | undefined) =>
  ms === undefined || ms === null || (LIMITS as readonly number[]).includes(ms);
const isHour = (hour: number) => Number.isInteger(hour) && hour >= 0 && hour <= 23;

const FileSchema = v.object({
  layby: v.literal(1),
  shared: v.pipe(
    SharedSchema,
    v.check(
      (shared) =>
        isLimit(shared.closeAfter) &&
        isLimit(shared.dormantAfter) &&
        shared.rules.every(({ then }) => isLimit(then.close)) &&
        Object.values(shared.snooze ?? {}).every(isHour),
    ),
  ),
  ask: v.picklist(["card", "icon", "never"]),
  findable: v.boolean(),
});

export function writeFile(settings: Pick<Settings, "shared" | "ask" | "findable">): string {
  const { members: _, copies: __, ...shared } = settings.shared;
  const file = {
    layby: 1,
    shared,
    ask: settings.ask ?? "card",
    findable: settings.findable ?? true,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Null when this isn't a file Layby saved. */
export function readFile(text: string): Saved | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const read = v.safeParse(FileSchema, data);
  if (!read.success) return null;
  const { layby: _, ...saved } = read.output;
  return saved;
}
