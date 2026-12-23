import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

for (const status of ["ok", "hidden", "unavailable"] as const) {
  test(`approval source on the chat card: ${status}`, async () => {
    const api = createFakeApi(seedState());
    api.approvals.source = async () =>
      status === "ok"
        ? {
            status,
            message: {
              id: "original",
              threadId: "root",
              channelId: ENG_ID,
              authorName: "Ana",
              kind: "channel",
              name: "eng",
              issueNumber: null,
              artifactId: null,
              createdAt: new Date().toISOString(),
              excerpt: "Confirme o envio",
            },
          }
        : { status, message: null };
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
    await settle(6);
    const card = screen().getByRole("group", { name: "Pedido de autorização" });
    const link = within(card).queryByRole("link", { name: "Abrir na conversa" });
    if (status === "ok") {
      expect(card.textContent).toContain("Ana em #eng");
      expect(card.textContent).toContain("Confirme o envio");
      expect(link?.getAttribute("href")).toBe(`/org/${ORG_ID}/threads/root?m=original`);
      // A plain click moves inside the app: the page isn't loaded again.
      expect(fireEvent.click(link as HTMLElement)).toBe(false);
    } else {
      expect(link).toBeNull();
      expect(card.querySelector("blockquote")).toBeNull();
      expect(card.textContent?.includes("Origem indisponível")).toBe(status === "unavailable");
    }
  });
}
