import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isNewer, merged, type SharedCopy, SharedCopySchema } from "@layby/shared/protocol";
import * as v from "valibot";

const FolderName = v.pipe(
  v.string(),
  v.check((name) => !["", ".", ".."].includes(name) && !name.includes("/")),
);

// The id is a file name, so nothing but a UUID gets through.
const SavedSchema = v.object({
  id: v.pipe(v.string(), v.uuid()),
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(100)),
  folder: v.nullable(FolderName),
  lookup: v.optional(v.picklist(["folder", "name"])),
});

export type Saved = v.InferOutput<typeof SavedSchema>;
export type Records = {
  profiles(): Saved[];
  /** A null folder keeps the one saved before. */
  save(profile: Saved): void;
  shared(): SharedCopy | null;
  /** Kept only when newer than what is there. */
  saveShared(shared: SharedCopy): void;
};

function read<Schema extends v.GenericSchema>(
  file: string,
  schema: Schema,
): v.InferOutput<Schema> | null {
  try {
    const parsed = v.safeParse(schema, JSON.parse(readFileSync(file, "utf8")));
    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
}

// Renamed into place, so a reader never sees half a file. Each process has its own temporary name.
function write(file: string, value: unknown) {
  const temporary = `${file}.${process.pid}.new`;
  rmSync(temporary, { force: true });
  writeFileSync(temporary, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  renameSync(temporary, file);
}

// mkdir leaves the mode of a folder that already exists.
function privateFolder(folder: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  chmodSync(folder, 0o700);
}

const profileFile = (browserFolder: string, id: string) =>
  join(browserFolder, "Layby", "v1", "profiles", `${id}.json`);

export function readSavedProfile(browserFolder: string, id: string): Saved | null {
  const saved = read(profileFile(browserFolder, id), SavedSchema);
  return saved?.id === id ? saved : null;
}

export function readSavedProfiles(browserFolder: string): Saved[] {
  const folder = join(browserFolder, "Layby", "v1", "profiles");
  try {
    return readdirSync(folder)
      .filter((file) => file.endsWith(".json"))
      .flatMap((file) => readSavedProfile(browserFolder, file.slice(0, -".json".length)) ?? []);
  } catch {
    return [];
  }
}

export function forgetUnlocated(browserFolder: string, id: string): void {
  if (readSavedProfile(browserFolder, id)?.folder !== null) return;
  try {
    rmSync(profileFile(browserFolder, id), { force: true });
  } catch {
    // A stale entry in a read-only folder must not block the verified profile.
  }
}

export function openRecords(browserFolder: string): Records {
  const layby = join(browserFolder, "Layby");
  const version = join(layby, "v1");
  const profilesFolder = join(version, "profiles");
  for (const folder of [layby, version, profilesFolder]) privateFolder(folder);

  const fileOf = (id: string) => profileFile(browserFolder, id);
  const profiles = () => readSavedProfiles(browserFolder);
  // One file for each version, so that two helpers saving at once can't replace a newer one.
  const versions = (): { file: string; copy: SharedCopy }[] => {
    const found = readdirSync(version)
      .filter((file) => file.startsWith("shared-") && file.endsWith(".json"))
      .map((file) => ({ file, copy: read(join(version, file), SharedCopySchema) }));
    // One that vanished was replaced by a newer one, which this listing may have missed.
    if (found.some(({ file, copy }) => !copy && !existsSync(join(version, file))))
      return versions();
    return found.flatMap(({ file, copy }) => (copy ? [{ file, copy }] : []));
  };
  const shared = () =>
    versions().reduce<SharedCopy | null>(
      (newest, { copy }) => (isNewer(copy, newest) ? copy : newest),
      null,
    );

  return {
    profiles,
    shared,
    save(profile) {
      const saved = v.parse(SavedSchema, profile);
      const { id, folder } = saved;
      write(fileOf(id), {
        ...saved,
        folder: folder ?? readSavedProfile(browserFolder, id)?.folder ?? null,
      });
      if (folder === null) return;
      for (const other of profiles()) {
        if (other.id !== id && other.folder === folder) rmSync(fileOf(other.id), { force: true });
      }
    },
    saveShared(offered) {
      const mine = shared();
      const copy = merged(offered, mine);
      if (!isNewer(copy, mine)) return;
      write(join(version, `shared-${copy.changedAt}.json`), copy);
      for (const old of versions()) {
        if (old.copy.changedAt < copy.changedAt) rmSync(join(version, old.file), { force: true });
      }
    },
  };
}
