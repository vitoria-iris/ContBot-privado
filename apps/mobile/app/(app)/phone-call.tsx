import { PhoneCallSheet } from "@/features/phone-call/PhoneCallSheet";

/** Asking ContoBot for a phone call (`/phone-call?mode=me|someone&channelId&agentId`; presentation set in `_layout`). */
export default function PhoneCallRoute() {
  return <PhoneCallSheet />;
}
