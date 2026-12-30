import { useEffect, useState } from "react";
import { ask } from "../../chrome/messages";
import { useProfiles } from "../../profiles/useProfiles";
import type { FoundProfile } from "../../tabs/messages";

export type Elsewhere = { found: FoundProfile[]; isAnswered: boolean };

const NOTHING = { asked: "", found: [] as FoundProfile[] };

/**
 * Open tabs in other profiles for what's typed. The last answer stays until the next one, and
 * `isAnswered` says it is for this query.
 */
export function useElsewhere(query: string): Elsewhere {
  const profiles = useProfiles();
  const typed = query.trim();
  const canSearch = profiles.helper === "here" && profiles.can?.includes("search") === true;
  // Asked again when a profile opens or closes.
  const around = profiles.others.filter((each) => each.here).map((each) => each.id);
  const asked = typed && canSearch ? `${around.join()} ${typed}` : "";
  const [answered, setAnswered] = useState(NOTHING);
  // So that the next search doesn't start with what the last one found.
  if (!asked && answered !== NOTHING) setAnswered(NOTHING);

  useEffect(() => {
    if (!asked) return;
    let isStale = false;
    void ask({ do: "search", query: typed }).then((answer) => {
      if (!isStale) setAnswered({ asked, found: (answer.ok && answer.found) || [] });
    });
    return () => void (isStale = true);
  }, [asked, typed]);

  return { found: asked ? answered.found : [], isAnswered: !asked || answered.asked === asked };
}
