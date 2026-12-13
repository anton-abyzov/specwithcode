// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { setLocalePreference, loadLocaleCatalogs, SUPPORTED_LOCALES } from "~/i18n";

import { PreviewUnreachable } from "./PreviewUnreachable";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const render = (description: string, onReload = vi.fn()) => {
  act(() => {
    root.render(
      <PreviewUnreachable
        url="http://localhost:5173/app"
        code={-102}
        description={description}
        onReload={onReload}
      />,
    );
  });
  return onReload;
};

const button = (text: string) => {
  const found = [...container.querySelectorAll("button")].find(
    (element) => element.textContent === text,
  );
  if (found === undefined) throw new Error(`no button "${text}"`);
  return found;
};

// Languages other than English load on demand; have them all ready for these checks.
beforeAll(() => Promise.all(SUPPORTED_LOCALES.map(loadLocaleCatalogs)));

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setLocalePreference("en");
});

describe("PreviewUnreachable", () => {
  it("shows the English page with the host and the friendly error", () => {
    setLocalePreference("en");
    const onReload = render("ERR_CONNECTION_REFUSED");
    expect(container.querySelector("h1")?.textContent).toBe("This site can't be reached");
    expect(container.textContent).toContain("localhost:5173: Connection refused.");
    expect(container.textContent).toContain("ERR_CONNECTION_REFUSED");

    act(() => button("Details").click());
    expect(container.textContent).toContain("Try:");
    expect(container.textContent).toContain("Confirming the dev server is running");
    expect(button("Hide details")).toBeDefined();

    act(() => button("Reload").click());
    expect(onReload).toHaveBeenCalledOnce();
  });

  it("translates the page and the friendly error", () => {
    setLocalePreference("ru");
    render("ERR_CONNECTION_REFUSED");
    expect(container.querySelector("h1")?.textContent).toBe("Не удается открыть сайт");
    expect(container.textContent).toContain("localhost:5173: В подключении отказано.");
    expect(button("Перезагрузить")).toBeDefined();

    act(() => button("Подробности").click());
    expect(container.textContent).toContain("Попробуйте:");
    expect(container.textContent).toContain("Проверить подключение");
  });

  it("keeps an unknown error code as it came", () => {
    setLocalePreference("de");
    render("ERR_SOMETHING_NEW");
    expect(container.textContent).toContain("localhost:5173: ERR_SOMETHING_NEW.");
  });
});
