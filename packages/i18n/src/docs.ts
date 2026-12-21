import type { AppLocale } from "./locale";

/**
 * The site of the project DougBot is based on: only the "based on" line of the About screens and the landing's
 * credits link to it (the attribution of the NOTICE). Nothing else sends a person there (docs/adr/doug-0044-dougbot-official-repo.md).
 */
export const DOCS_SITE = "https://agentes.chat";

/** MausBot (OpenMausBot, Apache-2.0): some of its code is in DougBot, changed, credited beside agentes.chat (NOTICE). */
export const MAUSBOT_SITE = "https://mausbot.com";

/**
 * ContoBot is self-hosted: help lives on the server the person is already using (`/docs`), and the desktop app is
 * built from this repository. Nothing here points at a hosted site.
 */
export const BRAND_SITE = "";

/** A help page on this instance (the index without `slug`), at a section: the page reads the reader's language. */
export const appDocsUrl = (slug?: string, section?: string) =>
  `/docs${slug ? `/${slug}` : ""}${section ? `#${section}` : ""}`;

/** A docs page (the index without `slug`), at a section: this instance's own, which reads the reader's language. */
export const docsUrl = (_locale: AppLocale, slug?: string, section?: string) => appDocsUrl(slug, section);

/** Where a person gets the desktop app: this repository, which is what a self-hosted install builds from. */
export const DOWNLOAD_URL = "https://github.com/vitoria-iris/ContoBot";
