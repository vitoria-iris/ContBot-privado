import { expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { liveCanvas } from "@/lib/canvas";

test("the screen's canvas is never the face on the agent's pointer, even when the pointer comes first", () => {
  const tile = document.createElement("div");
  tile.innerHTML =
    '<span class="brw-cur-layer"><canvas id="face"></canvas></span><div><canvas id="screen"></canvas></div>';
  expect(liveCanvas(tile)?.id).toBe("screen");
});
