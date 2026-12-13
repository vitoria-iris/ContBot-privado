const hosts = ["localhost", "127.0.0.1", "[::1]"];

export function claudeLoopback(raw: string) {
  try {
    if (raw.length > 16384) return;
    const page = new URL(raw);
    if (
      page.protocol !== "https:" ||
      page.username ||
      page.password ||
      page.port ||
      !["claude.ai", "claude.com", "anthropic.com"].some((h) => page.hostname === h || page.hostname.endsWith(`.${h}`))
    )
      return;
    const [state, extra] = page.searchParams.getAll("state");
    const redirects = page.searchParams.getAll("redirect_uri");
    if (!state || extra !== undefined || redirects.length !== 1 || !redirects[0]) return;
    const target = new URL(redirects[0]);
    if (
      target.protocol !== "http:" ||
      !hosts.includes(target.hostname) ||
      !Number(target.port) ||
      target.username ||
      target.password ||
      target.search ||
      target.hash ||
      target.pathname !== "/callback"
    )
      return;
    return { port: Number(target.port), path: target.pathname, state };
  } catch {
    return;
  }
}

export function validClaudeQuery(query: string, state: string) {
  if (!query || query.length > 8192 || /[^a-zA-Z0-9._~%+&=-]/.test(query)) return false;
  const params = new URLSearchParams(query);
  return (
    params.getAll("state").length === 1 &&
    params.get("state") === state &&
    params.getAll("code").length === 1 &&
    !!params.get("code")
  );
}
