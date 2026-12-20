import { afterEach, describe, expect, jest, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { READY } from "@contobot/ui/motion/doug-scenes";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { DougMomentScene } from "@/components/DougOverlayScenes";
import {
  dougMomentNow,
  endDougMoment,
  MOMENT_SLACK_MS,
  momentCapMs,
  showBye,
  showWorkspaceReady,
} from "@/lib/doug-moments";

afterEach(() => {
  cleanup();
  endDougMoment();
  jest.useRealTimers();
});

/**
 * The "workspace ready" curtain covers the whole app. Its scene ends it when it has played, but that scene runs on the
 * browser's frames, which the desktop app's window may stop sending: the curtain must go anyway (it once stayed until
 * the app was restarted).
 */
describe("the Doug's moments never hold the app", () => {
  test("a workspace made: the curtain ends on its own past the scene's length, frames or not", () => {
    jest.useFakeTimers();
    showWorkspaceReady("Pessoal", null);
    expect(dougMomentNow()?.kind).toBe("ready");
    jest.advanceTimersByTime(READY.length);
    expect(dougMomentNow()?.kind).toBe("ready");
    jest.advanceTimersByTime(MOMENT_SLACK_MS);
    expect(dougMomentNow()).toBeNull();
    expect(momentCapMs("ready")).toBe(READY.length + MOMENT_SLACK_MS);
  });

  test("a new moment keeps its own time; an old one's cap never ends it", () => {
    jest.useFakeTimers();
    showWorkspaceReady("Pessoal", null);
    jest.advanceTimersByTime(momentCapMs("ready") - 100);
    showBye();
    jest.advanceTimersByTime(200);
    expect(dougMomentNow()?.kind).toBe("bye");
    jest.advanceTimersByTime(momentCapMs("bye"));
    expect(dougMomentNow()).toBeNull();
  });

  test("a click or Escape lifts the curtain before its scene has played", () => {
    jest.useFakeTimers();
    showWorkspaceReady("Pessoal", null);
    const moment = dougMomentNow();
    if (!moment) throw new Error("no moment");
    const view = render(<DougMomentScene moment={moment} />);
    const curtain = view.getByRole("status");
    expect(curtain.hasAttribute("data-leaving")).toBe(false);
    act(() => void fireEvent.click(curtain));
    expect(curtain.hasAttribute("data-leaving")).toBe(true);
    act(() => void jest.advanceTimersByTime(300));
    expect(dougMomentNow()).toBeNull();

    showWorkspaceReady("Pessoal", null);
    const next = dougMomentNow();
    if (!next) throw new Error("no moment");
    view.rerender(<DougMomentScene key={next.at + 1} moment={next} />);
    const again = view.getByRole("status");
    act(() => void fireEvent.keyDown(window, { key: "Escape" }));
    expect(again.hasAttribute("data-leaving")).toBe(true);
  });
});
