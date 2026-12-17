/**
 * The one place the voice and screen agent's visible name is defined. Ids, routes and settings
 * keys use the internal id `liveAgent` and never change with the name.
 */
export const LIVE_AGENT_ID = "liveAgent";
export const LIVE_AGENT_NAME = "Persi Jarvis";
// The project assistant keeps its own name, "Ask Persi", and so do the iPhone's voice shortcuts.
// Only the voice and screen agent on the Mac is called `LIVE_AGENT_NAME`.
/**
 * How speech recognition writes the agent's own name, lower case: its two words, either alone,
 * and the common mishearings of each. A spoken opening with one of them carries no instruction.
 */
export const LIVE_AGENT_SPOKEN_FIRST = [
  "persi",
  "persy",
  "percy",
  "percey",
  "persie",
  "pursey",
  "pursy",
] as const;
export const LIVE_AGENT_SPOKEN_SECOND = [
  "jarvis",
  "jarvas",
  "jarvus",
  "jervis",
  "javis",
  "jarviz",
] as const;
/** File menu item; the ellipsis says it opens a session panel. */
export const LIVE_AGENT_MENU_LABEL = `${LIVE_AGENT_NAME}…`;
export const LIVE_AGENT_SETTINGS_LABEL = LIVE_AGENT_NAME;
export const LIVE_AGENT_STOP_LABEL = `Stop ${LIVE_AGENT_NAME}`;
