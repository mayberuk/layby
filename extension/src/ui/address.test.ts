import { expect, test } from "vite-plus/test";
import { shownAddress } from "./address";

test.each([
  ["https://docs.example.com/retry-design", "docs.example.com/retry-design"],
  ["http://localhost:4100/", "localhost:4100"],
  ["https://acme.example/", "acme.example"],
  ["https://acme.example", "acme.example"],
  ["https://acme.example/pay/", "acme.example/pay/"],
  ["https://acme.example//", "acme.example//"],
  ["https://acme.example/?q=a/", "acme.example/?q=a/"],
  ["https://acme.example/#/", "acme.example/#/"],
  ["chrome://extensions/", "chrome://extensions/"],
  ["file:///srv/notes.txt", "file:///srv/notes.txt"],
  ["about:blank", "about:blank"],
])("%s is shown as %s", (url, shown) => {
  expect(shownAddress(url)).toBe(shown);
});
