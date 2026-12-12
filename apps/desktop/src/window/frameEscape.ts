/** A plain Escape press: not a shortcut and not a held key's repeat (1777). */
export function isPlainEscapeDown(
  input: Pick<
    Electron.Input,
    "type" | "key" | "isAutoRepeat" | "isComposing" | "meta" | "control" | "alt" | "shift"
  >,
): boolean {
  return (
    input.type === "keyDown" &&
    input.key === "Escape" &&
    !input.isAutoRepeat &&
    !input.isComposing &&
    !input.meta &&
    !input.control &&
    !input.alt &&
    !input.shift
  );
}
