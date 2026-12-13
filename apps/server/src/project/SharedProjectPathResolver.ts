/**
 * Where the server keeps its one path-to-project resolver for code that is not
 * part of the WebSocket layer that builds it (1728).
 *
 * @module project/SharedProjectPathResolver
 */
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

import type { ProjectPathResolver } from "./ProjectPathResolver.ts";

/**
 * The server's one resolver, for code outside the WebSocket layer that builds it (the
 * loose-file grant route). Empty until that layer has started; a caller then refuses.
 */
export class SharedProjectPathResolver extends Context.Service<
  SharedProjectPathResolver,
  {
    readonly set: (resolver: ProjectPathResolver) => void;
    readonly get: () => ProjectPathResolver | null;
  }
>()("specweave-studio/project/SharedProjectPathResolver") {}

export const layer = Layer.sync(SharedProjectPathResolver, () => {
  let current: ProjectPathResolver | null = null;
  return SharedProjectPathResolver.of({
    set: (resolver) => {
      current = resolver;
    },
    get: () => current,
  });
});
