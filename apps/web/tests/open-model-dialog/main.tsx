// The real AddOpenModelDialog, open, over stand-in answers (mocks.tsx). Query:
//   ?theme=light|dark
// verify.mjs picks OpenRouter, types a key and screenshots the dialog.
import { EnvironmentId } from "@specweave-studio/contracts";
import { createRoot } from "react-dom/client";

import { AddOpenModelDialog } from "../../src/components/settings/AddOpenModelDialog";
import { fixture } from "./mocks";
import "./fixture.css";

document.documentElement.classList.toggle("dark", fixture.theme === "dark");

createRoot(document.getElementById("root")!).render(
  <AddOpenModelDialog
    open
    onOpenChange={(open) => fixture.calls.push(["openChange", open])}
    environmentId={EnvironmentId.make("this-mac")}
    onCreated={(instanceId) => fixture.calls.push(["created", instanceId])}
  />,
);
