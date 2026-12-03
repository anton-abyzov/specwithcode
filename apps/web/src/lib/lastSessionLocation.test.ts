// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  isReopenablePath,
  isRestoredStart,
  readLastLocation,
  rememberLastLocation,
  resetRestoredStartForTest,
  restoreLastLocation,
  trackLastLocation,
} from "./lastSessionLocation";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    values,
  };
}

function launch(hash: string, storage: ReturnType<typeof memoryStorage>, isMainWindow = true) {
  const replaced: string[] = [];
  const opened = restoreLastLocation({
    location: { hash, pathname: "/", search: "" },
    replaceHash: (next) => replaced.push(next),
    isMainWindow,
    storage,
  });
  return { opened, replaced };
}

afterEach(() => resetRestoredStartForTest());

describe("lastSessionLocation", () => {
  it("reopens the page the main window last showed", () => {
    const storage = memoryStorage();
    rememberLastLocation({ pathname: "/settings/models", href: "/settings/models" }, storage);
    expect(launch("", storage)).toEqual({
      opened: "/settings/models",
      replaced: ["#/settings/models"],
    });
    expect(isRestoredStart("/settings/models")).toBe(true);
  });

  it("reopens a thread", () => {
    const storage = memoryStorage();
    rememberLastLocation({ pathname: "/local/thread-1", href: "/local/thread-1" }, storage);
    expect(launch("#/", storage).opened).toBe("/local/thread-1");
  });

  it("never runs a project page's whiteboard request again", () => {
    for (const request of ["new=whiteboard", "open=.specweave%2Fartifacts%2Fa.excalidraw"]) {
      const href = `/projects/atlas?checkout=m5%3Aa&${request}&increment=0040-search#turn-3`;
      const kept = "/projects/atlas?checkout=m5%3Aa&increment=0040-search#turn-3";
      const storage = memoryStorage();
      rememberLastLocation({ pathname: "/projects/atlas", href }, storage);
      expect([...storage.values.values()]).toEqual([kept]);
      expect(launch("", storage).opened).toBe(kept);
      // One an earlier version saved is dropped at launch too.
      const earlier = memoryStorage({ "studio:last-location:v1": href });
      expect(launch("", earlier).opened).toBe(kept);
      rememberLastLocation(
        { pathname: "/projects/atlas", href: `/projects/atlas?${request}` },
        storage,
      );
      expect(launch("", storage).opened).toBe("/projects/atlas");
    }
  });

  it("reopens a project with its open thread through the thread correction", () => {
    const storage = memoryStorage();
    rememberLastLocation(
      {
        pathname: "/projects/atlas",
        href: "/projects/atlas?checkout=m5&thread=thread-7#turn-3",
      },
      storage,
    );
    expect(readLastLocation(storage)).toBe(
      "/projects/atlas?checkout=m5&thread=thread-7&restoreThread=true#turn-3",
    );
  });

  it("compares encoded project keys using decoded pathnames", () => {
    const storage = memoryStorage();
    rememberLastLocation({
      pathname: "/projects/My%20Projects",
      href: "/projects/My%20Projects?thread=thread-1",
    }, storage);
    expect(launch("", storage).opened).toBe("/projects/My%20Projects?thread=thread-1&restoreThread=true");
  });

  it("keeps an encoded restored pathname stable through resolved navigation", () => {
    const storage = memoryStorage({
      "studio:last-location:v1": "/projects/My%20Projects?thread=thread-1",
    });
    launch("", storage);
    let listener: ((event: { toLocation: { pathname: string; href: string } }) => void) | null =
      null;
    trackLastLocation({
      subscribe: (_event, next) => {
        listener = next;
        return () => undefined;
      },
    });
    listener!({
      toLocation: {
        pathname: "/projects/My Projects",
        href: "/projects/My%20Projects?thread=thread-1",
      },
    });
    expect(isRestoredStart("/projects/My Projects")).toBe(true);
  });

  it("does not persist restoreThread in the remembered route", () => {
    const storage = memoryStorage();
    rememberLastLocation({
      pathname: "/projects/atlas",
      href: "/projects/atlas?thread=thread-1&restoreThread=true",
    }, storage);
    expect(storage.values.get("studio:last-location:v1")).toBe(
      "/projects/atlas?thread=thread-1",
    );
  });

  it("reopens a project without a thread as it was", () => {
    const storage = memoryStorage();
    rememberLastLocation({ pathname: "/projects/atlas", href: "/projects/atlas" }, storage);
    expect(readLastLocation(storage)).toBe("/projects/atlas");
  });

  it("keeps the route of a reload or a window opened on one", () => {
    const storage = memoryStorage();
    rememberLastLocation({ pathname: "/usage", href: "/usage" }, storage);
    expect(launch("#/settings/general", storage)).toEqual({ opened: null, replaced: [] });
    expect(isRestoredStart("/usage")).toBe(false);
  });

  it("never reopens in a window other than the main one", () => {
    const storage = memoryStorage();
    rememberLastLocation({ pathname: "/usage", href: "/usage" }, storage);
    expect(launch("", storage, false)).toEqual({ opened: null, replaced: [] });
  });

  it("never saves pairing, Connect, Welcome, screen viewers or installed pages", () => {
    for (const pathname of [
      "/pair",
      "/connect",
      "/connect-agent",
      "/welcome",
      "/screen/env-1",
      "/artifact-app/install-1",
    ]) {
      expect(isReopenablePath(pathname)).toBe(false);
      const storage = memoryStorage();
      rememberLastLocation({ pathname, href: pathname }, storage);
      expect(storage.values.size).toBe(0);
    }
    expect(isReopenablePath("/connections")).toBe(true);
    expect(isReopenablePath("/releases")).toBe(true);
  });

  it("opens the start page when nothing usable was saved", () => {
    expect(launch("", memoryStorage()).opened).toBeNull();
    expect(launch("", memoryStorage({ "studio:last-location:v1": "/" })).opened).toBeNull();
    expect(launch("", memoryStorage({ "studio:last-location:v1": "/pair" })).opened).toBeNull();
    expect(launch("", memoryStorage({ "studio:last-location:v1": "oops" })).opened).toBeNull();
  });

  it("tracks resolved pages and ends the fallback once the person goes elsewhere", () => {
    const storage = memoryStorage({ "studio:last-location:v1": "/projects/atlas" });
    launch("", storage);
    let listener: ((event: { toLocation: { pathname: string; href: string } }) => void) | null =
      null;
    trackLastLocation({
      subscribe: (_event, next) => {
        listener = next;
        return () => undefined;
      },
    });
    const resolve = (href: string) => {
      const pathname = href.split(/[?#]/)[0]!;
      listener!({ toLocation: { pathname, href } });
    };
    // The project fixing up its own search is still the reopened page.
    resolve("/projects/atlas?checkout=m5");
    expect(isRestoredStart("/projects/atlas")).toBe(true);
    resolve("/usage");
    expect(isRestoredStart("/projects/atlas")).toBe(false);
    expect(isRestoredStart("/usage")).toBe(false);
    expect(window.localStorage.getItem("studio:last-location:v1")).toBe("/usage");
  });
});
