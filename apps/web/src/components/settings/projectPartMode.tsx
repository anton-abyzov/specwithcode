import { createContext, type ReactNode, useContext } from "react";

/**
 * Marks the controls of one part of a project's model setup (1733). Inside
 * it a change is saved as the project's own on every machine the project is
 * on, also where the value equals that machine's global one; rows show no
 * "Mixed" lock, inheritance chain or reset of their own, because the part
 * around them says where its value comes from and resets it as a whole.
 */
const ProjectPartModeContext = createContext<string | null>(null);

export function ProjectPartMode(props: {
  /** The part's name, for the toast after a save. */
  readonly label: string;
  readonly children: ReactNode;
}) {
  return <ProjectPartModeContext value={props.label}>{props.children}</ProjectPartModeContext>;
}

/** The name of the project part the caller renders in, or null outside one. */
export function useProjectPartMode(): string | null {
  return useContext(ProjectPartModeContext);
}
