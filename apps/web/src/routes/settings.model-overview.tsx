import { createFileRoute, redirect } from "@tanstack/react-router";

/** Overview became the top of Models > Tracks (1709); old links open it there. */
export const Route = createFileRoute("/settings/model-overview")({
  beforeLoad: ({ location }) => {
    throw redirect({
      to: "/settings/models",
      search: { ...location.search } as never,
      replace: true,
    });
  },
});
