# The operator API on the main port, for a private name alone

Status: proposed (2026-12-25). Amends ADR 0056 §3 (a listener of its own).

## Context

The operator API has its own listener (`OPERATOR_API_PORT`, 3001) so that it is never on the port the internet uses.
Some hosts forward a single port per service, on their private network too: there, another service of the same project
can't reach 3001, and the owner's panel has no way in.

## Decision

- `OPERATOR_API_INTERNAL_HOST`, unset by default: the private name and port the caller uses, e.g. `contobot:3000`.
  With it, the main listener hands the operator API a request only when all of these hold:
  1. its `Host` is exactly that name;
  2. its path is under `/api/operator/v1`;
  3. it carries no header a proxy adds (`Forwarded`, `X-Forwarded-*`, `Via`, `X-Real-IP`…).
  Anything else goes on to the app, which answers as it does today.
- The token is asked as always. The name and the headers are extra doors, not the lock.
- The name must be private by its shape (a single word, or `.internal`/`.local`), and can't be `PUBLIC_URL`'s.
- The listener on 3001 stays as it was, and is still the way to use wherever it can be reached.

## Consequences

- `Host` is written by the caller. What keeps the internet out is the host's public entrance, which routes by the
  public name and adds forwarding headers. An entrance that passes any name on without adding one leaves only the
  token: check yours before relying on this.
- A private network that adds those headers itself (some service meshes) is refused, with one warning in the log that
  names the header.
