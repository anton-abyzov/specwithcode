// @vitest-environment jsdom
import type { AuthSessionState } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  linkCode: null as string | null,
  strip: vi.fn(),
  submit: vi.fn(),
  hostedRequest: null as { host: string; token: string; label: string } | null,
  connect: vi.fn(),
}));
vi.mock("../../environments/primary", () => ({
  peekPairingTokenFromUrl: () => mocks.linkCode,
  stripPairingTokenFromUrl: mocks.strip,
  submitServerAuthCredential: mocks.submit,
}));
vi.mock("../../connection/onboarding", () => ({ connectPairing: {} }));
vi.mock("../../hostedPairing", () => ({ readHostedPairingRequest: () => mocks.hostedRequest }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.connect }));
vi.mock("./DeviceSignInRequestPanel", () => ({
  DeviceSignInRequestPanel: () => <section data-testid="ask-to-sign-in">Ask to sign in</section>,
}));

import { HostedPairingRouteSurface, PairingRouteSurface } from "./PairingRouteSurface";

type Auth = AuthSessionState["auth"];
const withCodes = { bootstrapMethods: ["one-time-token"] } as unknown as Auth;
const desktopOnly = { bootstrapMethods: ["desktop-bootstrap"] } as unknown as Auth;

/** The words a person at this page should never have to read. */
const PLUMBING = /\b(environment|backend|host|secret)s?\b/i;

let root: Root;
let container: HTMLDivElement;
const onAuthenticated = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.linkCode = null;
  mocks.hostedRequest = null;
  mocks.submit.mockResolvedValue(undefined);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const show = (auth: Auth, initialErrorMessage?: string) =>
  act(async () =>
    root.render(
      <PairingRouteSurface
        auth={auth}
        onAuthenticated={onAuthenticated}
        {...(initialErrorMessage ? { initialErrorMessage } : {})}
      />,
    ),
  );
const text = () => container.textContent ?? "";
const codeSection = () => container.querySelector<HTMLDetailsElement>('[data-testid="pair-code"]')!;
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((element) => element.textContent === label);

describe("the page at a computer's address", () => {
  it("opens the code field when it is the only way in", async () => {
    await show(desktopOnly);
    expect(container.querySelector('[data-testid="ask-to-sign-in"]')).toBeNull();
    expect(codeSection().open).toBe(true);
    expect(text()).toContain("opened from its desktop app");
  });

  it("opens the code field on an error it has to show", async () => {
    await show(withCodes, "That code has expired.");
    expect(codeSection().open).toBe(true);
    expect(codeSection().textContent).toContain("That code has expired.");
  });

  it("uses the code a pairing link brought, once, and takes it out of the address", async () => {
    mocks.linkCode = "ABCD-1234";
    await show(withCodes);
    expect(mocks.strip).toHaveBeenCalledTimes(1);
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    expect(mocks.submit).toHaveBeenCalledWith("ABCD-1234");
    expect(onAuthenticated).toHaveBeenCalledTimes(1);
    expect(codeSection().open).toBe(true);
  });

  it("shows why a pasted code did not work, with the field open", async () => {
    mocks.submit.mockRejectedValue(new Error("That code was already used."));
    await show(withCodes);
    const section = codeSection();
    const input = section.querySelector<HTMLInputElement>("#pairing-token")!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(input, "WRONG");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      section
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mocks.submit).toHaveBeenCalledWith("WRONG");
    expect(onAuthenticated).not.toHaveBeenCalled();
    expect(section.open).toBe(true);
    expect(section.textContent).toContain("That code was already used.");
    expect(button("Continue")?.disabled).toBe(false);
  });
});

describe("a pairing link opened on the hosted page", () => {
  it("says computer and address, in plain words, through success", async () => {
    mocks.hostedRequest = { host: "https://box.example:3773", token: "ABCD", label: "Office Mac" };
    mocks.connect.mockResolvedValue({ _tag: "Success", value: undefined });
    await act(async () => root.render(<HostedPairingRouteSurface />));
    expect(mocks.connect).toHaveBeenCalledWith({
      host: "https://box.example:3773",
      pairingCode: "ABCD",
    });
    expect(text()).toContain("Computer paired");
    expect(text()).toContain("Office Mac is saved in this browser.");
    expect(text()).toContain("Address: https://box.example:3773");
    expect(text()).not.toMatch(PLUMBING);
  });

  it("says what is missing from a broken link", async () => {
    await act(async () => root.render(<HostedPairingRouteSurface />));
    expect(text()).toContain("Pairing failed");
    expect(text()).toContain("This pairing link is missing the computer's address or its code.");
    expect(text()).not.toMatch(PLUMBING);
    expect(mocks.connect).not.toHaveBeenCalled();
  });
});
