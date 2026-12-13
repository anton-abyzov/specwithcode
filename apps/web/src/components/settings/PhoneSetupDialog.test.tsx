import { act, type ReactNode } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { PhoneSetupDialog } from "./PhoneSetupDialog";

const { passthrough } = vi.hoisted(() => ({
  passthrough: ({ children }: { children?: unknown }) => children as ReactNode,
}));
vi.mock("../ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? <div>{children}</div> : null,
  DialogDescription: passthrough,
  DialogFooter: passthrough,
  DialogHeader: passthrough,
  DialogPanel: passthrough,
  DialogPopup: passthrough,
  DialogTitle: passthrough,
}));
vi.mock("../ui/qr-code", () => ({ QRCodeSvg: () => null }));
vi.mock("../ui/button", () => ({
  Button: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => (
    <button onClick={onClick}>{children}</button>
  ),
}));

const tailnetAddress = {
  httpBaseUrl: "https://mac.tailnet-example.ts.net/",
  hint: "tailnet",
} as never;

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

type Props = Parameters<typeof PhoneSetupDialog>[0];

function render(props: Partial<Props> = {}) {
  act(() => {
    renderer = create(
      <PhoneSetupDialog
        open
        onOpenChange={() => {}}
        address={tailnetAddress}
        code={null}
        canPair
        isCreating={false}
        error={null}
        hasAccessControls
        onShowAccessSettings={() => {}}
        onGenerate={() => {}}
        onCopyAddress={() => {}}
        onCopyCode={() => {}}
        {...props}
      />,
    );
  });
  return renderer!;
}

const text = (r: ReactTestRenderer) => JSON.stringify(r.toJSON());
const buttons = (r: ReactTestRenderer) =>
  r.root.findAllByType("button").map((node) => String(node.props.children));
const button = (r: ReactTestRenderer, label: string) =>
  r.root.find((node) => node.type === "button" && node.props.children === label);

it("cannot make a code in a window without leave to", () => {
  const r = render({ canPair: false });
  expect(text(r)).toContain("This window cannot create pairing codes.");
  expect(buttons(r)).toEqual(["Copy computer address"]);
});
