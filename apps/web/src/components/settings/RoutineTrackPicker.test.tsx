// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { it, expect } from "vite-plus/test";
import type { ScheduledTaskModelTrack } from "@specweave-studio/contracts";
import { RoutineTrackPicker } from "./RoutineTrackPicker";

it("can override an inherited project and return to it without saving the inherited value as a fixed track", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  function Form() {
    const [track, setTrack] = useState<ScheduledTaskModelTrack>("project");
    return <RoutineTrackPicker value={track} onChange={setTrack} projectDefault="daily" />;
  }
  try {
    await act(async () => root.render(<Form />));
    const picker = host.querySelector("select")!;
    for (const value of ["lightweight", "daily", "complex", "project"]) {
      await act(async () => {
        picker.value = value;
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(picker.value).toBe(value);
      expect(host.querySelector("select")!.getAttribute("aria-describedby")).toBeTruthy();
    }
  } finally {
    await act(async () => root.unmount());
  }
});
