import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHANNEL_PET, CHANNEL_PET_DRAG, CHANNEL_PET_FACING, CHANNEL_PET_GET, CHANNEL_PET_HOVER, CHANNEL_PET_LOG, CHANNEL_PET_MENU, CHANNEL_PET_POINTER, CHANNEL_PET_PROBE, PROTOCOL_VERSION,
} from "../src/shared/protocol.ts";

test("the pet app's channels carry its own name, and the payload its own version", () => {
  assert.deepEqual(
    [CHANNEL_PET_GET, CHANNEL_PET, CHANNEL_PET_POINTER, CHANNEL_PET_PROBE, CHANNEL_PET_DRAG, CHANNEL_PET_MENU, CHANNEL_PET_FACING, CHANNEL_PET_HOVER, CHANNEL_PET_LOG],
    ["zcode-pet:get", "zcode-pet:update", "zcode-pet:pointer", "zcode-pet:probe", "zcode-pet:drag", "zcode-pet:menu", "zcode-pet:facing", "zcode-pet:hover", "zcode-pet:log"],
  );
  assert.equal(PROTOCOL_VERSION, 2);
});
