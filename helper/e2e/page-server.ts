import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type PageServer = { address(path: string): string; close(): Promise<void> };

/** Has no title until two seconds after it loads. */
const LATE = `<!doctype html><script>
  addEventListener("load", () => setTimeout(() => (document.title = "Acme quarterly"), 2000));
</script>`;

/** Small titled pages for the test browser, each with a link to /clicked. Only /late differs. */
export async function servePages(): Promise<PageServer> {
  const server = createServer((request, response) => {
    const title = `Acme ${request.url?.replace(/[^a-z]/g, "")}`;
    response.setHeader("content-type", "text/html; charset=utf-8");
    if (request.url === "/late") {
      response.end(LATE);
      return;
    }
    response.end(`<!doctype html><title>${title}</title><a href="/clicked">Next page</a>`);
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
