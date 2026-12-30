export { version as helperVersion } from "../package.json";

export function newerVersion(candidate: string, current: string): boolean {
  if (!/^\d+(?:\.\d+){0,3}$/.test(candidate) || !/^\d+(?:\.\d+){0,3}$/.test(current)) return false;
  const incoming = candidate.split(".").map(Number);
  const installed = current.split(".").map(Number);
  for (let part = 0; part < Math.max(incoming.length, installed.length); part++) {
    const difference = (incoming[part] ?? 0) - (installed[part] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}
