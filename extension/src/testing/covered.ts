export function refuse(what: string): never {
  throw new Error(`The pretend Chrome doesn't cover ${what}. Add it, with a check beside it.`);
}

function uncovered(path: string): unknown {
  return new Proxy(function () {}, {
    get: (_, key) => (typeof key === "symbol" ? undefined : uncovered(`${path}.${key}`)),
    apply: () => refuse(path),
  });
}

/** Anything missing from `parts` can be looked up, but throws its full name when it's called. */
export function covered<Parts extends object>(path: string, parts: Parts): Parts {
  return new Proxy(parts, {
    get: (target, key) =>
      typeof key === "symbol" || key in target
        ? (Reflect.get(target, key) as unknown)
        : uncovered(`${path}.${key}`),
  });
}

/** Refuses an option the pretend Chrome would otherwise ignore without saying so. */
export function onlyOptions(call: string, options: object, known: string[]): void {
  for (const [name, value] of Object.entries(options)) {
    if (value !== undefined && !known.includes(name)) refuse(`${call} with ${name}`);
  }
}
