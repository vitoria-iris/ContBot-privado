import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { isRightHand } from "@contobot/client/lib/right-hand";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { createFakeApi, fakePortalOf, ORG_ID, seedState } from "./fake-api";
import { type FakePortal, portalItem } from "./fakes/portal";
import { renderApp, settle } from "./render";

/**
 * Conversas on a phone (docs/adr/doug-0055-redesign-vidro.md): the team is one row with its faces, before the groups
 * where there is no client yet (a new workspace sees the team it just made), after the clients' rooms otherwise. A
 * clients' read that fails shows the groups as Grupos and no Alterações widget, never a bar or "0 de clientes".
 */

let media: ReturnType<typeof spyOn> | null = null;

/** Every room had a message, so Conversas lists them (it lists the rooms something was said in). */
const talked = (state: ReturnType<typeof seedState>) => {
  for (const c of state.channels)
    c.lastMessage = {
      id: `last-${c.id}`,
      authorType: "person",
      authorId: null,
      authorName: "Ana",
      preview: "Oi",
      createdAt: new Date().toISOString(),
    };
  return state;
};
afterEach(() => {
  cleanup();
  media?.mockRestore();
  media = null;
});

async function phone(
  seed: (state: ReturnType<typeof seedState>, portal: FakePortal) => void = () => {},
  prepare: (api: ReturnType<typeof createFakeApi>) => Promise<void> = async () => {},
) {
  const real = window.matchMedia.bind(window);
  const narrow = { matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList;
  media = spyOn(window, "matchMedia").mockImplementation((q: string) =>
    q === "(max-width: 760px)" ? narrow : real(q),
  );
  const state = talked(seedState({ authConfig: { approvalPortal: true } }));
  const api = createFakeApi(state);
  seed(state, fakePortalOf.get(api) as FakePortal);
  await prepare(api);
  await renderApp(`/org/${ORG_ID}/home`, { api });
  await settle(12);
  return { state, api };
}

const sections = () => [...document.querySelectorAll(".vd-roster > section")].map((s) => s.getAttribute("aria-label"));

describe("Conversas on a phone: the team", () => {
  test("no client yet: Seu time before the groups, its faces, how many, and a press opens Equipe", async () => {
    await phone();
    const list = sections();
    expect(list).toContain("Seu time");
    expect(list.indexOf("Seu time")).toBeLessThan(list.indexOf("Grupos"));
    const row = document.querySelector(".vd-roster__row--team") as HTMLAnchorElement;
    expect(row.getAttribute("href")).toBe(`/org/${ORG_ID}/team`);
    expect(row.querySelectorAll(".vd-roster__faces .ac-avatar").length).toBeGreaterThan(0);
    expect(row.textContent).toMatch(/\d+ agentes?/);
  });

  test("with a client's room: Clientes first, Seu time after the groups", async () => {
    await phone((_s, portal) => {
      portal.items = [portalItem({ id: "p1", client: "eng", title: "Post" })];
    });
    const list = sections();
    expect(list).toContain("Clientes");
    expect(list.indexOf("Clientes")).toBeLessThan(list.indexOf("Seu time"));
    expect(list.at(-1)).toBe("Seu time");
  });

  test("a clients' read that fails: Grupos at once, no waiting bar, no Alterações widget", async () => {
    const { api } = await phone();
    void api;
    cleanup();
    media?.mockRestore();
    const real = window.matchMedia.bind(window);
    const narrow = { matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList;
    media = spyOn(window, "matchMedia").mockImplementation((q: string) =>
      q === "(max-width: 760px)" ? narrow : real(q),
    );
    const state = talked(seedState({ authConfig: { approvalPortal: true } }));
    const failing = createFakeApi(state);
    const portal = failing.portal as NonNullable<typeof failing.portal>;
    portal.overview = async () => {
      throw new Error("the portal didn't answer");
    };
    await renderApp(`/org/${ORG_ID}/home`, { api: failing });
    await settle(12);
    expect(document.querySelector(".vd-roster .sidebar__label--wait")).toBeNull();
    expect(sections()).toContain("Grupos");
    expect(document.querySelector('.vd-widget[data-widget="changes"]')).toBeNull();
  });
});

describe("Conversas on a phone: folders and Grupos", () => {
  const names = (css: string) => [...document.querySelectorAll(css)].map((e) => e.textContent);
  const press = async (el: Element | null | undefined) => {
    if (!el) throw new Error("nothing to press");
    await act(async () => {
      fireEvent.click(el);
    });
    await settle(2);
  };

  async function withFolders() {
    localStorage.clear();
    const state = seedState();
    const [agent, inner] = state.agents.filter((a) => !isRightHand(a) && a.canTalk !== false);
    const channel = state.channels.find((c) => c.isMember);
    if (!agent || !inner || !channel) throw new Error("the seed changed");
    const { api } = await phone(undefined, async (api) => {
      const top = await api.workspaceFolders.create(ORG_ID, { name: "Atendimento" });
      const sub = await api.workspaceFolders.create(ORG_ID, { name: "Suporte", parentId: top.id });
      await api.workspaceFolders.create(ORG_ID, { name: "Nível 2", parentId: sub.id });
      await api.workspaceFolders.place(ORG_ID, { kind: "agent", itemId: agent.id, folderId: top.id });
      await api.workspaceFolders.place(ORG_ID, { kind: "agent", itemId: inner.id, folderId: sub.id });
      await api.workspaceFolders.place(ORG_ID, { kind: "channel", itemId: channel.id, folderId: sub.id });
    });
    return { api, agent, inner, channel };
  }
  const head = (name: string) =>
    [...document.querySelectorAll(".vd-roster .qg__toggle")].find(
      (b) => b.querySelector(".qg__name")?.textContent === name,
    );

  test("each agent and channel is inside its folder, three levels deep, and nowhere else", async () => {
    const { agent, inner, channel } = await withFolders();
    expect(names(".vd-roster .qg__name")).toEqual(["Atendimento", "Suporte", "Nível 2"]);
    const sub = head("Suporte")?.closest(".qg__folder");
    expect(sub?.querySelector(`[data-row-key="a:${inner.id}"]`)).not.toBeNull();
    expect(sub?.querySelector(`[data-row-key="c:${channel.id}"]`)).not.toBeNull();
    expect(sub?.querySelector(`[data-row-key="a:${agent.id}"]`)).toBeNull();
    expect(document.querySelector(`.vd-roster__row[href$="/c/${channel.id}"]`)).toBeNull();
  });

  test("folders and subfolders open and close, the saved tree stays, and nothing here arranges it", async () => {
    const { api, agent, inner } = await withFolders();
    const before = structuredClone(await api.workspaceFolders.tree(ORG_ID));
    const row = (id: string) => document.querySelector(`.vd-roster [data-row-key="a:${id}"]`);
    await press(head("Suporte"));
    expect(row(inner.id)).toBeNull();
    expect(row(agent.id)).not.toBeNull();
    await press(head("Atendimento"));
    expect(names(".vd-roster .qg__name")).toEqual(["Atendimento"]);
    await press(head("Atendimento"));
    // The subfolder closed before stays closed.
    expect(head("Suporte")?.getAttribute("aria-expanded")).toBe("false");
    expect(await api.workspaceFolders.tree(ORG_ID)).toEqual(before);
    expect(document.querySelector(".vd-roster .qg__more, .vd-roster [draggable=true]")).toBeNull();
  });

  test("no folder: no tree", async () => {
    await phone();
    expect(document.querySelector(".vd-roster .qg")).toBeNull();
  });

  test("Grupos closes and opens by its title, and open it lists every group", async () => {
    localStorage.clear();
    await phone((s) => {
      const one = s.channels.find((c) => c.isMember);
      if (!one) throw new Error("the seed changed");
      for (let i = 0; i < 9; i++) s.channels.push({ ...one, id: `more-${i}`, name: `grupo-${i}` });
    });
    const rows = () => document.querySelectorAll('.vd-roster section[aria-label="Grupos"] .vd-roster__row').length;
    const title = () => document.querySelector(".vd-roster__toggle");
    const all = rows();
    expect(all).toBeGreaterThanOrEqual(10);
    expect(title()?.getAttribute("aria-expanded")).toBe("true");
    await press(title());
    expect(rows()).toBe(0);
    expect(title()?.getAttribute("aria-expanded")).toBe("false");
    await press(title());
    expect(rows()).toBe(all);
  });
});
