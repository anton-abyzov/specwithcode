import {
  DesignError,
  EnvironmentId,
  type DesignPage,
  type DesignPreviewDeckResult,
} from "@specweave-studio/contracts";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  capabilities: { designDeckPreview: true } as Record<string, boolean> | undefined,
  query: { data: null, error: null, failure: null } as {
    data: unknown;
    error: string | null;
    failure: unknown;
  },
  asked: [] as unknown[],
  launch: vi.fn(),
  toast: vi.fn(),
  files: { canOpenDefault: true, revealLabel: "Reveal in Finder" as string | undefined },
}));

vi.mock("~/state/entities", () => ({
  useServerConfigs: () =>
    new Map([["deck-host", { environment: { capabilities: state.capabilities } }]]),
}));
vi.mock("~/state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => {
    state.asked.push(atom);
    return atom === null ? { data: null, error: null, failure: null } : state.query;
  },
}));
vi.mock("~/studio/design", () => ({
  design: { previewDeck: (target: unknown) => ({ previewDeck: target }) },
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => state.launch }));
vi.mock("~/state/server", () => ({
  serverEnvironment: { configValueAtom: (id: string) => id },
}));
vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  useAtomValue: (id: string) =>
    id === "deck-host"
      ? {
          availableEditors: state.files.canOpenDefault ? ["file-manager"] : [],
          shellRevealInFileManager: !!state.files.revealLabel,
          shellRevealInFileManagerKind: "finder",
        }
      : null,
}));
vi.mock("~/components/ui/toast", () => ({ toastManager: { add: state.toast } }));
vi.mock("../design/slides/SlideThumbnail", () => ({
  SlideThumbnail: (props: { page: DesignPage }) => <div data-slide-page={props.page.name} />,
}));

import { useFileContextMenu } from "~/fileContextMenu";
import { FilePreviewCard, HostDeckPreview } from "./DeckPreview";
import { hostFilePreview, noPreviewReason } from "./hostFilePreview";

const environmentId = EnvironmentId.make("deck-host");
const DECK = "/Users/me/.specwithcode/m4/evidence/exports/installed-1.0.92-deck.pptx";

const page = (name: string, skipped = false): DesignPage => ({
  id: `p_${name.replace(/\s/g, "")}`,
  name,
  nodes: [
    {
      id: `n_${name.replace(/\s/g, "")}`,
      parentId: null,
      type: "frame",
      name,
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      fill: "#ffffff",
    },
  ],
  ...(skipped ? { skipped: true } : {}),
});
const preview = (overrides: Partial<DesignPreviewDeckResult> = {}): DesignPreviewDeckResult => ({
  pages: [1, 2, 3, 4, 5].map((index) => page(`Slide ${index}`, index === 4)),
  images: {},
  imagesOmitted: 0,
  notImported: [],
  ...overrides,
});

let renderer: ReactTestRenderer | undefined;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.capabilities = { designDeckPreview: true };
  state.query = { data: null, error: null, failure: null };
  state.asked = [];
  state.launch.mockReset().mockResolvedValue({ _tag: "Success" });
  state.toast.mockReset();
  state.files = { canOpenDefault: true, revealLabel: "Reveal in Finder" };
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

const text = () =>
  renderer!.root
    .findAll((node) => typeof node.type === "string")
    .flatMap((node) => node.children.filter((child) => typeof child === "string"))
    .join(" ");
const button = (label: string) =>
  renderer!.root
    .findAllByType("button")
    .find((node) => node.findAll((child) => child.children.includes(label)).length > 0);

it("previews .pptx decks, cards office files and archives, and reads the rest as text", () => {
  expect(hostFilePreview(DECK)).toBe("deck");
  expect(hostFilePreview("/tmp/DECK.PPTX")).toBe("deck");
  expect(hostFilePreview("/tmp/b.docx")).toBe("document");
  expect(hostFilePreview("/tmp/c.xlsx")).toBe("workbook");
  for (const path of ["/tmp/a.key", "/tmp/b.doc", "/tmp/c.xls", "/tmp/d.ppt", "/tmp/e.zip"]) {
    expect(hostFilePreview(path), path).toBe("card");
  }
  for (const path of ["/tmp/Makefile", "/tmp/notes.txt", "/tmp/app.ts", "/tmp/LICENSE"]) {
    expect(hostFilePreview(path), path).toBe("text");
  }
});

it("draws every slide of the deck the host read, a hidden one marked", async () => {
  state.query = { data: preview(), error: null, failure: null };
  await act(async () => {
    renderer = create(<HostDeckPreview environmentId={environmentId} path={DECK} name="deck" />);
  });
  expect(state.asked).toContainEqual({ previewDeck: { environmentId, input: { path: DECK } } });
  const slides = renderer!.root.findAll(
    (node) => typeof node.type === "string" && node.props["data-deck-slide"] !== undefined,
  );
  expect(
    slides.map(
      (node) =>
        node.findAll((child) => child.props["data-slide-page"] !== undefined)[0]!.props[
          "data-slide-page"
        ],
    ),
  ).toEqual(["Slide 1", "Slide 2", "Slide 3", "Slide 4", "Slide 5"]);
  // The rail has a thumbnail per slide; the one pressed is current.
  const thumb = (index: number) => renderer!.root.findByProps({ "data-deck-thumb": index });
  expect(thumb(1).props["aria-current"]).toBe("true");
  await act(async () => thumb(3).props.onClick());
  expect(thumb(3).props["aria-current"]).toBe("true");
  expect(thumb(1).props["aria-current"]).toBeUndefined();
  expect(text()).toContain("5 slides");
  expect(text()).toContain("Hidden slide");
  expect(text()).not.toContain("Failed to read file");
});

it("turns a deck that cannot be previewed into a card that opens it in its app", async () => {
  state.query = {
    data: null,
    error: "The deck has no slides.",
    failure: new DesignError({ code: "invalid", detail: "The deck has no slides." }),
  };
  await act(async () => {
    renderer = create(
      <HostDeckPreview
        environmentId={environmentId}
        path={DECK}
        name="installed-1.0.92-deck.pptx"
      />,
    );
  });
  expect(text()).toContain("No preview: The deck has no slides.");
  expect(text()).toContain(DECK);
  await act(async () => button("Open in default app")!.props.onClick());
  await act(async () => button("Reveal in Finder")!.props.onClick());
  expect(state.launch.mock.calls).toEqual([
    [{ environmentId, input: { cwd: DECK, editor: "file-manager" } }],
    [{ environmentId, input: { cwd: DECK, editor: "file-manager", reveal: true } }],
  ]);
});

it("passes a mounted file unchanged to its host and reports failed actions", async () => {
  const cwd = "/Volumes/Test Drive/Sample file.bin";
  state.launch.mockResolvedValue({ _tag: "Failure" });
  await act(async () => {
    renderer = create(
      <FilePreviewCard
        environmentId={environmentId}
        path={cwd}
        name="Sample file.bin"
        reason="No preview"
      />,
    );
  });
  await act(async () => button("Open in default app")!.props.onClick());
  await act(async () => button("Reveal in Finder")!.props.onClick());
  expect(state.launch.mock.calls).toEqual([
    [{ environmentId, input: { cwd, editor: "file-manager" } }],
    [{ environmentId, input: { cwd, editor: "file-manager", reveal: true } }],
  ]);
  expect(state.toast.mock.calls.map(([toast]) => toast.title)).toEqual([
    "Could not open file",
    "Unable to reveal file",
  ]);
});

it("asks nothing of a server too old to preview decks, and says so", async () => {
  state.capabilities = {};
  await act(async () => {
    renderer = create(<HostDeckPreview environmentId={environmentId} path={DECK} name="deck" />);
  });
  expect(state.asked).toEqual([null]);
  expect(text()).toContain("too old to preview decks");
  expect(button("Open in default app")).toBeDefined();
});

it("offers the path to copy when the host cannot open files", async () => {
  state.files = { canOpenDefault: false, revealLabel: undefined };
  await act(async () => {
    renderer = create(
      <FilePreviewCard
        environmentId={environmentId}
        path="/tmp/talk.key"
        name="talk.key"
        reason={noPreviewReason("talk.key")}
      />,
    );
  });
  expect(button("Open in default app")).toBeUndefined();
  expect(button("Copy path")).toBeDefined();
});

it("refuses relative paths, traversal and targets from another machine before dispatch", async () => {
  function Probe() {
    const files = useFileContextMenu(environmentId);
    return (
      <button
        onClick={async () => {
          await files.activate("open", { environmentId, hostPath: "relative.txt" });
          await files.activate("reveal-in-folder", { environmentId, hostPath: "/tmp/../file" });
          await files.activate("open", {
            environmentId: EnvironmentId.make("other-host"),
            hostPath: "/tmp/file",
          });
        }}
      >
        Try
      </button>
    );
  }
  await act(async () => {
    renderer = create(<Probe />);
  });
  await act(async () => renderer!.root.findByType("button").props.onClick());
  expect(state.launch).not.toHaveBeenCalled();
  expect(state.toast).toHaveBeenCalledTimes(3);
});
