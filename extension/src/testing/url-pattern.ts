const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Chrome's match patterns, such as "https://*.acme.example/orders/*". */
export function matchesPattern(pattern: string, url: string): boolean {
  if (pattern === "<all_urls>") return /^(https?|file|ftp|chrome-extension):/.test(url);
  const parts = /^(\*|[a-z][a-z-]*):\/\/([^/]*)(\/.*)$/.exec(pattern);
  if (!parts) throw new Error(`Invalid url pattern '${pattern}'`);
  const [, scheme = "", host = "", path = ""] = parts;

  if (!URL.canParse(url)) return false;
  const address = new URL(url);
  const schemeMatches =
    scheme === "*" ? /^https?:$/.test(address.protocol) : address.protocol === `${scheme}:`;
  const [name = "", port = "*"] = host.split(":");
  const hostMatches =
    name === "*" ||
    address.hostname === name.replace(/^\*\./, "") ||
    (name.startsWith("*.") && address.hostname.endsWith(name.slice(1)));
  const portMatches = port === "*" || address.port === port;
  const pathMatches = new RegExp(`^${path.split("*").map(literally).join(".*")}$`, "s").test(
    address.pathname + address.search,
  );
  return schemeMatches && hostMatches && portMatches && pathMatches;
}
