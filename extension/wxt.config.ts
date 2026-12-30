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
    permissions: [
      "tabs",
      "tabGroups",
      "storage",
      "alarms",
      "favicon",
      "nativeMessaging",
      "webNavigation",
      "scripting",
      "offscreen",
    ],
    optional_host_permissions: ["http://*/*", "https://*/*"],
    // A public key, so every build keeps one id and the saved tabs and rules stay with it.
    key: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA9FOYixJ/kz5zApiFfDF0XIL6bz6oDHWxYvIzIWMTipL6cprWyidp0pel9En3S0jUu57wcxXEmoiAnspiv2Dblki8IAMMBF1MwelPLFZFkh/fmzS4cWtRsKEJBQCl2rL90Oy3uLYOknHydo9HVJpVpQHAMuqsjB1zRS5OUC6qOlgN8zjTix3olNylfYK1geojR96kuaVFt20yHpaPL0k7UsU2VnBiVwPJ5ro+Exu9Yzz+DgcCwB/i1BnV6GBsVNFqWoReEbOG3QCV1BlVI6EzdBJUN1lHFZbtar0daSf1ZgGLmcP8DgOt0Se6h192fdpMTQhr4rz3vgVYhJw2mmlQswIDAQAB",
    incognito: "not_allowed",
    action: { default_title: "Layby" },
    commands: {
      _execute_action: { suggested_key: { default: "Alt+L" } },
      snooze: { suggested_key: { default: "Alt+S" }, description: "Snooze this tab" },
    },
  },
});
