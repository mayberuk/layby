import { defineBackground } from "wxt/utils/define-background";
import { features } from "../features";
import { watchForNewFiles } from "../profiles/new-files";
import { startBackground } from "../tabs/start";

export default defineBackground({
  type: "module",
  main() {
    startBackground(features);
    watchForNewFiles();
  },
});
