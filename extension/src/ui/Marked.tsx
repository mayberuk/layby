import css from "./Marked.module.css";

export function marks(text: string, words: string[]): { text: string; hit: boolean }[] {
  const hit = Array.from({ length: text.length }, () => false);
  for (const word of words) {
    // Slices are lowercased one at a time, and may be shorter than the word: "İ" lowercases to two.
    for (let at = 0; at < text.length; at++) {
      for (let end = at + 1; end <= Math.min(at + word.length, text.length); end++) {
        if (text.slice(at, end).toLowerCase() === word) hit.fill(true, at, end);
      }
    }
  }
  const runs: { text: string; hit: boolean }[] = [];
  let start = 0;
  for (let end = 1; end <= text.length; end++) {
    if (end < text.length && hit[end] === hit[start]) continue;
    runs.push({ text: text.slice(start, end), hit: hit[start] === true });
    start = end;
  }
  return runs;
}

export function Marked(props: { text: string; words: string[] }) {
  return (
    <>
      {marks(props.text, props.words).map((run, at) =>
        run.hit ? (
          <mark key={at} className={css.mark}>
            {run.text}
          </mark>
        ) : (
          run.text
        ),
      )}
    </>
  );
}
