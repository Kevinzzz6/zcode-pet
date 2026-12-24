// Channel names between the app's main process and its pet page, and the version of the payload
// they carry. App and page always ship together, so a version mismatch only means a page left over
// from before an upgrade; it shows nothing until it is reloaded.

/** GET answers the current payload (shared/pet.ts), PET pushes every change. */
export const CHANNEL_PET_GET = "zcode-pet:get";
export const CHANNEL_PET = "zcode-pet:update";
/**
 * Accepted from the pet page's own webContents and nowhere else. POINTER reports what is under the
 * cursor, PROBE asks the page to check one point when no move told it, DRAG moves the window, MENU
 * asks for her menu where the cursor is, FACING tells the page which way to look, HOVER whether the
 * pointer rests on her, LOG carries its errors.
 */
export const CHANNEL_PET_POINTER = "zcode-pet:pointer";
export const CHANNEL_PET_PROBE = "zcode-pet:probe";
export const CHANNEL_PET_DRAG = "zcode-pet:drag";
export const CHANNEL_JUMP = "agent-pet:jump";
export const CHANNEL_SESSIONS = "agent-pet:sessions";
export const CHANNEL_DETAILS = "agent-pet:details";
export const CHANNEL_PET_MENU = "zcode-pet:menu";
export const CHANNEL_PET_FACING = "zcode-pet:facing";
export const CHANNEL_PET_HOVER = "zcode-pet:hover";
export const CHANNEL_PET_LOG = "zcode-pet:log";

export const PROTOCOL_VERSION = 2;
