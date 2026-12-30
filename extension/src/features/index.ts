import { elsewhereFeature } from "../profiles/elsewhere";
import { arrivingFeature } from "../profiles/receive";
import type { Feature } from "../tabs/feature";
import { closingFeature } from "./closing/round";
import { dormantFeature } from "./dormant/round";
import { linksFeature } from "./links/feature";
import { moveFeature } from "./move/feature";
import { orderFeature } from "./order/round";
import { questionsFeature } from "./questions/feature";
import { rulesFeature } from "./rules/round";
import { snoozeFeature } from "./snooze/feature";
import { welcomeFeature } from "./welcome/feature";

/** In the order they run after each comparison. */
export const features: Feature[] = [
  arrivingFeature,
  moveFeature,
  linksFeature,
  questionsFeature,
  welcomeFeature,
  rulesFeature,
  dormantFeature,
  orderFeature,
  snoozeFeature,
  closingFeature,
  elsewhereFeature,
];
