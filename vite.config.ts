import { defineConfig } from "vite-plus";

const generated = ["**/.wxt/**", "**/.output/**", "**/dist/**", "docs/mocks/**"];
const prototype = ["docs/prototype/*.{js,css,html}"];

const chromeImports = {
  regex: "^(wxt|@wxt-dev)/|^#imports",
  message: "Only src/chrome/ calls Chrome.",
};

const network = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "WebTransport",
  "RTCPeerConnection",
].map((name) => ({ name, message: "Layby makes no network requests." }));

const networkImportsExceptNodeHttp = {
  regex: "^http$|^(node:)?(https|http2|tls|dgram)$|^(undici|ws|axios)$",
  message: "Layby makes no network requests.",
};

const networkImports = {
  ...networkImportsExceptNodeHttp,
  regex: `^node:http$|${networkImportsExceptNodeHttp.regex}`,
};

const socketImports = {
  regex: "^(node:)?net$",
  message: "Only peers.ts opens sockets, and only as files.",
};

// checkGlobalObject also catches globalThis.fetch and window.chrome.
const banned = (...globals: string[]) => ({
  globals: [...globals, ...network],
  checkGlobalObject: true,
});

type Pattern = { regex: string; message: string };
const refuse = (...patterns: Pattern[]): ["error", { patterns: Pattern[] }] => [
  "error",
  { patterns },
];

// How far "../" reaches out of a feature depends on how deep the importing file is.
const featureImports = [1, 2, 3].map((depth) => ({
  files: [`extension/src/features/${"*/".repeat(depth)}*.{ts,tsx}`],
  rules: {
    "no-restricted-imports": refuse(chromeImports, networkImports, {
      regex: `^(\\./)?(\\.\\./){${depth}}[^.]|(^|/)features/`,
      message: "A feature never imports another feature. Use ui/ or @layby/shared.",
    }),
  },
}));

export default defineConfig({
  test: {
    include: ["{extension,helper,shared}/src/**/*.test.{ts,tsx}"],
    passWithNoTests: true,
  },
  fmt: { ignorePatterns: [...generated, ...prototype, "**/*.md"] },
  lint: {
    ignorePatterns: [...generated, ...prototype],
    plugins: ["typescript", "react", "import"],
    options: { typeAware: true, typeCheck: true, denyWarnings: true },
    rules: {
      "no-restricted-globals": ["error", banned("chrome", "browser")],
      "no-restricted-properties": [
        "error",
        { property: "sendBeacon", message: "Layby makes no network requests." },
      ],
      "no-restricted-imports": refuse(chromeImports, networkImports),
    },
    overrides: [
      {
        files: ["extension/src/chrome/**", "extension/src/entrypoints/background.ts"],
        rules: {
          "no-restricted-globals": ["error", banned()],
          "no-restricted-imports": refuse(networkImports),
        },
      },
      ...featureImports,
      {
        files: ["extension/src/testing/**"],
        rules: { "no-restricted-globals": ["error", banned()] },
      },
      {
        // Playwright reads a fixture's dependencies from this pattern, so `{}` is required.
        files: ["extension/e2e/**"],
        rules: { "no-empty-pattern": "off", "no-restricted-globals": ["error", banned()] },
      },
      {
        files: ["helper/src/**"],
        rules: {
          "no-console": ["error", { allow: ["error"] }],
          "no-restricted-imports": refuse(chromeImports, networkImports, socketImports),
        },
      },
      {
        files: ["helper/src/peers.ts", "helper/src/peers.test.ts"],
        rules: { "no-restricted-imports": refuse(chromeImports, networkImports) },
      },
      {
        files: ["helper/e2e/**"],
        rules: { "no-empty-pattern": "off", "no-restricted-globals": ["error", banned()] },
      },
      {
        files: ["helper/e2e/page-server.ts"],
        rules: { "no-restricted-imports": refuse(chromeImports, networkImportsExceptNodeHttp) },
      },
      {
        files: ["shared/**"],
        rules: {
          "no-restricted-imports": refuse(networkImports, {
            regex: "^(react|react-dom|wxt|@wxt-dev|bun|node:)",
            message: "shared/ is plain TypeScript, so it runs anywhere.",
          }),
        },
      },
    ],
  },
});
