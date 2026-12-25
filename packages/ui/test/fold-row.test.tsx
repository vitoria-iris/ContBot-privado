import { describe, expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { act, fireEvent, render, within } from "@testing-library/react";
import { Avatar, Button, FoldRow } from "../src";

describe("FoldRow", () => {
  test("one line that is a button; what it holds is out of reach until it opens, and again when it closes", async () => {
    const { container } = render(
      <FoldRow face={<Avatar name="Gmail" size="sm" />} title="Gmail" end={<span>1 de 7 agentes</span>}>
        <span>Conectado como ana@example.com</span>
        <div className="ac-acts">
          <Button size="sm" variant="ghost">
            Quem usa
          </Button>
        </div>
      </FoldRow>,
    );
    const row = container.querySelector(".ac-list__row.ac-foldrow") as HTMLElement;
    const head = within(row).getByRole("button", { name: /^Gmail/ });
    const fold = document.getElementById(head.getAttribute("aria-controls") ?? "") as HTMLElement;
    // The line: the face, the name, what ends it (which goes under the name in a narrow list), the chevron.
    expect([...head.children].map((c) => c.getAttribute("class"))).toEqual([
      "ac-mediarow__face",
      "ac-mediarow__head",
      "ac-mediarow__end ac-mediarow__end--wrap",
      "ac-icon ac-foldrow__chevron",
    ]);
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(row.matches(".ac-foldrow--open")).toBe(false);
    expect(fold.inert).toBe(true);
    expect(fold.getAttribute("aria-hidden")).toBe("true");
    expect(within(row).queryByRole("button", { name: "Quem usa" })).toBeNull();
    await act(async () => fireEvent.click(head));
    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(row.matches(".ac-foldrow--open")).toBe(true);
    expect(fold.inert).toBe(false);
    expect(within(row).getByRole("button", { name: "Quem usa" })).toBeTruthy();
    await act(async () => fireEvent.click(head));
    expect(fold.inert).toBe(true);
    expect(within(row).queryByRole("button", { name: "Quem usa" })).toBeNull();
  });
});
