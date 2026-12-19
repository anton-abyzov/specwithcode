export * from "./mocks";

// This fixture has a connected host and no live authentication request.
export const useEnvironmentSessionState = () => ({
  data: { authenticated: true },
  hasError: false,
  isPending: false,
});
