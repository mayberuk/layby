// Stands in for Layby, doing only its half of saying hello and opening addresses.
const messages = [];
const asked = new Map();
const expected = new Map();
let port;

// Without these, a profile that is opened again never starts this code.
chrome.runtime.onStartup.addListener(() => {});
chrome.runtime.onInstalled.addListener(() => {});
chrome.tabs.onCreated.addListener(arrived);
// A new tab can have no address yet when it is created.
chrome.tabs.onUpdated.addListener((tabId, change, tab) => arrived(tab));

const connected = connect();

async function connect() {
  const mark = crypto.randomUUID();
  await chrome.storage.local.set({ "helper.mark": mark });
  let { profile, shared = null } = await chrome.storage.local.get(["profile", "shared"]);
  if (!profile) {
    const id = crypto.randomUUID();
    profile = { id, name: `Acme ${id.slice(0, 8)}` };
    await chrome.storage.local.set({ profile });
  }
  port = chrome.runtime.connectNative("layby.helper");
  port.onMessage.addListener((message) => void receive(message));
  // Listed with the messages, so a test can wait for either.
  port.onDisconnect.addListener(() => {
    messages.push({ type: "disconnected", why: chrome.runtime.lastError?.message });
  });
  port.postMessage({ type: "hello", protocol: 1, profile, mark, shared });
}

async function receive(message) {
  messages.push(message);
  if (message.shared) await chrome.storage.local.set({ shared: message.shared });
  if (message.type === "welcome") for (const item of message.expect) await expectTab(item);
  if (message.type === "expect") await expectTab(message);
  if (message.type === "open") await open(message);
  if (message.type === "answer") asked.get(message.requestId)?.(message);
}

function answer(requestId, result) {
  port.postMessage({ type: "answer", requestId, result });
}

async function open({ requestId, url }) {
  try {
    let tab;
    try {
      tab = await chrome.tabs.create({ url });
    } catch {
      // There is no window to put a tab in.
      [tab] = (await chrome.windows.create({ url })).tabs;
    }
    await chrome.tabs.get(tab.id);
    answer(requestId, "done");
  } catch {
    answer(requestId, "refused");
  }
}

function arrived(tab) {
  for (const [requestId, url] of expected) {
    if (tab.pendingUrl !== url && tab.url !== url) continue;
    expected.delete(requestId);
    answer(requestId, "done");
  }
}

async function expectTab({ requestId, url }) {
  expected.set(requestId, url);
  for (const tab of await chrome.tabs.query({})) arrived(tab);
}

Object.assign(globalThis, {
  async ask(to, url) {
    await connected;
    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      asked.set(requestId, resolve);
      port.postMessage({ type: "open", requestId, to, url });
    });
  },
  async share(shared) {
    await connected;
    await chrome.storage.local.set({ shared });
    port.postMessage({ type: "share", shared });
  },
  received: () => messages,
  async tabs() {
    return (await chrome.tabs.query({})).map((tab) => tab.pendingUrl || tab.url);
  },
  async closeWindows() {
    const windows = await chrome.windows.getAll();
    await Promise.all(windows.map((window) => chrome.windows.remove(window.id)));
  },
});
