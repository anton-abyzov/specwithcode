import { expect, it } from "vite-plus/test";
import { formView } from "./formView.ts";
it("lists questions and choices as text without a submission target or responses", () => {
  const html = formView({
    kind: "form",
    v: 1,
    title: "Survey",
    items: [
      { id: "a", type: "choice", required: true, title: "<script>Choose", options: ["A & B", "C"] },
    ],
    responses: { sheet: "answers.sheet.json" },
  });
  expect(html).toContain("&lt;script&gt;Choose (required)");
  expect(html).toContain("A &amp; B");
  expect(html).not.toMatch(/<script|<form|answers/);
});
