/**
 * The one place the voice and screen agent's visible name is defined. Ids, routes and settings
 * keys use the internal id `liveAgent` and never change with the name.
 */
export const LIVE_AGENT_ID = "liveAgent";
export const LIVE_AGENT_NAME = "Persi Hands";
/** File menu item; the ellipsis says it opens a session panel. */
export const LIVE_AGENT_MENU_LABEL = `${LIVE_AGENT_NAME}…`;
export const LIVE_AGENT_SETTINGS_LABEL = LIVE_AGENT_NAME;
export const LIVE_AGENT_STOP_LABEL = `Stop ${LIVE_AGENT_NAME}`;
