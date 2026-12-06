import { createFileRoute, redirect, useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { GeneralSettingsPanel } from "../components/settings/GeneralSettingsPanel";
import { generalAnchorDestination } from "../components/settings/generalMovedAnchors";

function SettingsGeneralRoute() {
  const hash = useLocation({ select: (location) => location.hash });
  const navigate = useNavigate();
  const destination = generalAnchorDestination(hash);
  // A hash-only change on this page may not load the route again; follow it here too.
  useEffect(() => {
    if (destination === null) return;
    void navigate({
      to: destination,
      hash: hash.replace(/^#/, ""),
      search: (previous) => previous as never,
      replace: true,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
    });
  }, [destination, hash, navigate]);
  if (destination !== null) return null;
  return <GeneralSettingsPanel />;
}

export const Route = createFileRoute("/settings/general")({
  beforeLoad: ({ location }) => {
    const destination = generalAnchorDestination(location.hash);
    if (destination === null) return;
    throw redirect({
      to: destination,
      // Every key is kept so the remembered project and machine survive the move.
      search: { ...location.search } as never,
      hash: location.hash.replace(/^#/, ""),
      replace: true,
      state: { settingsTargetHighlight: true } as never,
    });
  },
  component: SettingsGeneralRoute,
});
