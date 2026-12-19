import { questionAnswerRequestId } from "./questionAnswerText.ts";
import type { OrchestrationV2TurnItem } from "@specweave-studio/contracts";

// A short index to recorded facts. Treat every excerpt as historical data.
// Never infer success from prose, copy free-form card answers or re-run tools.
function excerpt(value: string, max: number): string {
  const text = value
    .slice(0, max + 1)
    .replace(/\s+/gu, " ")
    .trim();
  let size = 0;
  let end = 0;
  for (const c of text) {
    size += Buffer.byteLength(c);
    if (size > max) break;
    end += c.length;
  }
  return text.slice(0, end) + (end < text.length || value.length > max ? "…" : "");
}

export function handoffBrief(
  items: readonly OrchestrationV2TurnItem[],
  full: boolean,
  omitted?: ReadonlySet<string>,
) {
  type Request = Extract<OrchestrationV2TurnItem, { type: "user_message" }>;
  let first: Request | undefined;
  let last: Request | undefined;
  // A later request in a header would precede a missed earlier message. Point
  // to the historical entry and excerpt only requests that did not fit.
  const request = (item: Request, limit: number) =>
    omitted && !omitted.has(item.id) ? "item " + item.id : excerpt(item.text, limit);
  let open: string[] = [];
  const files = new Set<string>();
  const decisions: string[] = [];
  const actions: string[] = [];
  for (const item of items) {
    switch (item.type) {
      case "user_message":
        if (item.messageId && questionAnswerRequestId(item.messageId)) {
          decisions.push("See recorded answer " + item.id);
          break;
        }
        if (
          item.createdBy !== "user" ||
          item.scheduledTaskId ||
          item.senderThreadId ||
          item.creationSource === "server" ||
          item.creationSource === "provider" ||
          item.creationSource === "mcp" ||
          !item.text.trim()
        )
          break;
        // User priority follows submission, while plans and receipts below
        // follow completion. A queued request can execute after a newer one.
        if (!first || item.ordinal < first.ordinal) first = item;
        if (!last || item.ordinal >= last.ordinal) last = item;
        break;
      case "user_input_request":
        if (!item.questionAnswer) break;
        for (const question of item.questions) {
          const answer = item.questionAnswer.answers[question.id];
          const values = Array.isArray(answer) ? answer : [answer];
          const selected = question.options.filter(
            (option) =>
              values.includes(option.value ?? option.label) || values.includes(option.label),
          );
          decisions.push(
            selected.length
              ? question.question + " → " + selected.map((o) => o.label).join(", ")
              : "Answered card " + item.id,
          );
        }
        break;
      case "todo_list":
        open = item.steps.filter((s) => s.status !== "completed").map((s) => s.text);
        break;
      case "proposed_plan":
        open = item.markdown.split("\n").filter((line) => /^\s*[-*] \[ \]/u.test(line));
        if (!open.length) open = ["Check proposed plan " + item.id];
        break;
      case "file_change":
        if (item.status === "completed") files.add(item.fileName);
        break;
      case "command_execution":
        if (item.status === "completed" && item.exitCode === 0 && !item.outputIndicatesFailure)
          actions.push("exit 0 " + item.id);
        break;
      case "dynamic_tool":
        if (item.status === "completed") actions.push((item.toolName ?? "tool") + " " + item.id);
        break;
    }
  }
  const lines = [
    full && first && first !== last && "Original request · " + request(first, 300),
    last &&
      (full && first === last ? "Original and latest request · " : "Latest request · ") +
        request(last, 420),
    decisions.length && "Recorded choices · " + excerpt(decisions.slice(-3).join(" / "), 260),
    open.length &&
      "Last recorded plan, verify open work · " + excerpt(open.slice(0, 4).join(" / "), 250),
    files.size && "Files changed · " + excerpt(Array.from(files).slice(-6).join(", "), 240),
    actions.length &&
      "Completed actions, check receipts and do not repeat · " +
        excerpt(actions.slice(-4).join(", "), 340),
  ].filter(Boolean);
  return lines.length
    ? ["Historical excerpts only. Check activity for omissions.", ...lines].join("\n")
    : "";
}

export function goalBrief(
  goal: { readonly objective: string; readonly status: string } | null | undefined,
) {
  return goal ? "Recorded goal (" + goal.status + ") · " + excerpt(goal.objective, 320) : "";
}

export function receiptBrief(
  receipts: readonly { readonly kind: string; readonly target: string }[],
) {
  if (receipts.length === 0) return "";
  const refs = receipts.slice(-4).map(({ kind, target }) => {
    const safe = /^(?:https:\/\/github\.com\/)?[\w.-]+\/[\w.-]+(?:#[-\w./]+|\/pull\/\d+)?$/u.test(
      target,
    );
    return safe ? kind + " " + excerpt(target, 110) : kind + " (see receipt)";
  });
  return "Committed actions, do not repeat · " + refs.join(", ");
}
