import { defineConfig } from "wxt";

export default defineConfig({
  srcDir: "src",
  imports: false,
  modules: ["@wxt-dev/module-react"],
  react: { vite: { compiler: true } },
  manifest: {
    name: "Layby",
    description: "Looks after your tabs so you don't have to.",
    // Chrome 127 is the first to let an ordinary extension call action.openPopup.
    minimum_chrome_version: "127",
    permissions: ["tabs", "tabGroups", "storage", "alarms", "favicon"],
    incognito: "not_allowed",
    action: { default_title: "Layby" },
    commands: {
      snooze: { suggested_key: { default: "Alt+S" }, description: "Snooze this tab" },
    },
  },
});
