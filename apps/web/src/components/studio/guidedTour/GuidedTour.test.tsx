// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const router = vi.hoisted(() => ({
  navigate: vi.fn(async ({ to }: { to: string; replace?: boolean }) => {
    window.history.replaceState(null, "", to);
  }),
  replace: vi.fn((to: string) => window.history.replaceState(null, "", to)),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => router.navigate,
  useRouter: () => ({ history: { replace: router.replace } }),
}));

import { QuickGuides } from "../QuickGuides";
import { onDesktopMenuAction } from "./desktopMenuActions";
import { GuidedTourHost, TARGET_WAIT_MS } from "./GuidedTour";
import { GUIDED_TOUR_STEPS } from "./guidedTour.logic";
import { endGuidedTour, getGuidedTourState, startGuidedTour } from "./guidedTourStore";
import { getMainAppHref, setMainAppHref } from "../../sidebar/mainAppLocation";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const card = () => document.querySelector<HTMLElement>("[data-guided-tour-card]");
const overlay = () => document.querySelector<HTMLElement>("[data-guided-tour-overlay]");
const button = (name: string) =>
  [...(card()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === name)!;
const key = (name: string) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
  });

/** Puts one element on the page for every step's first target, as the real pages would. */
function drawTargets() {
  const page = document.createElement("div");
  page.dataset.fakePage = "";
  page.innerHTML = `
    <h2 id="sws-side-projects">Projects</h2>
    <div data-settings-nav-group="Projects">Projects</div>
    <div data-settings-nav-group="App">App</div>
    <section id="project-skills"><div data-settings-scroll-target>Skills</div></section>
    <div data-testid="skill-update-center"><div>search</div></div>
    <div data-testid="skills-table">table</div>
    <section id="model-track-daily"><header>Daily</header></section>
    <section id="model-track-complex"><header>Complex</header></section>
    <section id="model-track-review"><header>Review</header></section>
    <button data-guided-tour="new-chat">New chat</button>
    <section id="machines"><div data-settings-scroll-target>Machines</div></section>
    <section id="handoff-mode"><div data-settings-scroll-target>Moving</div></section>
    <div id="guided-tour">Guided tour</div>`;
  document.body.append(page);
  return page;
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.pushState(null, "", "/somewhere?tab=1");
  // jsdom lays nothing out; give every element a box so targets count as shown.
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  Element.prototype.scrollIntoView = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  router.navigate.mockClear();
  router.replace.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  endGuidedTour();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function settle(ms = 150) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("guided tour host (1486)", () => {
  it("never opens on its own", async () => {
    await act(async () => root.render(<GuidedTourHost />));
    expect(overlay()).toBeNull();
  });

  it("walks every step with Next and Back, spotlighting each target (AC-01, AC-02)", async () => {
    drawTargets();
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    expect(card()?.getAttribute("role")).toBe("dialog");
    expect(card()?.textContent).toContain("Step 1 of 14");
    expect(button("Back").disabled).toBe(true);
    expect(document.activeElement).toBe(button("Next"));

    const seen: string[] = [];
    for (let at = 0; at < GUIDED_TOUR_STEPS.length; at++) {
      const step = GUIDED_TOUR_STEPS[at]!;
      expect(overlay()?.dataset.tourStep).toBe(step.id);
      expect(window.location.pathname).toBe(step.route);
      expect(overlay()?.dataset.tourTarget).toBe(at === 0 ? "none" : "found");
      if (at > 0) expect(document.querySelector("[data-guided-tour-spotlight]")).not.toBeNull();
      seen.push(step.id);
      if (at < GUIDED_TOUR_STEPS.length - 1) {
        await act(async () => button("Next").click());
        await settle();
      }
    }
    expect(seen).toHaveLength(14);
    expect(button("Done")).toBeDefined();

    await act(async () => button("Back").click());
    await settle();
    expect(overlay()?.dataset.tourStep).toBe("hand-off");
    await key("ArrowLeft");
    await settle();
    expect(overlay()?.dataset.tourStep).toBe("machines");
    await key("ArrowRight");
    await settle();
    expect(overlay()?.dataset.tourStep).toBe("hand-off");
  });

  it("Skip tour and Esc end it and return to where it started (AC-04)", async () => {
    drawTargets();
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    await act(async () => button("Next").click());
    await settle();
    await act(async () => button("Skip tour").click());
    expect(overlay()).toBeNull();
    expect(router.replace).toHaveBeenLastCalledWith("/somewhere?tab=1");

    await act(async () => startGuidedTour());
    await settle();
    const pageEscape = vi.fn();
    document.addEventListener("keydown", pageEscape);
    await key("Escape");
    expect(overlay()).toBeNull();
    expect(pageEscape).not.toHaveBeenCalled();
    expect(getGuidedTourState().open).toBe(false);
  });

  it("covers the page with a hidden layer above it (AC-04; real hit tests are in the headless walk)", async () => {
    const page = drawTargets();
    const clicked = vi.fn();
    page.querySelector("[data-guided-tour='new-chat']")!.addEventListener("click", clicked);
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    const layer = overlay()!.firstElementChild as HTMLElement;
    expect(layer.getAttribute("aria-hidden")).toBe("true");
    // A full-window layer above the page; the headless walk checks what a real click hits.
    expect(overlay()!.className).toContain("fixed inset-0");
    expect(layer.className).toContain("inset-0");
    expect(clicked).not.toHaveBeenCalled();
  });

  it("stays usable when a modal such as Settings opens over the page (AC-02)", async () => {
    drawTargets();
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    const tourRoot = document.querySelector<HTMLElement>("[data-guided-tour-root]")!;
    // What a Base UI modal does on open: adds its portal last and hides the rest.
    const modal = document.createElement("div");
    await act(async () => {
      document.body.append(modal);
      tourRoot.setAttribute("aria-hidden", "true");
      card()!.lastElementChild!.setAttribute("aria-hidden", "true");
      await Promise.resolve();
    });
    expect(document.body.lastElementChild).toBe(tourRoot);
    expect(tourRoot.hasAttribute("aria-hidden")).toBe(false);
    expect(card()!.lastElementChild!.hasAttribute("aria-hidden")).toBe(false);
    expect(document.querySelector("[data-guided-tour-decor]")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
  });

  it("lets no key reach the app under it, and still takes its own (AC-04)", async () => {
    drawTargets();
    const pageKeys = vi.fn();
    // Like the sidebar's Mod+B: a window capture listener added before the tour opens.
    window.addEventListener("keydown", pageKeys, true);
    window.addEventListener("keydown", pageKeys);
    document.addEventListener("keydown", pageKeys, true);
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    for (const init of [
      { key: "k", metaKey: true },
      { key: "A", metaKey: true, altKey: true, shiftKey: true },
      { key: "[", metaKey: true },
      { key: "b", metaKey: true },
      { key: "a" },
      { key: "Enter" },
    ]) {
      const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      await act(async () => {
        document.body.dispatchEvent(event);
      });
      // Typing outside the card does nothing at all.
      expect(event.defaultPrevented, init.key).toBe(true);
    }
    expect(pageKeys).not.toHaveBeenCalled();
    // Enter on a focused tour button keeps its default, so the button is pressed.
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => {
      button("Next").dispatchEvent(enter);
    });
    expect(enter.defaultPrevented).toBe(false);
    await key("ArrowRight");
    await settle();
    expect(overlay()?.dataset.tourStep).toBe("projects");
    expect(pageKeys).not.toHaveBeenCalled();
    window.removeEventListener("keydown", pageKeys, true);
    window.removeEventListener("keydown", pageKeys);
    document.removeEventListener("keydown", pageKeys, true);
  });

  it("puts back where closing Settings goes and replaces history (AC-04)", async () => {
    drawTargets();
    window.history.replaceState(null, "", "/settings/skills");
    setMainAppHref("/projects/sample");
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    // Overview is a main app page, so the app's tracker would remember it.
    setMainAppHref("/");
    await act(async () => button("Skip tour").click());
    expect(getMainAppHref()).toBe("/projects/sample");
    expect(router.replace).toHaveBeenLastCalledWith("/settings/skills");
    expect(router.navigate.mock.calls.every(([options]) => options.replace === true)).toBe(true);
  });

  it("ends without touching history when the person leaves its page (AC-04)", async () => {
    drawTargets();
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    await act(async () => button("Next").click());
    await settle();
    expect(overlay()?.dataset.tourStep).toBe("projects");
    router.replace.mockClear();
    router.navigate.mockClear();
    // Browser Back to a project page from before the tour; the app records it for Settings.
    window.history.replaceState(null, "", "/projects/sample");
    setMainAppHref("/projects/sample");
    await settle(400);
    expect(overlay()).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/projects/sample");
    expect(getMainAppHref()).toBe("/projects/sample");
  });

  it("ends on browser Back to an entry with the same path (AC-04)", async () => {
    drawTargets();
    setMainAppHref("/projects/sample");
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    setMainAppHref("/");
    for (let step = 1; step < GUIDED_TOUR_STEPS.length; step += 1) {
      await act(async () => button("Next").click());
      await settle();
    }
    expect(overlay()?.dataset.tourStep).toBe("again");
    router.replace.mockClear();
    // Back lands on an earlier Settings General entry: same path, still a different entry.
    await act(async () => window.dispatchEvent(new PopStateEvent("popstate")));
    expect(overlay()).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
    // On a Settings page nothing records a new place, so closing goes where it did before.
    expect(getMainAppHref()).toBe("/projects/sample");
  });

  it("moves to the real target when it draws after a stand-in (AC-03)", async () => {
    const page = drawTargets();
    const center = page.querySelector('[data-testid="skill-update-center"]')!;
    center.remove();
    const nav = document.createElement("a");
    nav.dataset.settingsNavItem = "/settings/skills";
    page.append(nav);
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    const search = GUIDED_TOUR_STEPS.findIndex((step) => step.id === "skill-search");
    for (let at = 0; at < search; at++) {
      await settle(TARGET_WAIT_MS + 200);
      await act(async () => button("Next").click());
    }
    await settle();
    expect(overlay()?.dataset.tourStep).toBe("skill-search");
    expect(overlay()?.dataset.tourMatch).toBe("1");
    await act(async () => {
      page.append(center);
    });
    await settle(300);
    expect(overlay()?.dataset.tourMatch).toBe("0");
  });

  it("centres the card and marks a required target missing after the wait (AC-03)", async () => {
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    await act(async () => button("Next").click());
    await settle(TARGET_WAIT_MS + 200);
    expect(overlay()?.dataset.tourStep).toBe("projects");
    expect(overlay()?.dataset.tourTarget).toBe("missing");
    expect(card()?.dataset.side).toBe("center");
    expect(document.querySelector("[data-guided-tour-spotlight]")).toBeNull();
  });

  it("takes a target missing on a phone as a plain centred step (AC-03)", async () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    await act(async () => button("Next").click());
    await settle(TARGET_WAIT_MS + 200);
    expect(card()?.dataset.tourTarget).toBe("none");
    expect(card()?.dataset.side).toBe("center");
    window.innerWidth = width;
  });

  it("finds the target when a phone window widens to desktop (AC-03)", async () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    const page = drawTargets();
    const projects = page.querySelector("#sws-side-projects")!;
    projects.remove();
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    await act(async () => button("Next").click());
    await settle(TARGET_WAIT_MS + 200);
    expect(overlay()?.dataset.tourTarget).toBe("none");
    page.append(projects);
    await act(async () => {
      window.innerWidth = 1440;
      window.dispatchEvent(new Event("resize"));
    });
    await settle();
    expect(overlay()?.dataset.tourTarget).toBe("found");
    expect(document.querySelector("[data-guided-tour-spotlight]")).not.toBeNull();
    window.innerWidth = width;
  });

  it("centres the card when the sidebar is collapsed beside the window (AC-03)", async () => {
    const page = drawTargets();
    const projects = page.querySelector("#sws-side-projects")!;
    projects.getBoundingClientRect = () => new DOMRect(-250, 100, 60, 20);
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    await act(async () => button("Next").click());
    await settle(TARGET_WAIT_MS + 200);
    expect(card()?.dataset.tourTarget).toBe("missing");
    expect(card()?.dataset.side).toBe("center");
    expect(document.querySelector("[data-guided-tour-spotlight]")).toBeNull();
  });

  it("finds Projects in the optional sidebars (AC-01)", async () => {
    const page = drawTargets();
    const projects = page.querySelector<HTMLElement>("#sws-side-projects")!;
    projects.removeAttribute("id");
    projects.dataset.guidedTour = "projects";
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    await act(async () => button("Next").click());
    await settle();
    expect(overlay()?.dataset.tourTarget).toBe("found");
  });

  it("keeps the card inside the window when it shrinks on the first step (AC-03)", async () => {
    const width = window.innerWidth;
    window.innerWidth = 1440;
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    expect(Number.parseFloat(card()!.style.left)).toBeGreaterThan(390);
    await act(async () => {
      window.innerWidth = 390;
      window.dispatchEvent(new Event("resize"));
    });
    expect(Number.parseFloat(card()!.style.left)).toBeLessThan(390);
    window.innerWidth = width;
  });

  it("puts focus on Next at every step and takes it back from the page (AC-02)", async () => {
    const page = drawTargets();
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    // Settings restores focus to its opener some frames after the tour left it.
    await act(async () => page.querySelector<HTMLElement>("button")!.focus());
    expect(document.activeElement).toBe(button("Next"));
    for (let at = 1; at < GUIDED_TOUR_STEPS.length - 1; at++) {
      button("Skip tour").focus();
      await key("ArrowRight");
      await settle();
      expect(document.activeElement, GUIDED_TOUR_STEPS[at]!.id).toBe(button("Next"));
    }
    await act(async () => button("Back").focus());
    await act(async () => button("Back").click());
    await settle();
    expect(document.activeElement).toBe(button("Next"));
  });

  it("keeps the repeats of a held key from the app after it ended the tour (AC-04)", async () => {
    drawTargets();
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    await settle();
    const pageKeys = vi.fn();
    document.addEventListener("keydown", pageKeys);
    const press = (type: string, repeat = false, name = "Escape") =>
      act(async () => {
        document.body.dispatchEvent(
          new KeyboardEvent(type, { key: name, repeat, bubbles: true, cancelable: true }),
        );
      });
    await press("keydown");
    expect(overlay()).toBeNull();
    await press("keydown", true);
    expect(pageKeys).not.toHaveBeenCalled();
    // Letting go of another key does not let the held one through.
    await press("keyup", false, "Shift");
    await press("keydown", true);
    expect(pageKeys).not.toHaveBeenCalled();
    await press("keyup");
    await press("keydown");
    expect(pageKeys).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", pageKeys);
  });

  it("keeps desktop menu actions from the app, except those from outside the window (AC-04)", async () => {
    drawTargets();
    await act(async () => root.render(<GuidedTourHost />));
    let send: (action: string) => void = () => {};
    const listener = vi.fn();
    const onMenuAction = (next: typeof send) => {
      send = next;
      return () => {};
    };
    onDesktopMenuAction({ onMenuAction }, listener);
    await act(async () => startGuidedTour());
    await settle();
    for (const action of ["open-settings", "view.reopenClosed", "paste-as-text"])
      await act(async () => send(action));
    expect(listener).not.toHaveBeenCalled();
    expect(getGuidedTourState().open).toBe(true);
    await act(async () => send("open-screen-share-settings"));
    expect(listener).toHaveBeenCalledWith("open-screen-share-settings");
    expect(overlay()).toBeNull();
    await act(async () => send("open-settings"));
    expect(listener).toHaveBeenLastCalledWith("open-settings");
  });

  it("treats a missing optional target as a plain centred step (AC-03)", async () => {
    const page = drawTargets();
    page.querySelector('[data-testid="skills-table"]')!.remove();
    page.querySelector('[data-testid="skill-update-center"]')!.remove();
    await act(async () => root.render(<GuidedTourHost />));
    await act(async () => startGuidedTour());
    const switches = GUIDED_TOUR_STEPS.findIndex((step) => step.id === "skill-switches");
    for (let at = 0; at < switches; at++) {
      await settle(TARGET_WAIT_MS + 200);
      await act(async () => button("Next").click());
    }
    await settle(TARGET_WAIT_MS + 200);
    expect(overlay()?.dataset.tourStep).toBe("skill-switches");
    expect(overlay()?.dataset.tourTarget).toBe("none");
  });
});

describe("Quick guides entry (1486 AC-05)", () => {
  it("closes the dialog and starts the tour", async () => {
    await act(async () => root.render(<QuickGuides />));
    const trigger = [...container.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Quick guides",
    )!;
    await act(async () => trigger.click());
    await settle();
    const start = document.querySelector<HTMLButtonElement>("[data-guided-tour-start]");
    expect(start?.textContent?.trim()).toBe("Take the tour");
    await act(async () => start!.click());
    await settle(400);
    expect(getGuidedTourState().open).toBe(true);
    expect(getGuidedTourState().returnTo).toBe("/somewhere?tab=1");
    expect(document.querySelector('[role="dialog"][data-guided-tour-card]')).toBeNull();
    expect(
      [...document.querySelectorAll('[role="dialog"]')].some((d) =>
        d.textContent?.includes("Plan an increment"),
      ),
    ).toBe(false);
  });
});
