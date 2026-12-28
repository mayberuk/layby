import { arrivingFeature } from "../profiles/receive";
import type { Feature } from "../tabs/feature";
import { closingFeature } from "./closing/round";
import { dormantFeature } from "./dormant/round";
import { linksFeature } from "./links/feature";
import { orderFeature } from "./order/round";
import { rulesFeature } from "./rules/round";
import { snoozeFeature } from "./snooze/feature";

/** In the order they run after each comparison. */
export const features: Feature[] = [
  arrivingFeature,
  linksFeature,
  rulesFeature,
  dormantFeature,
  orderFeature,
  snoozeFeature,
  closingFeature,
];
