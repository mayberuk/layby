import type { Feature } from "../tabs/feature";
import { orderFeature } from "./order/round";
import { rulesFeature } from "./rules/round";
import { snoozeFeature } from "./snooze/feature";

/** In the order they run after each comparison. */
export const features: Feature[] = [rulesFeature, orderFeature, snoozeFeature];
