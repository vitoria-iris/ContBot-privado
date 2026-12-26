import { icon } from "./icons";
import { el, t } from "./setup";

/** How near the end still counts as reading the newest message. */
const AT_END_PX = 32;

/**
 * The conversation's scroll: it follows the newest message only while the person is there, and never pulls them away
 * from what they read above; "Ir para a última mensagem" takes them back.
 */
export function chatView() {
  const list = el("div", { className: "chat" });
  list.setAttribute("role", "log");
  list.setAttribute("aria-live", "polite");
  const latest = el(
    "button",
    { type: "button", className: "latest", hidden: true },
    icon("latest", 16),
    t("panelLatest"),
  );
  const view = el("div", { className: "conversation" }, list, latest);
  let height = list.clientHeight;
  const scrollDown = (force = false) => {
    if (force) latest.hidden = true;
    if (latest.hidden) list.scrollTop = list.scrollHeight;
  };
  latest.onclick = () => scrollDown(true);
  const checkPosition = () => {
    latest.hidden = list.scrollHeight - list.scrollTop - list.clientHeight <= AT_END_PX;
  };
  // A scroll that a change of height made (the composer growing) isn't the person leaving the end.
  list.onscroll = () => {
    if (height === list.clientHeight) checkPosition();
  };
  const resize = new ResizeObserver(() => {
    height = list.clientHeight;
    scrollDown();
    checkPosition();
  });
  resize.observe(list);
  return { view, list, scrollDown, disconnect: () => resize.disconnect() };
}
