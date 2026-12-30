import * as v from "valibot";
import { onVersionAsked } from "../../chrome/updates";

function versionIn(text: string): string | null {
  try {
    return v.parse(v.object({ version: v.string() }), JSON.parse(text)).version;
  } catch {
    return null;
  }
}

/** A new frame shows the file as it is now, with no request that could leave the computer. */
function readManifest(): Promise<string | null> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.onload = () => {
      const page = frame.contentDocument;
      resolve(versionIn((page?.querySelector("pre") ?? page?.body)?.textContent ?? ""));
      frame.remove();
    };
    frame.src = "/manifest.json";
    document.body.append(frame);
  });
}

onVersionAsked(readManifest);
