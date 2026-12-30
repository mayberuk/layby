import { features } from "../features";
import { startBackground } from "../tabs/start";

// Not the background file: its minute-by-minute look for new files would run through long ticks.
export const startFeatures = () => startBackground(features);
