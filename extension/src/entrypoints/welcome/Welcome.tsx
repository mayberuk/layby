import { APP_NAME, type RuleGroup } from "@layby/shared";
import { useRef, useState } from "react";
import { now } from "../../chrome/clock";
import { ask } from "../../chrome/messages";
import { loadSettings } from "../../chrome/settings";
import { RuleSentence } from "../../features/rules/RuleSentence";
import { type Offer, suggestRules } from "../../features/welcome/suggest-rules";
import { WelcomeForm } from "../../features/welcome/WelcomeForm";
import { useSettings } from "../../tabs/useSettings";
import { useTabs } from "../../tabs/useTabs";
import { Message } from "../../ui/Message";
import css from "./Welcome.module.css";

type Start = { offers: Offer[]; groups: RuleGroup[] };

/** How many of these rules are saved. One that was there already under another id isn't. */
async function countSaved(picked: Offer[]): Promise<number> {
  const ids = new Set(picked.map(({ rule }) => rule.id));
  const { shared } = await loadSettings(now());
  return shared.rules.filter(({ id }) => ids.has(id)).length;
}

export function Welcome() {
  const view = useTabs();
  const settings = useSettings();
  const [start, setStart] = useState<Start | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isBusy, setBusy] = useState(false);
  // A second press can arrive before the button is drawn as busy.
  const isSent = useRef(false);

  // Made once, so that a tab or rule that changes meanwhile can't untick or swap a row.
  if (!start) {
    if (view.status === "failed" || settings.status === "failed") {
      setStart({ offers: [], groups: [] });
    } else if (view.status === "ready" && settings.status === "ready") {
      const { shared } = settings.settings;
      const offers = suggestRules(view.open, shared);
      const made = offers.flatMap(({ group }) => group ?? []);
      setStart({ offers, groups: [...shared.groups, ...made] });
    }
  }

  async function begin(picked: Offer[], isLinks: boolean) {
    if (isSent.current) return;
    isSent.current = true;
    setBusy(true);
    setProblem(null);
    const rules = picked.map(({ rule, group }) => ({ rule, group }));
    const answer = await ask({ do: "begin", rules });
    if (!answer.ok) {
      isSent.current = false;
      setBusy(false);
      setProblem(
        answer.problem === "not-saved"
          ? "That couldn’t be saved, so nothing changed."
          : "That didn’t work. Try again.",
      );
      return;
    }
    const after: string[] = [];
    if (answer.undo !== null) {
      // The rules are saved by now, so the count falls back to what was ticked.
      const added = await countSaved(picked).catch(() => picked.length);
      after.push(`added=${added}`, `undo=${answer.undo}`);
    }
    if (isLinks) after.push("links");
    location.replace(after.length > 0 ? `rules.html#${after.join("&")}` : "rules.html");
  }

  return (
    <main className={css.page}>
      <h1 className={css.title}>Welcome to {APP_NAME}</h1>
      <p className={css.lead}>
        Tabs you stop using close by themselves, and you can find them again. For the first week,
        Layby only shows what it would have closed.
      </p>
      {start && (
        <WelcomeForm
          offers={start.offers}
          sentence={(rule) => <RuleSentence rule={rule} groups={start.groups} />}
          isBusy={isBusy}
          onBegin={(picked, isLinks) => void begin(picked, isLinks)}
        />
      )}
      {problem !== null && (
        <div className={css.message}>
          <Message text={problem} />
        </div>
      )}
    </main>
  );
}
