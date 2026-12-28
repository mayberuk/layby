import { APP_NAME } from "@layby/shared";
import css from "./Brand.module.css";

export function Brand() {
  return (
    <h1 className={css.brand}>
      <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
        <rect width="24" height="24" rx="6.5" className={css.tile} />
        <path d="M20.5 16.5h-17M17.5 16.5c-4 0-3.5-8-8-8h-6" className={css.track} />
      </svg>
      {APP_NAME}
    </h1>
  );
}
