/** Thread shells for the fixture, published by main.tsx (dates for the finders' date clues). */
export function useThreadShells(): ReadonlyArray<unknown> {
  return (window as unknown as { fixtureShells?: ReadonlyArray<unknown> }).fixtureShells ?? [];
}
