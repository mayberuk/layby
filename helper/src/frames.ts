import { endianness } from "node:os";

export const LONGEST = 16 * 1024 * 1024;

const HEADER = 4;
const LITTLE = endianness() === "LE";

/** Four bytes of length in the computer's own order, then the message as JSON. */
export function frame(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(HEADER);
  if (LITTLE) header.writeUInt32LE(body.length);
  else header.writeUInt32BE(body.length);
  return Buffer.concat([header, body]);
}

/** Takes chunks cut anywhere. After `onBroken`, it reads nothing more. */
export function createReader(
  onMessage: (raw: unknown) => void,
  onBroken: (why: string) => void,
): (chunk: Buffer) => void {
  let chunks: Buffer[] = [];
  let held = 0;
  let bodyLength: number | null = null;
  let broken = false;

  function take(length: number): Buffer {
    const all = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks);
    chunks = [all.subarray(length)];
    held -= length;
    return all.subarray(0, length);
  }

  function fail(why: string): void {
    broken = true;
    chunks = [];
    onBroken(why);
  }

  return (chunk) => {
    if (broken) return;
    chunks.push(chunk);
    held += chunk.length;

    while (held >= (bodyLength ?? HEADER)) {
      if (bodyLength === null) {
        const header = take(HEADER);
        bodyLength = LITTLE ? header.readUInt32LE() : header.readUInt32BE();
        if (bodyLength > LONGEST) return fail("a message is too long");
        continue;
      }

      const text = take(bodyLength).toString();
      bodyLength = null;
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return fail("a message isn't JSON");
      }
      onMessage(raw);
    }
  };
}
