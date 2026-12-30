export type ChromeCheck = {
  name: string;
  /** Uses only the global `chrome`, because it's sent to a real page as text. */
  run: () => Promise<unknown>;
  /** Written by hand from Chrome's documentation, or from what Chromium 161 did. */
  expected: unknown;
};

/** One list, run against both real Chromium and the pretend Chrome. */
export const chromeChecks: ChromeCheck[] = [
  {
    name: "the manifest gives Layby's version",
    run: async () => chrome.runtime.getManifest().version,
    expected: "2.0.0",
  },
  {
    name: "web access starts off and both permission events accept listeners",
    run: async () => {
      const changed = () => {};
      const events = [
        chrome.permissions.onAdded,
        chrome.permissions.onRemoved,
        chrome.runtime.onInstalled,
      ];
      const listening = events.map((event) => {
        event.addListener(changed);
        const before = event.hasListener(changed);
        event.removeListener(changed);
        return [before, event.hasListener(changed)];
      });
      const access = await chrome.permissions.contains({ origins: ["http://*/*", "https://*/*"] });
      return { access, listening };
    },
    expected: {
      access: false,
      listening: [
        [true, false],
        [true, false],
        [true, false],
      ],
    },
  },
  {
    name: "a loaded page has a main frame and no message receiver before injection",
    run: async () => {
      const url = "data:text/html,Acme";
      const { id } = await chrome.tabs.create({ url, active: false });
      const tabId = id!;
      try {
        await new Promise<void>((resolve, reject) => {
          function loaded(id: number, change: { status?: string }) {
            if (id !== tabId || change.status !== "complete") return;
            chrome.tabs.onUpdated.removeListener(loaded);
            resolve();
          }
          chrome.tabs.onUpdated.addListener(loaded);
          void chrome.tabs.get(tabId).then((tab) => loaded(tabId, tab), reject);
        });
        const frames = await chrome.webNavigation.getAllFrames({ tabId });
        const sent = await chrome.tabs
          .sendMessage(tabId, { kind: "open-already", key: "orders" })
          .then(
            () => "sent",
            (error: Error) => error.message,
          );
        return { frames: frames?.map((frame) => [frame.frameId, frame.url === url]), sent };
      } finally {
        await chrome.tabs.remove(tabId);
      }
    },
    expected: {
      frames: [[0, true]],
      sent: "Could not establish connection. Receiving end does not exist.",
    },
  },
  {
    name: "Chrome's own pages refuse script injection",
    run: async () => {
      const { id } = await chrome.tabs.create({ url: "chrome://version/", active: false });
      const tabId = id!;
      try {
        await new Promise<void>((resolve, reject) => {
          function loaded(id: number, change: { status?: string }) {
            if (id !== tabId || change.status !== "complete") return;
            chrome.tabs.onUpdated.removeListener(loaded);
            resolve();
          }
          chrome.tabs.onUpdated.addListener(loaded);
          void chrome.tabs.get(tabId).then((tab) => loaded(tabId, tab), reject);
        });
        return await chrome.scripting
          .executeScript({ target: { tabId, allFrames: true }, func: () => false })
          .then(
            () => "injected",
            (error: Error) => error.message,
          );
      } finally {
        await chrome.tabs.remove(tabId);
      }
    },
    expected: "Cannot access a chrome:// URL",
  },
  {
    name: "leaving out the tab's badge text restores the global badge",
    run: async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const tabId = tab!.id!;
      await chrome.action.setBadgeText({ text: "3" });
      await chrome.action.setBadgeText({ tabId, text: "•" });
      const marked = [
        await chrome.action.getBadgeText({ tabId }),
        await chrome.action.getBadgeText({}),
      ];
      await chrome.action.setBadgeText({ tabId });
      const after = await chrome.action.getBadgeText({ tabId });
      await chrome.action.setBadgeText({ text: "" });
      return { marked, after };
    },
    expected: { marked: ["•", "3"], after: "3" },
  },
  {
    name: "a new tab gives its address as pendingUrl first, then as url",
    run: async () => {
      const address = chrome.runtime.getURL("icon/16.png?new");
      const created = new Promise<chrome.tabs.Tab>((resolve) => {
        chrome.tabs.onCreated.addListener(function heard(tab) {
          chrome.tabs.onCreated.removeListener(heard);
          resolve(tab);
        });
      });
      const loaded = new Promise<number>((resolve) => {
        chrome.tabs.onUpdated.addListener(function heard(id, change) {
          if (change.status !== "complete") return;
          chrome.tabs.onUpdated.removeListener(heard);
          resolve(id);
        });
      });
      const answered = await chrome.tabs.create({ url: address, active: false });
      const first = [await created, answered].map((tab) => [
        tab.url,
        tab.pendingUrl === address,
        tab.status,
      ]);
      const later = await chrome.tabs.get(await loaded);
      await chrome.tabs.remove(later.id!);
      return { first, later: [later.url === address, later.pendingUrl ?? "none", later.status] };
    },
    expected: {
      first: [
        ["", true, "loading"],
        ["", true, "loading"],
      ],
      later: [true, "none", "complete"],
    },
  },
  {
    name: "a javascript: address is refused, and no tab opens",
    run: async () => {
      const before = await chrome.tabs.query({});
      const refused = await chrome.tabs.create({ url: "javascript:void 0" }).then(
        () => false,
        () => true,
      );
      const after = await chrome.tabs.query({});
      return { refused, opened: after.length - before.length };
    },
    expected: { refused: true, opened: 0 },
  },
  {
    name: "a tab opened behind goes last and leaves the current tab in front",
    run: async () => {
      const before = await chrome.tabs.query({ currentWindow: true });
      const tab = await chrome.tabs.create({
        url: chrome.runtime.getURL("icon/16.png"),
        active: false,
      });
      const after = await chrome.tabs.query({ currentWindow: true });
      await chrome.tabs.remove(tab.id!);
      const front = (tabs: chrome.tabs.Tab[]) => tabs.find((each) => each.active)?.id;
      return {
        places: tab.index - before.length,
        active: tab.active,
        frontUnchanged: front(before) === front(after),
      };
    },
    expected: { places: 0, active: false, frontUnchanged: true },
  },
  {
    name: "Chrome records the opener of a copy opened in front",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const opener = await chrome.tabs.create({ url, active: false });
      const copy = await chrome.tabs.create({
        url,
        windowId: opener.windowId,
        openerTabId: opener.id,
        active: true,
      });
      const opened = await chrome.tabs.get(copy.id!);
      await chrome.tabs.remove([copy.id!, opener.id!]);
      return { fromOpener: opened.openerTabId === opener.id, active: opened.active };
    },
    expected: { fromOpener: true, active: true },
  },
  {
    name: "pinning a grouped tab takes it out of its group and puts it first",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const a = await chrome.tabs.create({ url, active: false });
      const b = await chrome.tabs.create({ url, active: false });
      await chrome.tabs.group({ tabIds: [a.id!, b.id!] });
      const heard: unknown[] = [];
      const updated = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
        if (id !== b.id) return;
        if (change.pinned !== undefined) heard.push(["pinned", change.pinned]);
        if (change.groupId !== undefined) heard.push(["group", change.groupId]);
      };
      chrome.tabs.onUpdated.addListener(updated);
      const moved = new Promise<number>((resolve) => {
        chrome.tabs.onMoved.addListener(function move(_, { toIndex }) {
          chrome.tabs.onMoved.removeListener(move);
          resolve(toIndex);
        });
      });
      const pinned = await chrome.tabs.update(b.id!, { pinned: true });
      heard.push(["moved to", await moved]);
      chrome.tabs.onUpdated.removeListener(updated);
      const left = await chrome.tabs.get(a.id!);
      await chrome.tabs.remove([a.id!, b.id!]);
      return {
        pinned: [pinned?.pinned, pinned?.index, pinned?.groupId],
        otherStillGrouped: left.groupId !== -1,
        heard,
      };
    },
    expected: {
      pinned: [true, 0, -1],
      otherStillGrouped: true,
      heard: [
        ["pinned", true],
        ["group", -1],
        ["moved to", 0],
      ],
    },
  },
  {
    name: "grouping a pinned tab unpins it, and puts it after those still pinned",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const tab = await chrome.tabs.create({ url, active: false, pinned: true });
      const other = await chrome.tabs.create({ url, active: false, pinned: true });
      const groupId = await chrome.tabs.group({ tabIds: tab.id! });
      const after = await chrome.tabs.get(tab.id!);
      await chrome.tabs.remove([tab.id!, other.id!]);
      return {
        before: [tab.pinned, tab.index],
        after: [after.pinned, after.index],
        grouped: after.groupId === groupId,
      };
    },
    expected: { before: [true, 0], after: [false, 1], grouped: true },
  },
  {
    name: "a pinned tab goes back to the middle of its group by unpin, group, then move",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const a = await chrome.tabs.create({ url, active: false });
      const b = await chrome.tabs.create({ url, active: false });
      const c = await chrome.tabs.create({ url, active: false });
      const ids = [a.id!, b.id!, c.id!];
      const groupId = await chrome.tabs.group({ tabIds: [a.id!, b.id!, c.id!] });
      await chrome.tabs.update(b.id!, { pinned: true });

      await chrome.tabs.update(b.id!, { pinned: false });
      await chrome.tabs.group({ tabIds: b.id!, groupId });
      const joinedAt = ids.indexOf(
        (await chrome.tabs.query({ currentWindow: true })).filter((tab) =>
          ids.includes(tab.id!),
        )[0]!.id!,
      );
      await chrome.tabs.move(b.id!, { index: b.index });
      const back = (await chrome.tabs.query({ currentWindow: true })).filter((tab) =>
        ids.includes(tab.id!),
      );
      await chrome.tabs.remove([a.id!, b.id!, c.id!]);
      return {
        joinedAt,
        order: back.map((tab) => ids.indexOf(tab.id!)),
        sameGroup: back.every((tab) => tab.groupId === groupId),
        samePlace: back.map((tab) => tab.index - a.index),
      };
    },
    // An unpinned tab comes from the left, so it joins at the group's left end.
    expected: { joinedAt: 1, order: [0, 1, 2], sameGroup: true, samePlace: [0, 1, 2] },
  },
  {
    name: "a tab can't move in front of a pinned one, or past the end",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const pinned = await chrome.tabs.create({ url, active: false, pinned: true });
      const tab = await chrome.tabs.create({ url, active: false });
      const first = await chrome.tabs.move(tab.id!, { index: 0 });
      const { length } = await chrome.tabs.query({ currentWindow: true });
      const last = await chrome.tabs.move(tab.id!, { index: length + 5 });
      await chrome.tabs.move(tab.id!, { index: 1 });
      const end = await chrome.tabs.move(tab.id!, { index: -1 });
      await chrome.tabs.remove([pinned.id!, tab.id!]);
      return { first: first.index, last: last.index - length, end: end.index - length };
    },
    expected: { first: 1, last: -1, end: -1 },
  },
  {
    name: "a tab moved between two of a group joins it, and one moved away leaves it",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const free = await chrome.tabs.create({ url, active: false });
      const a = await chrome.tabs.create({ url, active: false });
      const b = await chrome.tabs.create({ url, active: false });
      const groupId = await chrome.tabs.group({ tabIds: [a.id!, b.id!] });
      const inside = await chrome.tabs.move(free.id!, { index: a.index });
      const outside = await chrome.tabs.move(free.id!, { index: 0 });
      await chrome.tabs.remove([free.id!, a.id!, b.id!]);
      return { inside: inside.groupId === groupId, outside: outside.groupId };
    },
    expected: { inside: true, outside: -1 },
  },
  {
    name: "a grouped tab moved between two of another group joins it, and can be put back",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const a = await chrome.tabs.create({ url, active: false });
      const b = await chrome.tabs.create({ url, active: false });
      const c = await chrome.tabs.create({ url, active: false });
      const d = await chrome.tabs.create({ url, active: false });
      const own = await chrome.tabs.group({ tabIds: [a.id!, b.id!] });
      const other = await chrome.tabs.group({ tabIds: [c.id!, d.id!] });
      const moved = await chrome.tabs.move(b.id!, { index: c.index });
      await chrome.tabs.group({ tabIds: b.id!, groupId: own });
      const after = await Promise.all([a, b, c, d].map((tab) => chrome.tabs.get(tab.id!)));
      await chrome.tabs.remove([a.id!, b.id!, c.id!, d.id!]);
      return {
        joined: moved.groupId === other,
        back: after.map((tab) => [own, other].indexOf(tab.groupId)),
      };
    },
    expected: { joined: true, back: [0, 0, 1, 1] },
  },
  {
    name: "closing a grouped tab says it left the group, then that it's gone",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const a = await chrome.tabs.create({ url, active: false });
      const b = await chrome.tabs.create({ url, active: false });
      await chrome.tabs.group({ tabIds: [a.id!, b.id!] });
      const heard: unknown[] = [];
      const updated = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
        if (id === a.id && change.groupId !== undefined) heard.push(["group", change.groupId]);
      };
      chrome.tabs.onUpdated.addListener(updated);
      const removed = new Promise<void>((resolve) => {
        chrome.tabs.onRemoved.addListener(function gone(id, { isWindowClosing }) {
          chrome.tabs.onRemoved.removeListener(gone);
          heard.push(["removed", id === a.id, isWindowClosing]);
          resolve();
        });
      });
      await chrome.tabs.remove(a.id!);
      await removed;
      chrome.tabs.onUpdated.removeListener(updated);
      const left = await chrome.tabs.query({ currentWindow: true });
      await chrome.tabs.remove(b.id!);
      return { heard, left: [a, b].map(({ id }) => left.some((tab) => tab.id === id)) };
    },
    expected: {
      heard: [
        ["group", -1],
        ["removed", true, false],
      ],
      left: [false, true],
    },
  },
  {
    name: "every call names a missing tab in the same words",
    run: async () => {
      const tab = await chrome.tabs.create({
        url: chrome.runtime.getURL("icon/16.png"),
        active: false,
      });
      const id = tab.id!;
      await chrome.tabs.remove(id);
      const refusal = async (call: Promise<unknown>) => {
        try {
          await call;
          return "no error";
        } catch (error) {
          return (error as Error).message.replace(String(id), "N");
        }
      };
      return {
        get: await refusal(chrome.tabs.get(id)),
        remove: await refusal(chrome.tabs.remove(id)),
        pin: await refusal(chrome.tabs.update(id, { pinned: true })),
        activate: await refusal(chrome.tabs.update(id, { active: true })),
        move: await refusal(chrome.tabs.move(id, { index: 0 })),
        group: await refusal(chrome.tabs.group({ tabIds: id })),
        ungroup: await refusal(chrome.tabs.ungroup(id)),
      };
    },
    expected: {
      get: "No tab with id: N.",
      remove: "No tab with id: N.",
      pin: "No tab with id: N.",
      activate: "No tab with id: N.",
      move: "No tab with id: N.",
      group: "No tab with id: N.",
      ungroup: "No tab with id: N.",
    },
  },
  {
    name: "a missing window and an impossible address are refused",
    run: async () => {
      const refusal = async (call: Promise<unknown>) => {
        try {
          await call;
          return "no error";
        } catch (error) {
          return (error as Error).message;
        }
      };
      const url = chrome.runtime.getURL("icon/16.png");
      return {
        create: await refusal(chrome.tabs.create({ url, windowId: 7 })),
        focus: await refusal(chrome.windows.update(7, { focused: true })),
        query: await chrome.tabs.query({ windowId: 7 }),
        address: await refusal(chrome.tabs.create({ url: "http://" })),
      };
    },
    expected: {
      create: "No window with id: 7.",
      focus: "No window with id: 7.",
      query: [],
      address: 'Invalid url: "http://".',
    },
  },
  {
    name: "a group can be named, found and coloured, and goes when its last tab leaves",
    run: async () => {
      const tab = await chrome.tabs.create({
        url: chrome.runtime.getURL("icon/16.png"),
        active: false,
      });
      const groupId = await chrome.tabs.group({ tabIds: tab.id! });
      const updated = await chrome.tabGroups.update(groupId, {
        title: "Orders",
        color: "green",
        collapsed: true,
      });
      const found = await chrome.tabGroups.query({ title: "Orders" });
      const got = await chrome.tabGroups.get(groupId);

      const removed = new Promise<boolean>((resolve) => {
        chrome.tabGroups.onRemoved.addListener(function gone(group) {
          chrome.tabGroups.onRemoved.removeListener(gone);
          resolve(group.id === groupId);
        });
      });
      await chrome.tabs.ungroup(tab.id!);
      const toldGone = await removed;
      const after = await chrome.tabGroups.query({ title: "Orders" });
      let refusal = "no error";
      try {
        await chrome.tabGroups.get(groupId);
      } catch (error) {
        refusal = (error as Error).message.replace(String(groupId), "N");
      }
      await chrome.tabs.remove(tab.id!);
      return {
        updated: [updated?.title, updated?.color, updated?.collapsed],
        got: [got.title, got.color, got.collapsed],
        found: found.map((group) => group.id === groupId),
        toldGone,
        after,
        refusal,
      };
    },
    expected: {
      updated: ["Orders", "green", true],
      got: ["Orders", "green", true],
      found: [true],
      toldGone: true,
      after: [],
      refusal: "No group with id: N.",
    },
  },
  {
    name: "a tab leaves a group by its nearer end, and a new group starts past the old one",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const ids: number[] = [];
      for (let count = 0; count < 4; count++) {
        ids.push((await chrome.tabs.create({ url, active: false })).id!);
      }
      const [a, b, c, d] = ids as [number, number, number, number];
      const order = async () =>
        (await chrome.tabs.query({ currentWindow: true }))
          .map((tab) => ids.indexOf(tab.id!))
          .filter((place) => place !== -1);
      await chrome.tabs.group({ tabIds: [a, b, c, d] });
      await chrome.tabs.ungroup(b);
      const secondOfFour = await order();
      await chrome.tabs.ungroup(c);
      const middleOfThree = await order();
      await chrome.tabs.group({ tabIds: [a, b, c, d] });
      await chrome.tabs.group({ tabIds: a });
      const newGroup = await order();
      await chrome.tabs.remove([a, b, c, d]);
      return { secondOfFour, middleOfThree, newGroup };
    },
    expected: {
      secondOfFour: [1, 0, 2, 3],
      middleOfThree: [1, 0, 3, 2],
      newGroup: [1, 3, 2, 0],
    },
  },
  {
    name: "a collapsed group is passed over, and opens when its tab comes to the front",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const [before] = await chrome.tabs.query({ active: true, currentWindow: true });
      const plain = await chrome.tabs.create({ url, active: false });
      const hidden = await chrome.tabs.create({ url, active: false });
      const groupId = await chrome.tabs.group({ tabIds: hidden.id! });
      const isCollapsed = async () => (await chrome.tabGroups.get(groupId)).collapsed;
      const collapse = () => chrome.tabGroups.update(groupId, { collapsed: true });

      await collapse();
      const front = await chrome.tabs.create({ url });
      await chrome.tabs.remove(front.id!);
      const next = (await chrome.tabs.get(plain.id!)).active;
      const stillCollapsed = await isCollapsed();
      await chrome.tabs.update(hidden.id!, { active: true });
      const afterGoingToIt = await isCollapsed();

      await chrome.tabs.update(plain.id!, { active: true });
      await collapse();
      await chrome.tabs.group({ tabIds: plain.id!, groupId });
      const afterJoining = await isCollapsed();
      await chrome.tabs.update(before!.id!, { active: true });
      await chrome.tabs.remove([plain.id!, hidden.id!]);
      return { next, stillCollapsed, afterGoingToIt, afterJoining };
    },
    expected: { next: true, stillCollapsed: true, afterGoingToIt: false, afterJoining: false },
  },
  {
    name: "tabs can be found by normal windows and by address",
    run: async () => {
      const tab = await chrome.tabs.create({
        url: chrome.runtime.getURL("icon/16.png?find"),
        active: false,
      });
      const loading = await chrome.tabs.query({ url: chrome.runtime.getURL("icon/16.png?find") });
      await new Promise<void>((resolve) => {
        const look = async () => {
          if ((await chrome.tabs.get(tab.id!)).status === "complete") resolve();
          else setTimeout(() => void look(), 0);
        };
        void look();
      });
      const has = async (wanted: chrome.tabs.QueryInfo) =>
        (await chrome.tabs.query(wanted)).some((each) => each.id === tab.id);
      const found = {
        whileLoading: loading.map((each) => each.id === tab.id),
        normal: await has({ windowType: "normal" }),
        popup: await has({ windowType: "popup" }),
        thisWindow: await has({ windowId: tab.windowId }),
        folder: await has({ url: "chrome-extension://*/icon/*" }),
        exact: await has({ url: chrome.runtime.getURL("icon/16.png?find") }),
        otherFolder: await has({ url: ["chrome-extension://*/other/*"] }),
        web: await has({ url: "*://*/*" }),
        any: await has({ url: "<all_urls>" }),
      };
      await chrome.tabs.remove(tab.id!);
      return found;
    },
    expected: {
      whileLoading: [true],
      normal: true,
      popup: false,
      thisWindow: true,
      folder: true,
      exact: true,
      otherFolder: false,
      web: false,
      any: true,
    },
  },
  {
    name: "one tab is in front, and another takes its place when it closes",
    run: async () => {
      const front = async () => await chrome.tabs.query({ active: true, currentWindow: true });
      const [before] = await front();
      const heard: number[] = [];
      const activated = ({ tabId }: { tabId: number }) => void heard.push(tabId);
      chrome.tabs.onActivated.addListener(activated);

      const tab = await chrome.tabs.create({ url: chrome.runtime.getURL("icon/16.png") });
      const during = await front();
      await chrome.tabs.update(before!.id!, { active: true });
      const back = await front();
      await chrome.tabs.update(tab.id!, { active: true });
      await chrome.tabs.remove(tab.id!);
      const after = await front();
      await chrome.tabs.update(before!.id!, { active: true });
      chrome.tabs.onActivated.removeListener(activated);
      return {
        during: during.map((each) => each.id === tab.id),
        back: back.map((each) => each.id === before!.id),
        after: after.map((each) => each.id !== tab.id),
        heard: heard.slice(0, 3).map((id) => (id === tab.id ? "new" : "old")),
      };
    },
    expected: { during: [true], back: [true], after: [true], heard: ["new", "old", "new"] },
  },
  {
    name: "the current window is normal and in the list",
    run: async () => {
      const current = await chrome.windows.getCurrent();
      const all = await chrome.windows.getAll({ windowTypes: ["normal"] });
      const popups = await chrome.windows.getAll({ windowTypes: ["popup"] });
      return {
        type: current.type,
        listed: all.some((window) => window.id === current.id),
        popups,
      };
    },
    expected: { type: "normal", listed: true, popups: [] },
  },
  {
    name: "an alarm is replaced by one with the same name, and cleared once",
    run: async () => {
      const at = Date.now() + 60 * 60_000;
      const mine = async () =>
        (await chrome.alarms.getAll())
          .filter((alarm) => alarm.name.startsWith("check-"))
          .map((alarm) => [alarm.name, alarm.scheduledTime - at])
          .sort(([a], [b]) => String(a).localeCompare(String(b)));
      await chrome.alarms.create("check-one", { when: at });
      await chrome.alarms.create("check-two", { when: at + 5000 });
      const set = await mine();
      await chrome.alarms.create("check-one", { when: at + 9000 });
      const replaced = await mine();
      const cleared = [
        await chrome.alarms.clear("check-one"),
        await chrome.alarms.clear("check-one"),
      ];
      const left = await mine();
      await chrome.alarms.clear("check-two");
      return { set, replaced, cleared, left };
    },
    expected: {
      set: [
        ["check-one", 0],
        ["check-two", 5000],
      ],
      replaced: [
        ["check-one", 9000],
        ["check-two", 5000],
      ],
      cleared: [true, false],
      left: [["check-two", 5000]],
    },
  },
  {
    name: "storage keeps plain values until they're removed",
    run: async () => {
      const results: unknown[] = [];
      for (const area of [chrome.storage.local, chrome.storage.session]) {
        await area.set({
          "check-a": { list: [1, undefined, "x"], none: null, missing: undefined, odd: Number.NaN },
          "check-b": new Date(0),
        });
        const both = await area.get(["check-a", "check-b", "check-c"]);
        const one = await area.get("check-b");
        const withDefault = await area.get({ "check-b": 1, "check-c": 2 });
        await area.remove(["check-a", "check-c"]);
        const left = await area.get(["check-a", "check-b"]);
        await area.remove("check-b");
        results.push({ both, one, withDefault, left, end: await area.get("check-b") });
      }
      return results;
    },
    // A Date has no fields of its own, and NaN isn't a value JSON can hold.
    expected: Array.from({ length: 2 }, () => ({
      both: { "check-a": { list: [1, null, "x"], none: null }, "check-b": {} },
      one: { "check-b": {} },
      withDefault: { "check-b": {}, "check-c": 2 },
      left: { "check-b": {} },
      end: {},
    })),
  },
  {
    name: "an address in the extension is the same with or without a leading slash",
    run: async () => {
      const address = chrome.runtime.getURL("popup.html");
      return {
        same: address === chrome.runtime.getURL("/popup.html"),
        shape: address.replace(/[a-p]{32}/, "ID"),
        own: address.includes(chrome.runtime.id),
      };
    },
    expected: { same: true, shape: "chrome-extension://ID/popup.html", own: true },
  },
  {
    name: "a group moved past a tab moves its tabs one by one, then says the group moved",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const ids: number[] = [];
      for (let count = 0; count < 4; count++) {
        ids.push((await chrome.tabs.create({ url, active: false })).id!);
      }
      const [a, b, c, d] = ids as [number, number, number, number];
      const groupId = await chrome.tabs.group({ tabIds: [a, b] });
      const start = (await chrome.tabs.get(a)).index;
      const heard: unknown[] = [];
      const tabMoved = (id: number, { fromIndex, toIndex }: chrome.tabs.OnMovedInfo) =>
        void heard.push([ids.indexOf(id), fromIndex - start, toIndex - start]);
      const groupMoved = ({ id }: chrome.tabGroups.TabGroup) =>
        void heard.push(["group", id === groupId]);
      chrome.tabs.onMoved.addListener(tabMoved);
      chrome.tabGroups.onMoved.addListener(groupMoved);
      const move = async (index: number) => {
        await chrome.tabGroups.move(groupId, { index });
        return heard.splice(0);
      };
      const right = await move(start + 1);
      const left = await move(start);
      const same = await move(start);
      chrome.tabs.onMoved.removeListener(tabMoved);
      chrome.tabGroups.onMoved.removeListener(groupMoved);

      const refusal = (index: number) =>
        chrome.tabGroups.move(groupId, { index }).then(
          () => "moved",
          (error: unknown) => (error as Error).message,
        );
      await chrome.tabs.group({ tabIds: [c, d] });
      const intoGroup = await refusal(start + 1);
      const pinned = await chrome.tabs.create({ url, active: false, pinned: true });
      const intoPinned = await refusal(0);
      await chrome.tabs.remove([...ids, pinned.id!]);
      return { right, left, same, intoGroup, intoPinned };
    },
    expected: {
      right: [
        [1, 1, 2],
        [0, 0, 1],
        ["group", true],
      ],
      left: [
        [0, 1, 0],
        [1, 2, 1],
        ["group", true],
      ],
      same: [],
      intoGroup: "Cannot move the group to an index that is in the middle of another group.",
      intoPinned: "Cannot move the group to an index that is in the middle of pinned tabs.",
    },
  },
  {
    name: "a tab added to a closed group joins it, and the group stays closed",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const a = await chrome.tabs.create({ url, active: false });
      const b = await chrome.tabs.create({ url, active: false });
      const groupId = await chrome.tabs.group({ tabIds: a.id! });
      await chrome.tabGroups.update(groupId, { collapsed: true });
      const heard: unknown[] = [];
      const tab = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
        if (id === b.id && change.groupId !== undefined) heard.push(change.groupId === groupId);
      };
      const group = () => void heard.push("group changed");
      chrome.tabs.onUpdated.addListener(tab);
      chrome.tabGroups.onUpdated.addListener(group);
      await chrome.tabs.group({ tabIds: b.id!, groupId });
      chrome.tabs.onUpdated.removeListener(tab);
      chrome.tabGroups.onUpdated.removeListener(group);
      const { collapsed } = await chrome.tabGroups.get(groupId);
      await chrome.tabs.remove([a.id!, b.id!]);
      return { heard, collapsed };
    },
    expected: { heard: [true], collapsed: true },
  },
  {
    name: "looking inside a closed group opens it and leaves the same tab in front",
    run: async () => {
      const tab = await chrome.tabs.create({
        url: chrome.runtime.getURL("icon/16.png"),
        active: false,
      });
      const groupId = await chrome.tabs.group({ tabIds: tab.id! });
      await chrome.tabGroups.update(groupId, { collapsed: true });
      const front = async () =>
        (await chrome.tabs.query({ active: true, currentWindow: true }))[0]!.id;
      const before = await front();
      const heard: unknown[] = [];
      const group = ({ collapsed }: chrome.tabGroups.TabGroup) =>
        void heard.push(["collapsed", collapsed]);
      const activated = () => void heard.push("activated");
      chrome.tabGroups.onUpdated.addListener(group);
      chrome.tabs.onActivated.addListener(activated);
      await chrome.tabGroups.update(groupId, { collapsed: false });
      chrome.tabGroups.onUpdated.removeListener(group);
      chrome.tabs.onActivated.removeListener(activated);
      const same = (await front()) === before;
      await chrome.tabs.remove(tab.id!);
      return { heard, same };
    },
    expected: { heard: [["collapsed", false]], same: true },
  },
  {
    name: "a grouped tab keeps its place when unloaded, under a new id, and can then be removed",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png?unload");
      const a = await chrome.tabs.create({ url, active: false });
      const b = await chrome.tabs.create({ url, active: false });
      const groupId = await chrome.tabs.group({ tabIds: [a.id!, b.id!] });
      await new Promise<void>((resolve) => {
        const look = async () => {
          if ((await chrome.tabs.get(a.id!)).status === "complete") resolve();
          else setTimeout(() => void look(), 0);
        };
        void look();
      });
      const before = await chrome.tabs.get(a.id!);
      const heard: unknown[][] = [];
      const replaced = (added: number, removed: number) =>
        void heard.push(["replaced", added, removed]);
      const updated = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
        if (change.discarded !== undefined) heard.push(["unloaded", id, change.status]);
        if (change.groupId !== undefined) heard.push(["group", id, change.groupId]);
      };
      const removed = (id: number) => void heard.push(["removed", id]);
      chrome.tabs.onReplaced.addListener(replaced);
      chrome.tabs.onUpdated.addListener(updated);
      chrome.tabs.onRemoved.addListener(removed);

      const tab = (await chrome.tabs.discard(a.id!))!;
      const id = tab.id!;
      const refusal = async (call: Promise<unknown>) => {
        try {
          await call;
          return "no error";
        } catch (error) {
          return (error as Error).message.replace(/\d+/, "N");
        }
      };
      const again = await refusal(chrome.tabs.discard(id));
      const old = await refusal(chrome.tabs.get(a.id!));
      await chrome.tabs.remove(id);
      chrome.tabs.onReplaced.removeListener(replaced);
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onRemoved.removeListener(removed);
      await chrome.tabs.remove(b.id!);
      const name = (each: unknown) => (each === id ? "new" : each === a.id ? "old" : each);
      return {
        newId: id !== a.id,
        tab: [tab.status, tab.discarded, tab.index - before.index, tab.groupId === groupId],
        sameAddress: tab.url === url,
        again,
        old,
        heard: heard.map((event) => event.map(name)),
      };
    },
    expected: {
      newId: true,
      tab: ["unloaded", true, 0, true],
      sameAddress: true,
      again: "Cannot discard tab with id: N.",
      old: "No tab with id: N.",
      heard: [
        ["replaced", "new", "old"],
        ["unloaded", "new", "unloaded"],
        ["group", "new", -1],
        ["removed", "new"],
      ],
    },
  },
  {
    name: "ungrouping the first tab of a group moves nothing, and the rest stay grouped",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const a = await chrome.tabs.create({ url, active: false });
      const b = await chrome.tabs.create({ url, active: false });
      const groupId = await chrome.tabs.group({ tabIds: [a.id!, b.id!] });
      const heard: unknown[] = [];
      const updated = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
        if (change.groupId !== undefined) heard.push(["group", id === a.id, change.groupId]);
      };
      const moved = () => void heard.push("moved");
      chrome.tabs.onUpdated.addListener(updated);
      chrome.tabs.onMoved.addListener(moved);
      await chrome.tabs.ungroup(a.id!);
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onMoved.removeListener(moved);
      const other = (await chrome.tabs.get(b.id!)).groupId === groupId;
      await chrome.tabs.remove([a.id!, b.id!]);
      return { heard, other };
    },
    expected: { heard: [["group", true, -1]], other: true },
  },
  {
    name: "renaming and closing up a group says so each time, and changes only what was given",
    run: async () => {
      const tab = await chrome.tabs.create({
        url: chrome.runtime.getURL("icon/16.png"),
        active: false,
      });
      const groupId = await chrome.tabs.group({ tabIds: tab.id! });
      await chrome.tabGroups.update(groupId, { title: "Orders", color: "green" });
      const heard: unknown[] = [];
      const group = ({ title, color, collapsed }: chrome.tabGroups.TabGroup) =>
        void heard.push([title, color, collapsed]);
      chrome.tabGroups.onUpdated.addListener(group);
      await chrome.tabGroups.update(groupId, { title: "Invoices" });
      await chrome.tabGroups.update(groupId, { collapsed: true, title: undefined });
      chrome.tabGroups.onUpdated.removeListener(group);
      await chrome.tabs.remove(tab.id!);
      return heard;
    },
    expected: [
      ["Invoices", "green", false],
      ["Invoices", "green", true],
    ],
  },
  {
    name: "events arrive before the call that caused them finishes",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png");
      const a = await chrome.tabs.create({ url, active: false });
      const b = await chrome.tabs.create({ url, active: false });
      let heard = 0;
      const hear = () => {
        heard++;
      };
      const events = [chrome.tabs.onUpdated, chrome.tabs.onMoved] as const;
      for (const event of events) event.addListener(hear);
      const during = async (call: () => Promise<unknown>) => {
        const before = heard;
        await call();
        return heard > before;
      };
      const results = {
        move: await during(() => chrome.tabs.move(b.id!, { index: a.index })),
        group: await during(() => chrome.tabs.group({ tabIds: a.id! })),
        ungroup: await during(() => chrome.tabs.ungroup(a.id!)),
        pin: await during(() => chrome.tabs.update(a.id!, { pinned: true })),
      };
      for (const event of events) event.removeListener(hear);
      await chrome.tabs.remove([a.id!, b.id!]);
      return results;
    },
    expected: { move: true, group: true, ungroup: true, pin: true },
  },
  {
    name: "a new fragment changes a tab's address, and it's still found without one",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png?fragment");
      const tab = await chrome.tabs.create({ url, active: false });
      const until = (address: string) =>
        new Promise<void>((resolve) => {
          const look = async () => {
            const now = await chrome.tabs.get(tab.id!);
            if (now.url === address && now.status === "complete") resolve();
            else setTimeout(() => void look(), 0);
          };
          void look();
        });
      await until(url);
      await chrome.tabs.update(tab.id!, { url: `${url}#rule=1` });
      await until(`${url}#rule=1`);
      const found = await chrome.tabs.query({ url });
      await chrome.tabs.remove(tab.id!);
      return found.map((each) => each.id === tab.id);
    },
    expected: [true],
  },
  {
    name: "the toolbar badge takes a dot and its colours, and can be cleared",
    run: async () => {
      const before = await chrome.action.getBadgeText({});
      await chrome.action.setBadgeBackgroundColor({ color: "#0c0a08" });
      await chrome.action.setBadgeTextColor({ color: "#e4f222" });
      await chrome.action.setBadgeText({ text: "•" });
      const marked = {
        text: await chrome.action.getBadgeText({}),
        background: await chrome.action.getBadgeBackgroundColor({}),
        color: await chrome.action.getBadgeTextColor({}),
      };
      await chrome.action.setBadgeText({ text: "" });
      return { before, marked, after: await chrome.action.getBadgeText({}) };
    },
    expected: {
      before: "",
      marked: { text: "•", background: [12, 10, 8, 255], color: [228, 242, 34, 255] },
      after: "",
    },
  },
  {
    name: "connecting to a helper nobody installed disconnects, saying it wasn't found",
    run: () => {
      const port = chrome.runtime.connectNative("layby.nobody_installed");
      return new Promise((resolve) => {
        port.onDisconnect.addListener(() => resolve(chrome.runtime.lastError?.message));
      });
    },
    expected: "Specified native messaging host not found.",
  },
  {
    name: "a new window can be opened behind, and the call gives its tab",
    run: async () => {
      const current = await chrome.windows.getCurrent();
      const url = chrome.runtime.getURL("icon/16.png");
      const opened = await chrome.windows.create({ url, focused: false });
      const tabs = opened!.tabs!;
      const tab = await chrome.tabs.get(tabs[0]!.id!);
      await chrome.tabs.remove(tab.id!);
      return {
        tabs: tabs.length,
        newWindow: opened!.id !== current.id,
        inIt: tab.windowId === opened!.id,
        active: tab.active,
      };
    },
    expected: { tabs: 1, newWindow: true, inIt: true, active: true },
  },
  {
    name: "a tab the extension opens is labelled link, and its reload reload",
    run: async () => {
      const url = chrome.runtime.getURL("icon/16.png?labels");
      const labels: unknown[] = [];
      let wake = () => {};
      const heard = (page: chrome.webNavigation.WebNavigationTransitionCallbackDetails) => {
        if (page.url !== url || page.frameId !== 0) return;
        const back = page.transitionQualifiers.includes("forward_back");
        labels.push([page.transitionType, back, page.documentLifecycle]);
        wake();
      };
      const nth = (count: number) =>
        new Promise<void>((resolve) => {
          wake = () => {
            if (labels.length >= count) resolve();
          };
          wake();
        });
      chrome.webNavigation.onCommitted.addListener(heard);
      const tab = await chrome.tabs.create({ url, active: false });
      await nth(1);
      // A reload while the page still loads is taken for part of the first load.
      await new Promise<void>((resolve) => {
        const look = async () => {
          if ((await chrome.tabs.get(tab.id!)).status === "complete") resolve();
          else setTimeout(() => void look(), 0);
        };
        void look();
      });
      await chrome.tabs.reload(tab.id!);
      await nth(2);
      chrome.webNavigation.onCommitted.removeListener(heard);
      await chrome.tabs.remove(tab.id!);
      return labels;
    },
    expected: [
      ["link", false, "active"],
      ["reload", false, "active"],
    ],
  },
];
