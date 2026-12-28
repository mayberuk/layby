import { defineConfig } from "wxt";

export default defineConfig({
  srcDir: "src",
  imports: false,
  modules: ["@wxt-dev/module-react"],
  react: { vite: { compiler: true } },
  manifest: {
    name: "Layby",
    description: "Looks after your tabs so you don't have to.",
    // Chrome 121 is the first to report when each tab was last used.
    minimum_chrome_version: "121",
    permissions: ["tabs", "tabGroups", "storage", "alarms", "favicon"],
    incognito: "not_allowed",
    action: { default_title: "Layby" },
  },
});
