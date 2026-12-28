import { defineBackground } from "wxt/utils/define-background";
import { startBackground } from "../tabs/start";

export default defineBackground({
  type: "module",
  main() {
    startBackground();
  },
});
