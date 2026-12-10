// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { CoordinatorReplySources } from "./CoordinatorReplySources";
it("opens the scoped source without toggling its enclosing disclosure", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const open = vi.fn();
  await act(async () =>
    root.render(
      <details>
        <summary>
          Checked{" "}
          <CoordinatorReplySources
            inline
            sources={[
              {
                kind: "thread",
                threadId: "same-id",
                environmentId: "remote",
                title: "Remote worker",
              },
            ]}
            onOpenThread={open}
          />
        </summary>
        Expanded
      </details>,
    ),
  );
  await act(async () => host.querySelector("button")!.click());
  expect(open).toHaveBeenCalledWith("same-id", "remote");
  expect(host.querySelector("details")!.open).toBe(false);
  await act(async () => root.unmount());
  host.remove();
});
it("leaves unavailable remote sources explicit and inert", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const open = vi.fn();
  await act(async () =>
    root.render(
      <CoordinatorReplySources
        sources={[
          { kind: "thread", threadId: "same-id", environmentId: "offline", title: "Remote worker" },
        ]}
        onOpenThread={open}
        canOpenThread={() => false}
      />,
    ),
  );
  const button = host.querySelector("button")!;
  expect(button.disabled).toBe(true);
  expect(button.textContent).toContain("unavailable");
  await act(async () => button.click());
  expect(open).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
