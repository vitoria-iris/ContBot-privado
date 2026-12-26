import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { setupDom } from "../testing/dom";

setupDom();

import { act, fireEvent, render } from "@testing-library/react";
import { Button, Menu, MenuItem } from "../src";

test("an open menu puts a sheet over the page", async () => {
  render(
    <Menu trigger={<Button>More</Button>}>
      <MenuItem>Rename</MenuItem>
    </Menu>,
  );
  expect(document.querySelector(".ac-menu__scrim")).toBeNull();
  const trigger = document.querySelector("button") as HTMLButtonElement;
  await act(async () => fireEvent.keyDown(trigger, { key: "Enter" }));
  expect(document.querySelector(".ac-menu__scrim")).not.toBeNull();
});

test("the body ignores Radix's pointer-events lock, which restyles every element of the page", () => {
  const css = readFileSync(new URL("../src/styles/components.css", import.meta.url), "utf8");
  expect(css).toMatch(/\nbody \{[^}]*pointer-events: auto !important;/);
  // What takes the presses in its place covers the window.
  expect(css).toMatch(/\.ac-menu__scrim \{\s*position: fixed;\s*inset: 0;/);
});
