// Stand-ins for the live readers the skills views' containers use. The fixture
// draws the views with their state passed in, so only module imports reach these.
export const useThreadShell = () => null;
export const useEnvironmentQuery = () => ({
  data: null,
  dataUpdatedAt: 0,
  error: null,
  failure: null,
  isPending: false,
  isSuccess: false,
  refresh() {},
});
export const useEnvironmentScope = () => false;
export const projectWorkspace = new Proxy({}, { get: () => () => null });
export const providerShortLabel = (_entry: unknown, instanceId: string) => instanceId;
export const useProviderEntries = () => new Map();
export const appAtomRegistry = {};
export const executeAtomQuery = async () => ({ _tag: "Failure" });
