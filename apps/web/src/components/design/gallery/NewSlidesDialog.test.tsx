// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { PROJECTS, SYSTEMS } from "../systems/fixtureData";
import { NewDesignDialog, type NewDesignRequest } from "./NewDesignDialog";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

describe("Slides in Make something new (AC-01)", () => {
  it("the slides dialog creates a slides document in the chosen owner", async () => {
    const onCreate = vi.fn(async (_request: NewDesignRequest) => null);
    act(() =>
      root.render(
        <NewDesignDialog
          kind="slides"
          open
          onOpenChange={() => undefined}
          projects={PROJECTS}
          systems={SYSTEMS}
          onCreate={onCreate}
        />,
      ),
    );
    await flush();
    const dialog = document.querySelector("[data-testid=new-design-dialog]")!;
    expect(dialog.getAttribute("data-kind")).toBe("slides");
    expect(dialog.textContent).toContain("New slides");
    const submit = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Create slides",
    )!;
    await act(async () => submit.click());
    await flush();
    expect(onCreate).toHaveBeenCalledWith({
      kind: "slides",
      owner: { kind: "playground" },
      title: "Untitled slides",
      designSystem: null,
      designSystemName: null,
      found: null,
    });
  });
});
