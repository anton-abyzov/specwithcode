import { useCallback, useEffect, useState } from "react";

/** An explicit shared view takes precedence over the last choice on this machine. */
export function useBoardFilter<T extends string>(name: string, choices: readonly T[], fallback: T) {
  const key = "studio.board.filter." + name;
  const read = useCallback(() => {
    if (typeof window === "undefined") return fallback;
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(key);
    } catch {
      /* Private browsing. */
    }
    const value = new URLSearchParams(window.location.search).get(name) ?? stored;
    return choices.find((choice) => choice === value) ?? fallback;
  }, [key, name, choices, fallback]);
  const [value, setValue] = useState<T>(read);
  useEffect(() => {
    const update = () => setValue(read());
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, [read]);
  function change(next: T) {
    const url = new URL(window.location.href);
    url.searchParams.set(name, next);
    window.history.replaceState(window.history.state, "", url);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* Private browsing. */
    }
    setValue(next);
  }
  return [value, change] as const;
}
