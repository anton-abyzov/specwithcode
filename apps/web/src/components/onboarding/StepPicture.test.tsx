// @vitest-environment jsdom
// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that reads its stylesheet.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that reads its stylesheet.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { STEP_PICTURE_KEYS, StepPicture, type StepPictureStep } from "./StepPicture";

const indexCss = NodeFS.readFileSync(
  NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "./setupMotion.css"),
  "utf8",
);

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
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

const STEPS: readonly StepPictureStep[] = ["connect", "agents", "access", "projects"];

it("marks everything that moves for the setup motion rules, reduced motion included", async () => {
  for (const step of STEPS) {
    await act(async () => root.render(<StepPicture step={step} lit={STEP_PICTURE_KEYS[step]} />));
    const moving = container.querySelectorAll(
      "[data-setup-thread], [data-setup-slack], [data-setup-glow]",
    );
    expect(moving.length).toBeGreaterThan(0);
    for (const element of moving) expect(element.getAttribute("data-motion")).toBe("setup");
  }
  // Transitions only, which run once per change; no keyframes, so nothing loops.
  const pictureRules = indexCss.slice(indexCss.indexOf('[data-slot="step-picture"]'));
  for (const selector of ["[data-setup-thread]", "[data-setup-slack]", "[data-setup-glow]"]) {
    const rule = pictureRules.slice(pictureRules.indexOf(`${selector} {`));
    const body = rule.slice(0, rule.indexOf("}"));
    expect(body, selector).toMatch(/transition: (stroke-dashoffset|opacity) var\(--motion-/);
    expect(body, selector).not.toMatch(/animation/);
  }
  const reduced = indexCss.slice(indexCss.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
  // Only what is marked: motion that is not setup's (a spinner in a step) keeps running.
  expect(reduced).toMatch(/\[data-motion="setup"\],\s*\[data-motion="setup"\]::before,/);
  expect(reduced).not.toContain('[data-motion="setup"] *');
  // The entrances play only where motion is welcome.
  const entrance = indexCss.indexOf('[data-setup-entry="first"][data-slot="setup-step"] > * {');
  expect(
    indexCss.lastIndexOf("@media (prefers-reduced-motion: no-preference)", entrance),
  ).toBeGreaterThan(indexCss.indexOf("--motion-soft:"));
  expect(reduced).toMatch(/animation: none !important;\s*transition: none !important;/);
});
