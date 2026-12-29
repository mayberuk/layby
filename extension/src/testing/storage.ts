import type { Wire } from "./wire";

type Items = Record<string, unknown>;

/** Chrome keeps plain values only. A Date becomes {}, and a field it can't hold is dropped. */
function asKept(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => asKept(item) ?? null);
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "function") return {};
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .map(([name, item]) => [name, asKept(item)] as const)
      .filter(([, item]) => item !== undefined),
  );
}

export function createStorage(wire: Wire) {
  let kept: Items = {};

  function get(wanted?: string | string[] | Items | null): Items {
    if (wanted === undefined || wanted === null) return structuredClone(kept);
    if (typeof wanted === "string") return get([wanted]);
    const names = Array.isArray(wanted) ? wanted : Object.keys(wanted);
    const found = names.filter((name) => Object.hasOwn(kept, name));
    return structuredClone({
      ...(Array.isArray(wanted) ? {} : wanted),
      ...Object.fromEntries(found.map((name) => [name, kept[name]])),
    });
  }

  return {
    has: (name: string) => Object.hasOwn(kept, name),
    empty: () => void (kept = {}),
    api: {
      get: (wanted?: string | string[] | Items | null) =>
        wire.request("storage.get", () => get(wanted)),
      set: (items: Items) =>
        wire.request("storage.set", () => void Object.assign(kept, asKept(items))),
      remove: (names: string | string[]) =>
        wire.request("storage.remove", () => {
          for (const name of [names].flat()) delete kept[name];
        }),
    },
  };
}
