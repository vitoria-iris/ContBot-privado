import type { AuthConfig, Instance } from "../api/types";

/**
 * The About screen's links (AGPL-3.0's Appropriate Legal Notices and the attribution its section 7(b) term asks for,
 * see NOTICE). The same on every server: there is no setting that hides them.
 */
export const LICENSE_URL = "https://www.gnu.org/licenses/agpl-3.0.html";

/** Mirror of `SOURCE_URL`'s default (packages/config/src/schema.ts), for a server too old to send `sourceUrl`. */
export const PUBLIC_SOURCE_URL = "https://github.com/vitoria-iris/ContoBot";

/** Firecrawl's upstream repository, attributed under AGPL-3.0 when native Firecrawl Local is active. */
export const FIRECRAWL_SOURCE_URL = "https://github.com/firecrawl/firecrawl";

/**
 * A self-hosted server: never agentes.chat Cloud, nor before the server's config arrives, so the Cloud never shows
 * what is only for self-hosting for a moment.
 */
export const selfHosted = (server: AuthConfig | undefined) => server !== undefined && server.cloud !== true;

/**
 * Whether the About screen shows: on every server, ContoBot's own included, for everyone, once the server's config
 * arrives. NOTICE asks for the attribution where everyone who uses a work based on agentes.chat can find it, over a
 * network too, so nothing about the server hides it (docs/adr/doug-0125-source-offer.md, addendum 2026-12-25).
 */
export const showsAbout = (server: AuthConfig | undefined) => server !== undefined;

/**
 * Where About's "Source code" leads: what the server says (its own archive when it has one, else its `SOURCE_URL`), and
 * the public repository for a server that says nothing or whose answer failed. Null only while the answer is on its way.
 */
export const aboutSource = (
  instance: Pick<Instance, "sourceUrl"> | undefined,
  server: AuthConfig | undefined,
  failed = false,
): string | null =>
  instance?.sourceUrl || server?.sourceDownload || (instance !== undefined || failed ? PUBLIC_SOURCE_URL : null);
