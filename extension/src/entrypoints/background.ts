import { defineBackground } from "wxt/utils/define-background";
import { features } from "../features";
import { watchForNewFiles } from "../profiles/new-files";
import { startBackground } from "../tabs/start";

export default defineBackground({
  type: "module",
  main() {
    // Waking the worker to check files doesn't start a tab round.
    startBackground(features, (run) => {
      chrome.runtime.onStartup.addListener(run);
      chrome.runtime.onInstalled.addListener(run);
    });
    watchForNewFiles();
  },
});
