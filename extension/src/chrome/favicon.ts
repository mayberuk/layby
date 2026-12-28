/** Chrome's own copy of the page's icon, so nothing is requested over the network. */
export function faviconUrl(url: string): string {
  const icon = new URL(chrome.runtime.getURL("/_favicon/"));
  icon.searchParams.set("pageUrl", url);
  icon.searchParams.set("size", "32");
  return icon.href;
}
