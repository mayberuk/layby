import { applyEdit, newShared, type Edit, type Shared } from "@layby/shared";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { type Editing, RuleList } from "../src/features/rules/RuleList";
import { pretendChrome } from "../src/testing/pretend-chrome";
import "../src/ui/base.css";

// The list alone, with the saved rules held by the page, so browser tests can edit and undo them.
pretendChrome();

const site = (value: string) => ({ look: "site" as const, value });

const start: Shared = {
  ...newShared(),
  groups: [
    { id: "g1", name: "Reading", color: "orange" },
    { id: "g2", name: "Errands", color: "blue" },
  ],
  order: ["g1", "g2", "other", "dormant"],
  rules: [
    {
      id: "news",
      when: "tab",
      any: false,
      conditions: [site("news.acme.example")],
      then: { group: "g1" },
    },
    {
      id: "pay",
      when: "tab",
      any: false,
      conditions: [
        {
          look: "address",
          value: "docs.acme.example/pay/*",
          example: "docs.acme.example/pay/471",
        },
        site("shop.acme.example"),
      ],
      then: { group: "g2", place: "end" },
    },
    {
      id: "blog",
      when: "tab",
      any: false,
      conditions: [site("blog.acme.example")],
      then: { group: "g1" },
    },
  ],
};

function Rules() {
  const [{ shared, earlier }, setSaved] = useState({ shared: start, earlier: [] as Shared[] });
  const [editing, setEditing] = useState<Editing>(null);

  // One undo step for each edit that changes something, as the background code keeps them.
  function edit(change: Edit) {
    setSaved((saved) => {
      const next = applyEdit(saved.shared, change, 1);
      if (next === saved.shared) return saved;
      return { shared: next, earlier: [...saved.earlier, saved.shared] };
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() =>
          setSaved({ shared: earlier.at(-1) ?? shared, earlier: earlier.slice(0, -1) })
        }
      >
        Undo
      </button>
      {["news", "pay"].map((id) => (
        <button key={id} type="button" onClick={() => edit({ type: "delete-rule", id })}>
          Delete {id} elsewhere
        </button>
      ))}
      <RuleList
        kind="tab"
        shared={shared}
        tabs={[]}
        closed={[]}
        editing={editing}
        onEditing={setEditing}
        onEdit={edit}
        rest="Everything else"
      />
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Rules />);
