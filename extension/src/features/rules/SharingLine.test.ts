import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import type { HelperState } from "../../chrome/session";
import { labelFor, SharingLine } from "./SharingLine";

test.each<HelperState>(["not-installed", "not-allowed", "stopped", "old-helper", "old-layby"])(
  "when %s the line gives a command for the Layby folder, which needs no repository",
  (helper) => {
    const html = renderToStaticMarkup(
      createElement(SharingLine, { profiles: { helper, others: [] }, onRetry: () => {} }),
    );
    expect(html).toContain("In the Layby folder");
    expect(html).toMatch(/<code[^>]*>\.\/layby-helper install<\/code>/);
  },
);

test.each<[HelperState, string]>([
  ["not-installed", "Looked again, still no helper"],
  ["not-allowed", "Looked again, still no helper"],
  ["stopped", "Looked again, still not answering"],
  ["old-helper", "Looked again, still not answering"],
  ["old-layby", "Looked again, still not answering"],
])("after a retry that ends %s the line says it looked again", (helper, words) => {
  expect(labelFor({ helper, others: [] }, "looked")).toBe(words);
});
