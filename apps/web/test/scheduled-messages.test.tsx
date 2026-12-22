import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import type { ScheduledMessage } from "@contobot/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { fromLocalInput, toLocalInput, validTimezone } from "../src/components/ScheduledMessages";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));
const change = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));

describe("scheduled messages timezone and DST conversion", () => {
  test("converts wall-clock time accurately across winter (EST), summer (EDT) and DST spring-forward", () => {
    // EST (UTC-5) in winter
    const winter = fromLocalInput("2026-01-15T10:00", "America/New_York");
    expect(winter?.toISOString()).toBe("2026-01-15T15:00:00.000Z");
    expect(toLocalInput("2026-01-15T15:00:00.000Z", "America/New_York")).toBe("2026-01-15T10:00");

    // EDT (UTC-4) in summer
    const summer = fromLocalInput("2026-06-15T10:00", "America/New_York");
    expect(summer?.toISOString()).toBe("2026-06-15T14:00:00.000Z");
    expect(toLocalInput("2026-06-15T14:00:00.000Z", "America/New_York")).toBe("2026-06-15T10:00");

    // Spring-forward gap (2026-03-08 02:00 -> 03:00 in America/New_York): settles deterministically on post-transition
    const gap = fromLocalInput("2026-03-08T02:30", "America/New_York");
    expect(gap).not.toBeNull();
    expect(gap?.toISOString()).toBe("2026-03-08T07:30:00.000Z");

    // Fortaleza (UTC-3, no DST)
    const fortaleza = fromLocalInput("2026-12-23T09:30", "America/Fortaleza");
    expect(fortaleza?.toISOString()).toBe("2026-12-23T12:30:00.000Z");

    // Invalid timezone is rejected
    expect(validTimezone("Mars/Olympus")).toBe(false);
    expect(fromLocalInput("2026-06-15T10:00", "Mars/Olympus")).toBeNull();
  });
});

describe("scheduled messages dialog in channel composer", () => {
  const openChannel = async (state = seedState()) => {
    const api = createFakeApi(state);
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
    await settle(6);
    return { state, api };
  };

  test("schedules, rejects past/invalid time, edits, cancels and displays all statuses with timezone", async () => {
    const state = seedState();
    const authorUserId = state.me?.user.id ?? "u-me";
    const existing: ScheduledMessage[] = [
      {
        id: "sched-sent",
        channelId: ENG_ID,
        threadId: null,
        authorUserId,
        body: "Já enviada",
        scheduledAt: "2026-06-01T12:00:00.000Z",
        timezone: "America/Fortaleza",
        status: "sent",
        revision: 1,
        sentMessageId: "m-1",
        sentAt: "2026-06-01T12:00:01.000Z",
        failureCode: null,
        failureMessage: null,
        canceledAt: null,
        createdAt: "2026-06-01T11:00:00.000Z",
        updatedAt: "2026-06-01T12:00:01.000Z",
      },
      {
        id: "sched-failed",
        channelId: ENG_ID,
        threadId: null,
        authorUserId,
        body: "Falhou ao enviar",
        scheduledAt: "2026-06-01T13:00:00.000Z",
        timezone: "America/Sao_Paulo",
        status: "failed",
        revision: 1,
        sentMessageId: null,
        sentAt: null,
        failureCode: "forbidden",
        failureMessage: "Sem permissão para publicar",
        canceledAt: null,
        createdAt: "2026-06-01T11:00:00.000Z",
        updatedAt: "2026-06-01T13:00:01.000Z",
      },
    ];
    state.scheduledMessages = existing;
    await openChannel(state);

    const openBtn = screen().getByRole("button", { name: "Agendar mensagem" });
    await click(openBtn);
    await settle(4);

    const dialog = screen().getByRole("dialog", { name: "Agendar uma mensagem" });
    expect(within(dialog).getByText("Já enviada")).toBeTruthy();
    expect(within(dialog).getByText("Enviada")).toBeTruthy();
    expect(within(dialog).getByText("Falhou ao enviar")).toBeTruthy();
    expect(within(dialog).getByText("Falhou")).toBeTruthy();
    expect(within(dialog).getByText("Sem permissão para publicar")).toBeTruthy();
    expect(dialog.textContent).toContain("America/Fortaleza");
    expect(dialog.textContent).toContain("America/Sao_Paulo");

    // Past time is rejected with a clear message and never calls API.
    const bodyInput = within(dialog).getByLabelText("Mensagem");
    const whenInput = within(dialog).getByLabelText("Data e hora");
    const tzInput = within(dialog).getByLabelText("Fuso horário");
    await change(bodyInput, "Aviso de amanhã");
    await change(tzInput, "America/Fortaleza");
    await change(whenInput, "2020-01-01T10:00");
    await click(within(dialog).getByRole("button", { name: "Agendar" }));
    await settle(2);
    expect(dialog.querySelector(".ac-alert")?.textContent).toBeTruthy();
    expect(state.calls.filter((c) => c.method === "chat.scheduleMessage")).toHaveLength(0);

    // Future time schedules cleanly.
    const nextYear = new Date().getFullYear() + 1;
    await change(whenInput, `${nextYear}-06-15T14:30`);
    await click(within(dialog).getByRole("button", { name: "Agendar" }));
    await settle(4);
    expect(state.calls.filter((c) => c.method === "chat.scheduleMessage")).toHaveLength(1);
    expect(within(dialog).getByText("Aviso de amanhã")).toBeTruthy();
    expect(within(dialog).getByText("Agendada")).toBeTruthy();

    // Edit the scheduled message.
    await click(within(dialog).getByRole("button", { name: "Editar" }));
    await settle(2);
    await change(bodyInput, "Aviso editado");
    await click(within(dialog).getByRole("button", { name: "Salvar" }));
    await settle(4);
    expect(state.calls.filter((c) => c.method === "chat.updateScheduledMessage")).toHaveLength(1);
    expect(within(dialog).getByText("Aviso editado")).toBeTruthy();

    // Cancel the scheduled message.
    await click(within(dialog).getByRole("button", { name: "Cancelar" }));
    await settle(4);
    expect(state.calls.filter((c) => c.method === "chat.cancelScheduledMessage")).toHaveLength(1);
    expect(within(dialog).getByText("Cancelada")).toBeTruthy();
  });

  test("hides scheduling entry point in read-only channel", async () => {
    const state = seedState();
    const eng = state.channels.find((c) => c.id === ENG_ID);
    if (eng) eng.can = { post: false, callAgents: false, manage: false };
    await openChannel(state);
    expect(screen().queryByRole("button", { name: "Agendar mensagem" })).toBeNull();
  });
});
