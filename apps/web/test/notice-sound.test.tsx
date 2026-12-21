import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { setSoundPlayer } from "@contobot/client/lib/sounds";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { installSounds, noticeSound, setNoticeSound, setSoundChoice, soundChoice } from "@/lib/sounds";
import { STORAGE_KEYS } from "@/lib/storage";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/* Configurações › Notificações: the sound of new notifications, kept on this device like Sua conta › Sons. */

beforeAll(() => installSounds());
beforeEach(() => {
  setSoundChoice("tactile");
  setNoticeSound(true);
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  setSoundPlayer(null);
});

const go = async () => {
  await renderApp(`/org/${ORG_ID}/settings/notifications`, { api: createFakeApi(seedState()) });
  await settle(6);
};
const row = () => screen().getByRole("switch", { name: "Som de novas notificações" }) as HTMLButtonElement;
const isOn = () => row().getAttribute("aria-checked") === "true";
/** What another tab of the browser saves reaches this one as a `storage` event. */
const otherTab = (key: string, value: string) =>
  act(async () => {
    localStorage.setItem(key, value);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
  });

test("on by default; the switch turns it off and on and saves it on this device", async () => {
  await go();
  expect(isOn()).toBe(true);
  await act(async () => fireEvent.click(row()));
  expect(isOn()).toBe(false);
  expect(noticeSound()).toBe(false);
  expect(localStorage.getItem(STORAGE_KEYS.noticeSound)).toBe("off");
  // The app's other sounds keep their own choice.
  expect(soundChoice()).toBe("tactile");
  await act(async () => fireEvent.click(row()));
  expect(isOn()).toBe(true);
  expect(localStorage.getItem(STORAGE_KEYS.noticeSound)).toBe("on");
});

test("with Sons on Sem som the switch reads off, locked, and says why; the choice comes back with the sounds", async () => {
  setSoundChoice("off");
  await go();
  expect(isOn()).toBe(false);
  expect(row().disabled).toBe(true);
  expect(document.getElementById("notice-sound-status")?.textContent).toBe("Os sons estão desligados em Sua conta");
  await act(async () => setSoundChoice("sky"));
  expect(isOn()).toBe(true);
  expect(row().disabled).toBe(false);
  expect(document.getElementById("notice-sound-status")).toBeNull();
});

test("what another tab chooses holds here without a reload", async () => {
  await go();
  await otherTab(STORAGE_KEYS.noticeSound, "off");
  expect(noticeSound()).toBe(false);
  expect(isOn()).toBe(false);
  await otherTab(STORAGE_KEYS.noticeSound, "on");
  expect(isOn()).toBe(true);
  await otherTab(STORAGE_KEYS.sounds, "off");
  expect(soundChoice()).toBe("off");
  expect(row().disabled).toBe(true);
});

test("the saved choice holds after a reload", async () => {
  localStorage.setItem(STORAGE_KEYS.noticeSound, "off");
  // A copy of the module of its own, as a page that loads again has.
  const again = (await import(`../src/lib/sounds.ts?reload=${Date.now()}`)) as typeof import("@/lib/sounds");
  expect(again.noticeSound()).toBe(false);
});
