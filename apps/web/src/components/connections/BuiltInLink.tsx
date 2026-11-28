import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { BuiltInTool } from "./builtInTools";

/** A link to the settings page where a built-in tool is set up. */
export function BuiltInLink({
  tool,
  className,
  children,
}: {
  readonly tool: BuiltInTool;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <Link to={tool.to} hash={tool.hash} className={className}>
      {children}
    </Link>
  );
}
