// Stand-ins for the live readers the pill's and the leaderboard's containers use. The fixture draws the
// view with its state passed in, so only module imports reach these.
export const useOpenChat = () => () => undefined;
export const useMachineResources = () => ({
  supported: false,
  summary: null,
  snapshot: null,
  error: null,
});
export const usePrimaryEnvironmentId = () => null;
export const useWindowMachineName = () => "Work Mac";
export const useEnvironments = () => ({ environments: [] });
export const useEnvironmentScopeAccess = () => "unknown";
export const useEnvironmentScope = () => false;
export const useEnvironmentCardAnswerPresence = () => null;
export const readEnvironmentScope = () => false;
export const serverEnvironment = { runMachineResourceAction: null };
export const useAtomCommand = () => async () => ({ _tag: "Failure" });
export const ensureLocalApi = () => ({ dialogs: { confirm: async () => false } });
export const useLocation = () => "";
export const useNavigate = () => () => undefined;
export const isAtomCommandInterrupted = () => false;
export const squashAtomCommandFailure = () => new Error("fixture");
export const useEnvironment = () => null;
export const useServerConfigs = () => new Map();
export const useSettingsProjectGroups = () => [];
export const standaloneChatKeys = () => new Set();
