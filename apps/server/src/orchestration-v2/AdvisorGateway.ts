import type { OrchestrationV2ProviderFailure } from "@specweave-studio/contracts";

const CODE = "advisor_gateway_502";
const PREFIX = "Agent execution error: ";
const STREAM = "iterateResponseStream: invalid stream chunk: ";

/**
 * Antigravity can end the ACP prompt normally with only a raw gateway
 * diagnostic. Match the entire envelope, including its optional identical
 * second copy. A quoted status line, prose or a code block is still advice.
 */
export function advisorGatewayFailure(
  text: string,
  source: "reply" | "rejection" = "reply",
): OrchestrationV2ProviderFailure | null {
  if (text.length > 8192) return null;
  const reply = text.trim().replaceAll("\r\n", "\n");
  const wrapped = reply.startsWith(PREFIX);
  if (!wrapped && source === "reply") return null;
  const stream = wrapped ? reply.slice(PREFIX.length) : reply;
  if (!stream.startsWith(STREAM)) return null;
  const copies = stream.split(": " + STREAM);
  const first = copies[0]!;
  if (copies.length > 2 || (copies.length === 2 && copies[1] !== first.slice(STREAM.length)))
    return null;
  const [status, ...headers] = first.slice(STREAM.length).split("\n");
  if (!/^HTTP\/(?:1\.[01]|2(?:\.0)?) 502(?: Bad Gateway)?$/.test(status ?? "")) return null;
  if (
    !headers.some((line) => /^(?:Content-Type|Content-Length|Transfer-Encoding): /i.test(line)) ||
    !headers.every((line) =>
      /^(?:Content-Length: \d+|(?:Server|Date|Content-Type|Connection|Keep-Alive|Alt-Svc|Cache-Control|Via|Transfer-Encoding|Vary|Retry-After|Content-Encoding|CF-Ray|CF-Cache-Status|Strict-Transport-Security|X-[a-z0-9-]+): [^\r\n]+)$/i.test(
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
