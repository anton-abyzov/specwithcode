import type { FormDocument } from "@specweave-studio/shared/officeForm";
import { escapeHtml, page } from "./indexPage.ts";

export function formView(form: FormDocument) {
  const description = (value?: string) => (value ? `<p>${escapeHtml(value)}</p>` : "");
  return page(
    form.title,
    description(form.description) +
      form.items
        .map((item) => {
          const options = item.options ? [...item.options, ...(item.other ? ["Other"] : [])] : [];
          const scale = item.scale;
          return `<section><h2>${escapeHtml(item.title)}${item.required ? " (required)" : ""}</h2>${description(item.description)}
    ${options.length ? `<ul>${options.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ul>` : ""}
    ${scale ? description(`${scale.min} ${scale.minLabel ?? ""} to ${scale.max} ${scale.maxLabel ?? ""}`) : ""}</section>`;
        })
        .join(""),
  );
}
