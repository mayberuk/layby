import { faviconUrl } from "../../chrome/favicon";
import type { OpenTab } from "../../tabs/saved-tab";
import { shownAddress } from "../../ui/address";
import css from "./CurrentTab.module.css";

export function CurrentTab({ tab }: { tab: OpenTab }) {
  const address = shownAddress(tab.url);
  const title = tab.title || address;
  const detail = tab.pinned ? "Pinned" : tab.group?.title || address;
  return (
    <section className={css.now} aria-label="Current tab">
      <img className={css.icon} src={faviconUrl(tab.url)} alt="" width={16} height={16} />
      <div className={css.text}>
        <p className={css.title} title={title}>
          {title}
        </p>
        <p className={css.detail} title={detail}>
          {detail}
        </p>
      </div>
    </section>
  );
}
