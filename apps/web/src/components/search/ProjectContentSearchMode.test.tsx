import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const chunk = vi.hoisted(() => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release, props: [] as Array<{ initialQuery?: string }> };
});

vi.mock("../CommandPaletteContent", () => ({ CommandPaletteContent: "section" }));
// The search dialog's chunk stays held until the test releases it.
vi.mock("./ProjectContentSearchDialog", async () => {
  await chunk.gate;
  return {
    ProjectContentSearchDialog: (props: { initialQuery?: string }) => {
      chunk.props.push(props);
      return "dialog";
    },
  };
});

const { ProjectContentSearchMode } = await import("./ProjectContentSearchMode");

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

it("keeps what is typed while the dialog loads and hands it over as the first query", async () => {
  const onOpenChange = vi.fn();
  await act(async () => {
    renderer = create(<ProjectContentSearchMode onOpenChange={onOpenChange} />);
  });
  const field = () => renderer!.root.findByType("section");
  expect(field().props.value).toBe("");
  await act(async () => field().props.onValueChange("ro"));
  await act(async () => field().props.onValueChange("rou"));
  expect(field().props.value).toBe("rou");
  expect(chunk.props).toHaveLength(0);

  await act(async () => {
    chunk.release();
    await chunk.gate;
  });
  await act(async () => undefined);
  expect(renderer!.toJSON()).toBe("dialog");
  expect(chunk.props.at(-1)?.initialQuery).toBe("rou");
});
