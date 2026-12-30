import { globSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { type ESTree, parseSync } from "vite";
import { expect, test } from "vite-plus/test";
import wxtConfig from "../wxt.config";

const featuresRoot = "extension/src/features";
const wxtAliasRoots = new Map([
  ["@", "extension/src"],
  ["~", "extension/src"],
  ["@@", "extension"],
  ["~~", "extension"],
]);

function within(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder + "/");
}

function* syntaxNodes(value: unknown): Generator<ESTree.Node> {
  if (value === null || typeof value !== "object") return;

  if ("type" in value && typeof value.type === "string") yield value as ESTree.Node;
  for (const child of Object.values(value) as unknown[]) {
    yield* syntaxNodes(child);
  }
}

function moduleAddress(node: ESTree.Node): string | undefined {
  switch (node.type) {
    case "ImportDeclaration":
    case "ExportAllDeclaration":
    case "ExportNamedDeclaration":
    case "TSImportType":
      return node.source?.value;
    case "TSExternalModuleReference":
      return node.expression.value;
    case "ImportExpression":
      if (node.source.type === "Literal" && typeof node.source.value === "string") {
        return node.source.value;
      }
      if (node.source.type === "TemplateLiteral" && node.source.expressions.length === 0) {
        return node.source.quasis[0]?.value.cooked ?? undefined;
      }
  }
}

function layoutViolations(files: Record<string, string>): string[] {
  const violations: string[] = [];
  for (const [file, source] of Object.entries(files)) {
    const [feature, member] = file.startsWith(featuresRoot + "/")
      ? file.slice(featuresRoot.length + 1).split("/")
      : [];
    if (feature && member === undefined && feature !== "index.ts") {
      violations.push(file + " sits directly in features");
    }

    const parsed = parseSync(file, source, { preserveParens: false });
    for (const error of parsed.errors) {
      violations.push(file + " could not be parsed: " + error.message);
    }
    for (const node of syntaxNodes(parsed.program)) {
      const specifier = moduleAddress(node);
      if (!specifier) continue;

      const address = specifier.replaceAll("\\", "/");
      const [prefix = ""] = address.split("/", 1);
      const aliasRoot = wxtAliasRoots.get(prefix);
      if (!aliasRoot && !/^\.\.?(?:\/|$)/.test(address)) continue;

      const resolved = aliasRoot
        ? posix.join(aliasRoot, address.slice(prefix.length + 1))
        : posix.join(posix.dirname(file), address);
      const target = resolved.replace(/\/$/, "");
      const crossesFeatures =
        member !== undefined &&
        within(target, featuresRoot) &&
        !within(target, featuresRoot + "/" + feature);
      const leavesShared = within(file, "shared") && !within(target, "shared");
      if (crossesFeatures || leavesShared) {
        violations.push(file + " imports " + specifier);
      }
    }
  }
  return violations;
}

test("source files respect the feature and shared folder boundaries", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const files = globSync("{extension,shared}/src/**/*.{ts,tsx,mts}", { cwd: root }).sort();
  expect(files).toContain("extension/src/entrypoints/background.ts");
  expect(files).toContain("shared/src/index.ts");

  const sources = Object.fromEntries(
    files.map((file) => [file, readFileSync(join(root, file), "utf8")]),
  );

  expect(layoutViolations(sources)).toEqual([]);
});

test.each([
  ["extension/src/features/alpha/main.ts", 'import "./sub/../../beta";', "./sub/../../beta"],
  ["extension/src/features/alpha/main.tsx", 'import item from ".././beta";', ".././beta"],
  [
    "extension/src/features/alpha/one/two/three/main.mts",
    'import("../../../../beta/local");',
    "../../../../beta/local",
  ],
  ["extension/src/features/alpha/main.ts", 'type Item = typeof import("../beta");', "../beta"],
  ["extension/src/features/alpha/main.ts", "void import(`../beta`);", "../beta"],
  ["extension/src/features/alpha/main.ts", 'import item = require("../beta");', "../beta"],
  ["extension/src/features/alpha/main.ts", 'import "../index.js";', "../index.js"],
  ["extension/src/features/alpha/main.ts", 'import "../";', "../"],
  [
    "shared/src/main.ts",
    'export { item } from "../../extension/src/chrome/item";',
    "../../extension/src/chrome/item",
  ],
  [
    "shared/src/main.ts",
    'export type * from "../../extension/src/chrome/item";',
    "../../extension/src/chrome/item",
  ],
])("refuses %s reaching outside its folder through %s", (file, source, specifier) => {
  expect(layoutViolations({ [file]: source })).toEqual([file + " imports " + specifier]);
});

test.each([
  ["extension/src/features/alpha/main.ts", 'import "@/features/beta";', "@/features/beta"],
  ["extension/src/features/alpha/main.ts", 'import "~/features";', "~/features"],
  [
    "extension/src/features/alpha/main.ts",
    'import "@@/src/features/beta";',
    "@@/src/features/beta",
  ],
  [
    "extension/src/features/alpha/main.ts",
    'import "~~/src/features/beta";',
    "~~/src/features/beta",
  ],
  [
    "extension/src/features/alpha/one/two/three/four/main.mts",
    'import("@/features/beta");',
    "@/features/beta",
  ],
  ["extension/src/features/alpha/main.ts", 'import "@/features/alphabet";', "@/features/alphabet"],
  ["shared/src/main.ts", 'import "@/chrome/item";', "@/chrome/item"],
])(
  "refuses a WXT alias that crosses a folder boundary in %s through %s",
  (file, source, specifier) => {
    expect(layoutViolations({ [file]: source })).toEqual([file + " imports " + specifier]);
  },
);

test("only index.ts may sit directly in features", () => {
  expect(
    layoutViolations({
      "extension/src/features/main.ts": "export const first = 1;",
      "extension/src/features/index.tsx": "export const second = 2;",
      "extension/src/features/index.ts": "export const third = 3;",
    }),
  ).toEqual([
    "extension/src/features/main.ts sits directly in features",
    "extension/src/features/index.tsx sits directly in features",
  ]);
});

test("accepts feature-local imports, common modules and shared-local imports", () => {
  expect(
    layoutViolations({
      "extension/src/features/alpha/main.ts": [
        'import "./sub/item";',
        'export { item } from "../alpha/item";',
        'import "@/features/alpha/item";',
        'import "~~/src/ui/item";',
        'import "../../ui/item";',
        'import "../../chrome/item";',
        'import "@layby/shared";',
        '// import "../beta";',
        `const text = 'import "../beta";';`,
      ].join("\n"),
      "shared/src/main.ts": 'import "./local";',
    }),
  ).toEqual([]);
});

test("the manifest keeps website access optional and disallows incognito", () => {
  expect(wxtConfig.manifest).toMatchObject({
    minimum_chrome_version: "127",
    incognito: "not_allowed",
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
  });
  expect(wxtConfig.manifest).not.toHaveProperty("optional_permissions");
  expect(wxtConfig.manifest).not.toHaveProperty("host_permissions");
});
