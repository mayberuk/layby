import { now } from "../chrome/clock";
import { onAsk } from "../chrome/messages";
import { loadSettings } from "../chrome/settings";
import { goToTab, onTabChange, refusal } from "../chrome/tabs";
import { createKeeper, type Keeper } from "./keeper";
import type { Answer, Ask } from "./messages";

const done: Answer = { ok: true, undo: null };

async function goTo({ store }: Keeper, key: string): Promise<Answer> {
  const [tab] = await store.get([key]);
  if (tab?.state !== "open") return { ok: false, problem: "gone" };
  try {
    await goToTab(tab.tabId);
    return done;
  } catch (error) {
    return { ok: false, problem: refusal(error) };
  }
}

/** Everything the background code remembers is made in here, because Chrome can stop it any time. */
export function startBackground(): void {
  const restored = new Set<number>();
  let opening: Promise<Keeper> | null = null;
  let isQueued = false;

  function openKeeper(): Promise<Keeper> {
    opening ??= createKeeper(restored).catch((error: unknown) => {
      opening = null;
      isQueued = false;
      throw error;
    });
    return opening;
  }

  async function syncSoon(): Promise<void> {
    if (isQueued) return;
    isQueued = true;
    try {
      const keeper = await openKeeper();
      await keeper.inTurn(() => {
        isQueued = false;
        return keeper.sync();
      });
    } catch (error) {
      console.error("Layby couldn't compare its records with Chrome's tabs.", error);
    }
  }

  async function answer(message: Ask): Promise<Answer> {
    const keeper = await openKeeper();
    switch (message.do) {
      case "look":
        await keeper.inTurn(() => keeper.sync());
        return done;
      case "go":
        return keeper.inTurn(() => goTo(keeper, message.key));
      default:
        return { ok: false, problem: "failed" };
    }
  }

  onTabChange((id) => {
    if (id !== null) restored.add(id);
    void syncSoon();
  });
  onAsk(async (message) => {
    try {
      return await answer(message);
    } catch (error) {
      console.error(`Layby couldn't ${message.do}.`, error);
      return { ok: false, problem: "failed" };
    }
  });

  void syncSoon();
  loadSettings(now()).catch((error: unknown) => {
    console.error("Layby couldn't load its settings.", error);
  });
}
