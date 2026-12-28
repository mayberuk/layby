import { marks } from "../features/search/search";
import css from "./Marked.module.css";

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
