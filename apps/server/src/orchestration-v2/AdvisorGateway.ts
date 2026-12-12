import type { OrchestrationV2ProviderFailure } from "@specweave-studio/contracts";

const CODE = "advisor_gateway_502";
const PREFIX = "Agent execution error: ";
const STREAM = "iterateResponseStream: invalid stream chunk: ";

/**
 * Antigravity can end the ACP prompt normally with only a raw gateway
 * diagnostic. Match the entire envelope, including its optional identical
 * second copy. A quoted status line, prose or a code block is still advice.
 */
export function advisorGatewayFailure(text: string): OrchestrationV2ProviderFailure | null {
  if (text.length > 8192) return null;
  const reply = text.trim().replaceAll("\r\n", "\n");
  if (!reply.startsWith(PREFIX + STREAM)) return null;
  const copies = reply.slice(PREFIX.length).split(": " + STREAM);
  const first = copies[0]!;
  if (copies.length > 2 || (copies.length === 2 && copies[1] !== first.slice(STREAM.length)))
    return null;
  const [status, ...headers] = first.slice(STREAM.length).split("\n");
  if (!/^HTTP\/(?:1\.[01]|2(?:\.0)?) 502(?: Bad Gateway)?$/.test(status ?? "")) return null;
  if (
    !headers.some((line) => /^Content-(?:Type|Length): /i.test(line)) ||
    !headers.every((line) =>
      /^(?:Content-Length: \d+|(?:Server|Date|Content-Type|Connection|Keep-Alive|X-[a-z0-9-]+): [^\r\n]+)$/i.test(
        line,
      ),
    )
  )
    return null;
  return {
    class: "provider_error",
    code: CODE,
    message: "The advisor provider returned HTTP 502 Bad Gateway.",
    retryable: null,
  };
}

export function isAdvisorGatewayFailure(failure: OrchestrationV2ProviderFailure | null): boolean {
  return failure?.class === "provider_error" && failure.code === CODE;
}
