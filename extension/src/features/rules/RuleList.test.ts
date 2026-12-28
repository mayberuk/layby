import { newShared, type Edit, type Rule, type Shared } from "@layby/shared";
import { createElement, isValidElement, useState, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { RuleEditor } from "./RuleEditor";
import { RuleList } from "./RuleList";

const rule: Rule = {
  id: "r1",
  when: "tab",
  any: false,
  conditions: [{ look: "site", value: "acme.example" }],
  then: { pin: true },
};
const before: Shared = { ...newShared(), rules: [rule] };
const after: Shared = { ...before, rules: [{ ...rule, when: "link", then: { profile: "here" } }] };

function deleteIn(node: ReactNode): (() => void) | undefined {
  if (Array.isArray(node)) return node.map(deleteIn).find(Boolean);
  if (!isValidElement<{ children?: ReactNode; onDelete?: () => void }>(node)) return undefined;
  return node.type === RuleEditor ? node.props.onDelete : deleteIn(node.props.children);
}

test("Delete removes the open rule after its kind changed underneath the editor", () => {
  const edits: Edit[] = [];
  const editor: { onDelete?: () => void } = {};
  // With no DOM, a second pass of the same render stands in for the change arriving.
  function Harness() {
    const [shared, setShared] = useState(before);
    const tree = RuleList({
      kind: "tab",
      shared,
      tabs: [],
      closed: [],
      editing: { rule: rule.id },
      onEditing: () => {},
      onEdit: (edit) => edits.push(edit),
    });
    if (shared === before) setShared(after);
    editor.onDelete = deleteIn(tree);
    return null;
  }
  renderToStaticMarkup(createElement(Harness));

  expect(editor.onDelete).toBeDefined();
  editor.onDelete?.();
  expect(edits).toStrictEqual([{ type: "delete-rule", id: rule.id }]);
});
