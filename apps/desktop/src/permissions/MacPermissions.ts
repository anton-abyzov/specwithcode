import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Electron from "electron";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { MacPermissionHelper } from "./MacPermissionHelper.ts";
import type { MacPermission } from "./MacPermission.ts";
import type { MacPermissionDragItem } from "./MacPermissionHelper.ts";

export class MacPermissions extends Context.Service<
  MacPermissions,
  {
    readonly showHelper: (
      permission: MacPermission,
      owner: Electron.BrowserWindow | null,
      isGranted?: () => boolean | Promise<boolean>,
      dragItem?: MacPermissionDragItem,
      allowDevelopmentApp?: boolean,
    ) => Effect.Effect<void>;
    readonly closeHelper: Effect.Effect<void>;
  }
>()("@specweave-studio/desktop/permissions/MacPermissions") {}

export const layer = Layer.effect(
  MacPermissions,
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const path = yield* Path.Path;
    const helper = new MacPermissionHelper();
    yield* Effect.addFinalizer(() => Effect.sync(() => helper.close()));
    return MacPermissions.of({
      closeHelper: Effect.sync(() => helper.close()),
      showHelper: Effect.fn("MacPermissions.showHelper")(
        function* (permission, owner, isGranted, dragItem, allowDevelopmentApp) {
          if (environment.platform !== "darwin") return;
          const development =
            !environment.isPackaged &&
            environment.isDevelopment &&
            allowDevelopmentApp &&
            !dragItem &&
            (permission === "screen-recording" || permission === "accessibility");
          if (!environment.isPackaged && !development) return;
          yield* Effect.tryPromise(() =>
            helper.show(
              permission,
              path.join(environment.dirname, "mac-permission-preload.cjs"),
              owner,
              development
                ? [path.join(environment.rootDir, "assets", "dev", "blueprint-macos-1024.png")]
                : environment.resolveResourcePathCandidates("icon.png"),
              isGranted,
              dragItem,
            ),
          ).pipe(
            Effect.catch((cause) => Effect.logWarning("Could not show permission helper", cause)),
          );
        },
      ),
    });
  }),
);
