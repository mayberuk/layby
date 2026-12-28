// One save at a time, or two pages committing together would overwrite each other.
let saving = Promise.resolve();

chrome.webNavigation.onCommitted.addListener((page) => {
  if (page.frameId !== 0) return;
  const { url, transitionType, transitionQualifiers } = page;
  saving = saving
    .then(async () => {
      const { pages = [] } = await chrome.storage.local.get("pages");
      pages.push({ url, transitionType, transitionQualifiers });
      await chrome.storage.local.set({ pages });
    })
    .catch(console.error);
});
