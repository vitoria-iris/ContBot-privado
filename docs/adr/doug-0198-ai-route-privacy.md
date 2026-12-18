# doug-0198 — Where a workspace's AI calls go, and what the decision model reads

Accepted 2026-12-18. Extends [0073](0073-jev-key-self-host.md) and [0146](0146-custom-endpoints.md).

A workspace may need its conversations to stay in a region, or to reach no model but the one it chose. Until now every
OpenRouter call went to OpenRouter's global address, and the decision model (Jev: the auxiliary model that routes
messages and judges turns, on the installation's key) read every workspace.

Each workspace now keeps two settings in `organization_settings` (columns of this instance's own, `EXTRA_COLUMNS`):

- `ai_route`: `anywhere` (the default, as before), `europe` or `usa`. OpenRouter serves a region from its own address
  (`eu.openrouter.ai`, `us.openrouter.ai`): the request is decrypted and served there, or refused when no provider in
  the region serves the model. Key, models and body stay the same.
- `decision_model_reads`: on by default. Off, Jev is never called for the workspace, and the workspace's own AI decides
  in its place (the small model of ADR 0074, which follows the route like any other call). With `europe` it is always
  off, and can't be turned on while the route holds.

Every OpenRouter call takes the route:

- The Model Gateway passes `StreamOptions.region` on each of its four ways to a provider (an agent's turn, an org call
  such as the router's, an agent's helper call, a key check). The OpenRouter adapter sends it to the regional address.
  A call through a relay (DougBot's wallet relay serving a house key) can't promise where it is served, so with a route
  it is refused instead of made. Other providers ignore the field: their calls never go through OpenRouter.
- Jev's way per workspace (`JevKey.forOrg`) reads the settings before every call. With the switch off there is no way,
  and the callers already fall back (`JevOffError`, `JevOrgSource.usable`). With a route, only an OpenRouter key is
  used, at the regional Decisions address: TypeSafe's own API, the courtesy week's relay and the wallet relay can't
  follow a region, so a routed workspace gets no Jev through them.

Not covered: DougBot's own relays serving other installations (`/api/wallet-relay/v1`, `/api/jev-relay/v1`) don't learn
a remote workspace's route; a routed workspace never calls them, per the rules above. Model listings and key checks
against `/models` and `/key` carry no workspace content and stay on the global address.

Owners and administrators change the settings in Configurações › Privacidade (`GET`/`PUT …/ai-privacy`), recorded in
the audit log as `organization.ai_privacy`.
