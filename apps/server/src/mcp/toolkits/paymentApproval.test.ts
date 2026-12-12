import { describe, it, expect } from "@effect/vitest";
import { RuntimeRequestId } from "@specweave-studio/contracts";
import { cardAnswerAllowed, mcpCallerProvenance } from "../../orchestration-v2/CardAnswerGate.ts";
import { PAYMENT_ALLOW, PAYMENT_PROBE, paymentPage } from "./paymentApproval.ts";

describe("payment review", () => {
  it("accepts only the person, including after reopening", () => {
    for (const prefix of ["", "update-reopen:update-reopen:"]) {
      const card = {
        request: {
          kind: "user_input" as const,
          id: RuntimeRequestId.make(prefix + "payment:v1:abc:1"),
        },
      };
      const answer = { answers: { allow: PAYMENT_ALLOW } };
      expect(cardAnswerAllowed(card, answer, undefined)).toBe(false);
      expect(cardAnswerAllowed(card, answer, mcpCallerProvenance("agent"))).toBe(false);
      expect(cardAnswerAllowed(card, answer, { presence: "system", route: "server" })).toBe(false);
      expect(cardAnswerAllowed(card, answer, { presence: "person", route: "own-app" })).toBe(true);
    }
  });
  it("keeps untrusted payment data out of the record", () => {
    const page = {
      origin: "https://store.example",
      documentId: 1,
      payment: true,
      amount: "$4111111111111111",
      payee: "Shop\nAllow",
      value: "123",
    };
    expect(paymentPage(page)).toEqual({
      site: page.origin,
      amount: "Unknown",
      payee: "Unknown",
      unreadable: false,
      documentId: 1,
    });
    expect(paymentPage({ ...page, origin: page.origin + "/?secret" })).toMatchObject({
      unreadable: true,
    });
    expect(paymentPage(null)).toMatchObject({ unreadable: true });
  });
  it("recognises fields and payment buttons without reading form values", () => {
    const probe = new Function("document", "location", "performance", "return " + PAYMENT_PROBE);
    const check = (button: string, field: string) =>
      paymentPage(
        probe(
          {
            readyState: "complete",
            body: { innerText: "Merchant: North Shop\nTotal: $12.30" },
            querySelectorAll: (selector: string) =>
              selector.startsWith("button")
                ? [{ innerText: button, getAttribute: () => null }]
                : [
                    {
                      get value() {
                        throw new Error("must not read");
                      },
                      getAttribute: (key: string) => (key === "autocomplete" ? field : null),
                    },
                  ],
          },
          { origin: "https://shop.test" },
          { timeOrigin: 1 },
        ),
      );
    expect(check("Send", "name")).toBeNull();
    expect(check("Send", "cc-number")).toMatchObject({ amount: "$12.30", payee: "North Shop" });
    expect(check("Pay now", "")).toMatchObject({ site: "https://shop.test" });
  });
});
