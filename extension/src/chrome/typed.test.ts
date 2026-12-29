import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { frameHasText } from "./typed";

class Element {
  classList = { contains: (_name: string) => false };
  editContext: object | null = null;
  isContentEditable = false;
  shadowRoot = null;
}

class Textarea extends Element {
  value = "";
  visible = true;
  opacity = "1";
  width = 180;
  height = 50;

  checkVisibility({ opacityProperty }: CheckVisibilityOptions) {
    return this.visible && (!opacityProperty || this.opacity !== "0");
  }

  getBoundingClientRect() {
    return { width: this.width, height: this.height };
  }
}

beforeEach(() => {
  vi.stubGlobal("HTMLElement", Element);
  vi.stubGlobal("HTMLInputElement", class {});
  vi.stubGlobal("HTMLTextAreaElement", Textarea);
  vi.stubGlobal("chrome", { dom: { openOrClosedShadowRoot: () => null } });
});
afterEach(() => vi.unstubAllGlobals());

function hasText(...elements: Element[]) {
  vi.stubGlobal("document", { querySelectorAll: () => elements });
  return frameHasText();
}

test("protects a CodeMirror editor with an empty input", () => {
  const editor = Object.assign(new Element(), {
    classList: { contains: (name: string) => name === "CodeMirror" },
  });
  expect(hasText(editor, new Textarea())).toBe(true);
});

test.each([
  ["tiny", { width: 1, height: 1 }],
  ["see-through", { opacity: "0" }],
])("protects an empty %s input that may feed an editor", (_, style) => {
  expect(hasText(Object.assign(new Textarea(), style))).toBe(true);
});

test("protects an editor using EditContext", () => {
  expect(hasText(Object.assign(new Element(), { editContext: {} }))).toBe(true);
});

test("ignores ordinary empty fields and empty inputs with no box", () => {
  const hidden = Object.assign(new Textarea(), {
    visible: false,
    opacity: "0",
    width: 0,
    height: 0,
  });
  expect(hasText(new Textarea(), hidden)).toBe(false);
});
