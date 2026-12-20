import { type ReviewWords, reviewWords } from "@contobot/client";
import { useTranslation } from "react-i18next";

export { frameCode, type ReviewWords, timecode } from "@contobot/client";

/** The review's words in the page's language (they live in `@contobot/client`, shared with the phone). */
export function useReviewWords(): ReviewWords {
  const { i18n } = useTranslation();
  return reviewWords(i18n.language);
}
