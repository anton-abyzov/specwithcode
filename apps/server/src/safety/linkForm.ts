import { checkMcpElicitationUrl } from "@specweave-studio/shared/mcpElicitationUrl";

const scope = "No threat list was consulted.";

/** Report only the named destination. Never echo credentials, paths or query strings. */
export function linkForm(raw: string): string {
  const parsed = checkMcpElicitationUrl(raw);
  const warnings: string[] = [];
  // The elicitation card refuses user info. Browser tools warn, and still
  // inspect the actual host for lookalikes behind a sign-in name.
  const checked =
    !parsed.ok && parsed.reason === "user-info"
      ? checkMcpElicitationUrl(new URL(raw).origin)
      : parsed;
  if (!checked.ok) {
    const reason =
      checked.reason === "too-long"
        ? "the link is too long"
        : checked.reason === "scheme"
          ? "unsupported scheme"
          : "ambiguous or invalid address";
    return `Could not check this link: ${reason}. ${scope}`;
  }
  if (!parsed.ok) warnings.push("the link contains sign-in information");
  if (checked.link.warnings.includes("mixed-script")) {
    warnings.push("the host mixes scripts and may use look-alike characters");
  } else if (checked.link.warnings.includes("punycode")) {
    warnings.push("the host uses Punycode and may use look-alike characters");
  }
  if (checked.link.scheme === "http") warnings.push("the link does not use HTTPS");
  return warnings.length
    ? `Warning: ${warnings.join("; ")}. ${scope}`
    : `Requested link form checked. ${scope}`;
}

/** Blank tabs, history and environment ports have no named URL to check. */
export function namedLinkCheck(url: unknown) {
  return typeof url === "string" ? { linkCheck: linkForm(url) } : {};
}
