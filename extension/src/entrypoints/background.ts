import { defineBackground } from "wxt/utils/define-background";
import { features } from "../features";
import { startBackground } from "../tabs/start";

export default defineBackground({
  type: "module",
  main() {
    startBackground(features);
  },
});
