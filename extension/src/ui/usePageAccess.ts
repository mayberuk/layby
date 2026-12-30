import { useEffect, useState } from "react";
import { hasPageAccess, onPageAccess } from "../chrome/access";

/** Whether Layby may use websites, asked of Chrome each time. Undefined until it has said. */
export function usePageAccess(): boolean | undefined {
  const [access, setAccess] = useState<boolean>();
  useEffect(() => {
    const read = () => void hasPageAccess().then(setAccess);
    read();
    return onPageAccess(read);
  }, []);
  return access;
}
