/** Split only two independent, explicit imperatives. Never turn a quoted example into a send. */
export function parallelRequest(words: string) {
  if (
    /["“”‘’'\n\r;]|\b(?:not|never|instead|unless|then|except|without|don't|cancel|stop|if|send|publish|upload|delete|click|type)\b/i.test(
      words,
    )
  )
    return null;
  const trailing = /\s+(?:simultaneously|at the same time|in parallel)[.!]?$/i;
  const parts = words
    .trim()
    .replace(/^please\s+/i, "")
    .replace(trailing, "")
    .split(
      trailing.test(words.trim())
        ? /,?\s+and\s+/i
        : /,?\s+(?:while(?: you)?|(?:and )?(?:in parallel|at the same time|simultaneously),?|and in the background,?)\s+/i,
    );
  if (parts.length !== 2) return null;
  for (const [front, back] of [
    [parts[0]!, parts[1]!],
    [parts[1]!, parts[0]!],
  ] as const) {
    if (
      !/^(?:play (?:a game of )?chess|(?:open|launch|draw|sketch|play) [\p{L}\p{N} .-]+)[.!]?$/iu.test(
        front,
      ) ||
      !/^(?:make|draft|create|prepare|write|build) (?:an? |the |my |some |\d+ )?(?:presentation(?: slide)?|slides?|slide deck|document|report|outline|deck)\b/i.test(
        back,
      ) ||
      /\b(?:and (?:open|start|launch|run|play)|use (?:the )?(?:screen|mouse|keyboard)|in (?:keynote|powerpoint))\b/i.test(
        back,
      )
    )
      continue;
    return { foreground: front, background: back };
  }
  return null;
}

export function pendingWatch(words: string) {
  return /^(?:please )?(?:watch|monitor|keep watching)\b/i.test(words.trim());
}

export function watchPhotoBooth(words: string) {
  return /^(?:please )?(?:watch|monitor|keep watching) (?:the )?photo\s*boo(?:th|st|t)(?: preview| window)?(?:[,.!]?\s+(?:and |for |until |while |to |tell |let |guide ).+|[.!]?)$/i.test(
    words.trim(),
  );
}
