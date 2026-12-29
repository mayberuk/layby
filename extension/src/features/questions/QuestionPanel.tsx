import { useProfiles } from "../../profiles/useProfiles";
import type { CardAnswer } from "../../tabs/messages";
import type { OpenTab } from "../../tabs/saved-tab";
import type { useAction } from "../../tabs/useAction";
import { questionCard } from "./card-state";
import { LinkCard } from "./LinkCard";

export function QuestionPanel({
  tab,
  run,
}: {
  tab: OpenTab;
  run: ReturnType<typeof useAction>["run"];
}) {
  const { others } = useProfiles();
  const card = questionCard(tab, others);
  if (!card) return null;

  async function answer(value: CardAnswer): Promise<null> {
    const isMoving = typeof value === "object";
    const done = isMoving
      ? `Moved to ${others.find((other) => other.id === value.move)?.name}.`
      : "Rule saved.";
    // The popup shows its own message when this fails.
    await run(() => ({ do: "card", key: tab.key, answer: value }), done, undefined, isMoving);
    return null;
  }

  return (
    <LinkCard
      key={`${card.kind} ${tab.question?.at}`}
      card={card}
      counting={false}
      onAnswer={answer}
    />
  );
}
