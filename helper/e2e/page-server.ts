import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type PageServer = { address(path: string): string; close(): Promise<void> };

const LONG: Record<string, string> = {
  "/report":
    "Acme quarterly report: revenue, churn and pipeline review for every region (final draft v3)",
  "/notes":
    "Home renovation notes: kitchen tiles, paint colours and the quotes we still need to compare",
};

/** Small titled pages for the test browser, each with a link to /clicked. */
export async function servePages(): Promise<PageServer> {
  const server = createServer((request, response) => {
    const title = LONG[request.url ?? ""] ?? `Acme ${request.url?.replace(/[^a-z]/g, "")}`;
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(
      `<!doctype html><meta name="color-scheme" content="light dark"><title>${title}</title>` +
        `<body style="font: 16px system-ui; margin: 48px; max-width: 640px"><h1>${title}</h1>` +
        `<p>A made-up page.</p><a href="/clicked">Next page</a>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    address: (path) => `http://127.0.0.1:${port}${path}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
