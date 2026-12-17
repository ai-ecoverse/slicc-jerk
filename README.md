# slicc-jerk

`jerk` gets, lists, creates and drops OAuth tokens on macOS, Linux and Windows, and inside [SLICC 7](https://www.sliccy.ai/7/) ("seven"). Most services already ship a CLI that knows how to sign you in, so jerk asks that CLI (`gh`, `npm`, `wrangler`, `aio`, …) for its token, or runs the OAuth flow itself when there is no CLI. Scripts, skills and agents get one command and one set of exit codes for all of them. Adding a provider is configuration, not code.

The name is the ice-cream kind: a soda jerk serves you what you asked for.

## Install

```sh
curl -fsSL https://get.sliccy.ai/jerk | sh
```

The installer puts `jerk` in `~/.local/bin` (`--dir` or `INSTALL_DIR` to change it, `--version` or `VERSION` to pin one), checks it against the release's `SHA256SUMS`, and never uses `sudo`. The same script is a [release asset](https://github.com/ai-ecoverse/slicc-jerk/releases/latest/download/install.sh) if get.sliccy.ai is unreachable. `jerk upgrade` updates it in place later.

- **npm:** `npm install -g @ai-ecoverse/slicc-jerk`. A small Node launcher picks the platform package `@ai-ecoverse/slicc-jerk-<os>-<arch>`.
- **slicc:** the [slicc CLI](https://github.com/ai-ecoverse/slicc-cli) installs jerk with it, or with `slicc install jerk`.
- **Binaries:** [GitHub releases](https://github.com/ai-ecoverse/slicc-jerk/releases) carry `jerk-<os>-<arch>` with `SHA256SUMS` and build provenance. Linux builds are static (musl). macOS builds are signed with a Developer ID (`ai.sliccy.jerk`) and notarized. Windows builds are unsigned, so SmartScreen may warn on first run.

## Quick start

```sh
jerk list                       # every provider, and whether its CLI is installed
jerk github create              # sign in through gh
jerk github get                 # the token on a terminal, masked in a pipe
curl -H "Authorization: Bearer $(jerk github get --reveal)" https://api.github.com/user
jerk github get --scope repo    # exit 3 unless the token covers repo
jerk github drop                # sign gh out (asks first)
```

jerk never signs in on its own: without a token, `get` exits 3 and names the `create` to run (`get --login` on a terminal runs it).

## Commands

| command | what it does |
| --- | --- |
| `jerk list` | every provider, and whether its CLI is here |
| `jerk <provider> get` | the token: in full on a terminal or with `--reveal`, masked (`gho_…1234`) in a pipe |
| `jerk <provider> create` | sign in, or mint a new token |
| `jerk <provider> list` | the accounts or tokens the provider knows |
| `jerk <provider> drop [<id>]` | sign out, revoke or forget (asks first unless `--yes`) |
| `jerk <provider> lease`, `drop --lease`, `sync` | [fnox](#fnox) leases |
| `jerk mcp:<server> …`, `jerk mcp:url:<url> …` | [MCP servers](#mcp-servers) |
| `jerk tab list / export / import` | [move a tab's session](#moving-a-tabs-session) |
| `jerk intercept` | catch an OAuth redirect in a browser for any client |
| `jerk config path / check / show <provider> / fnox` | where config lives, validate it, show a provider, print fnox stanzas |
| `jerk upgrade [--check]` | replace this jerk with the latest release |

Common options:

| option | meaning |
| --- | --- |
| `--scope S` | the scopes to ask for, or to require on `get` |
| `--reveal` | print the real token, even in a pipe |
| `--json` | machine-readable output |
| `--refresh` | refresh now; prints a status, not the token |
| `--force` | sign in again, or replace a kept key |
| `-p k=v` | a provider parameter, such as `-p host=github.example.com` |
| `--cdp URL` | the browser to use, as a port, `host:port`, `ws://…` or `http://…` |
| `--config FILE` | an extra providers file (or `SLICC_JERK_CONFIG`) |

A token already in one of the provider's variables (`GH_TOKEN`, `GITHUB_TOKEN`, …) always wins over the CLI, the way gh itself behaves.

| exit | meaning |
| --- | --- |
| 0 | ok |
| 1 | error |
| 2 | usage, config or policy refusal |
| 3 | needs an interactive sign-in, or the token doesn't cover `--scope` |
| 4 | not available here: the CLI is missing or too old, no browser, no linked slicc CLI |
| 5 | unsupported for this provider or runtime |

`jerk upgrade` checks the download against `SHA256SUMS`, and leaves a copy from npm, cargo or `slicc install jerk` to that tool.

## Providers

Built in: `github`, `npm`, `claude`, `openai`, `huggingface`, `cloudflare`, `aws`, `gcloud`, `microsoft-graph`, `adobe-aio`, `firefly`, `aem`, `fastly`, `xai`, `linkedin`, `printful`, `gmail`, `google`, `garmin`, `rescuetime`, `slack`, `kagi`, `elevenlabs` and `openrouter`. Every [MCP server](#mcp-servers) is one too. `jerk config show <provider>` prints exactly what a provider runs, and [providers.toml](crates/jerk-core/providers.toml) holds them all.

| provider | backed by | worth knowing |
| --- | --- | --- |
| `github` | `gh` | `--scope` understands implied scopes (`repo` covers `public_repo`); `-p host=…` for GitHub Enterprise |
| `npm` | `npm` | `create` mints a granular token (npm 11.6.3+) that `drop <id>` revokes |
| `claude` | Claude Code | `create` runs `claude setup-token` and keeps the one-year token |
| `openai` | Codex CLI | the API key from `~/.codex/auth.json`; a ChatGPT-only sign-in has none, so run `codex login --with-api-key` |
| `huggingface` | `hf` | |
| `cloudflare` | `cf`, then `wrangler`, then jerk's own sign-in | `get` through `cf` mints an API token from `-p policies=…` and `CLOUDFLARE_ACCOUNT_ID` |
| `aws` | AWS CLI v2 | SSO sign-in; `lease` gives the key, secret and session token |
| `gcloud` | `gcloud`, then jerk's own sign-in | |
| `microsoft-graph` | `az`, then jerk's own sign-in | one grant for Outlook, SharePoint, Excel and Teams |
| `adobe-aio` | `aio`, then IMS server-to-server | `-p client_id=… -p client_secret=…` for an OAuth Server-to-Server token |
| `firefly` | jerk's own | Firefly Services server-to-server; needs `-p client_id=… -p client_secret=…` |
| `aem` | `aem-ext`, then jerk's own sign-in | needs `-p org=… -p site=…`; send the token as `Authorization: token …`, never `Bearer` |
| `fastly` | `fastly` | `-p profile=…` picks a profile |
| `xai` | jerk's own | |
| `linkedin` | jerk's own | needs your LinkedIn app's `-p client_id=… -p client_secret=…` |
| `printful` | `printful` | |
| `gmail`, `google` | jerk's own | `google` takes Calendar, Drive, Sheets or Docs scopes with `--scope`; set `GWS_CLIENT_ID` / `GWS_CLIENT_SECRET` if Google refuses the default client |
| `garmin` | jerk's own, in a browser | `GARMIN_TOKEN` for Garmin Connect |
| `rescuetime` | jerk's own, in a browser | keeps the key you create on RescueTime's key page |
| `slack` | jerk's own, in a browser | `create -p workspace=<id>` keeps a signed-in browser's session |
| `openrouter` | jerk's own | no app registration needed |
| `kagi`, `elevenlabs` | a pasted key | `create` opens the key page and reads the key you paste or pipe in |

Each provider's own variable (such as `FASTLY_API_TOKEN` or `KAGI_API_KEY`) wins when it's set. For a key jerk only keeps, `drop` forgets it; revoke it on the provider's site.

## Adding a provider

Providers are TOML tables. Put your own in `~/.config/slicc-jerk/providers.toml` (`%APPDATA%\slicc-jerk\providers.toml` on Windows). An administrator can add system files, and lock providers there (`/etc/slicc-jerk/providers.d/` on Linux, `/Library/Application Support/slicc-jerk/providers.d/` on macOS, `%ProgramData%\slicc-jerk\providers.d\` on Windows). A later layer's provider replaces a built-in one of the same name. `jerk config path` shows where each layer lives, and `jerk config check` validates them.

A provider backed by a CLI names the commands to run:

```toml
[providers.github]
name = "GitHub (gh)"
env = ["GH_TOKEN", "GITHUB_TOKEN"]
domains = ["api.github.com", "github.com"]
requires = "gh"
params = { host = "github.com" }
get = { run = ["gh", "auth", "token", "--hostname", "{host}"], parse = "text" }
create = { run = ["gh", "auth", "login", "--web", "--hostname", "{host}", "--scopes", "{scope}"], interactive = true }
drop = { run = ["gh", "auth", "logout", "--hostname", "{host}", "--user", "{id}"], interactive = true }
```

Commands are argument lists, never shell strings. `{host}` and other placeholders come from `params` and `-p`. `parse` says how to read the token: `text`, `jwt`, `json:<pointer>`, or `scan:<prefix>` to pick it out of screen output.

A provider with no CLI gets an `[oauth]` block instead, and jerk runs the flow itself:

```toml
[providers.xai.oauth]
mode = "auto"
flow = "pkce"
authorize_url = "https://auth.x.ai/oauth2/authorize?response_type=code&client_id={client_id}&redirect_uri={redirect_uri}&scope={scope}&code_challenge={code_challenge}&code_challenge_method=S256&state={state}"
token_url = "https://auth.x.ai/oauth2/token"
client_id = "b1a00492-073a-47ea-816f-4c329264a828"
redirect_uri = "http://127.0.0.1:56121/callback"
scope = "openid profile email offline_access grok-cli:access api:access"
capture = { at = "request", from = "query", param = "code" }
```

`mode` is `loopback`, `device`, `intercept` (catch the redirect in a browser), `auto` (loopback when the port is free) or `client_credentials`. jerk keeps the grant in the OS keyring and refreshes it on `get`.

A command can also be a list of steps tried in order, skipping any whose CLI is missing or too old: `jerk config show cloudflare` shows `cf`, then `wrangler`, then jerk's own sign-in.

## MCP servers

Every server with a `url` in [pi](https://github.com/earendil-works/pi)'s `~/.pi/agent/mcp.json` is a provider named `mcp:<server>`, with its token in `MCP_<SERVER>_TOKEN`. Any other server can be named by its URL. [mcpcat](https://github.com/ai-ecoverse/mcpcat) signs in through these providers whenever jerk is installed.

```sh
jerk mcp:linear create            # find the authorization server, register, sign in
jerk mcp:linear import-pi         # or copy an existing sign-in from pi
jerk mcp:url:https://mcp.example.com/mcp create
```

`--no-browser` prints the sign-in URL and reads the redirected URL from stdin.

## Moving a tab's session

`jerk tab` copies one tab's signed-in state (cookies, `localStorage` and `sessionStorage`) into another tab, in the same Chromium browser or a different one. It's like `playwright teleport` from [slicc-cdp](https://github.com/ai-ecoverse/slicc-cdp), but you pick the tab and the state goes through a file or a pipe.

```sh
jerk tab list --cdp 9222
jerk tab export --url mail.example.com --cdp 9222 > tab.bundle
jerk tab import --cdp 9333 < tab.bundle
```

Treat the bundle like a password; jerk won't print it to a terminal. IndexedDB, service workers, other sites' cookies and device-bound credentials don't move. jerk never touches a seven tab's cookies.

## fnox

jerk is a lease backend for [fnox](https://fnox.jdx.dev). `jerk config fnox github` prints the stanza for `~/.config/fnox/config.toml`, and `--proxy` adds proxy rules for the provider's hosts:

```toml
[leases.github]
type = "command"
create_command = "jerk github lease"
revoke_command = "jerk github drop --lease"
duration = "1h"
```

`sync --fnox <SECRET> --provider <p>` copies a token into an encrypting fnox provider, never `plain`. On Windows, fnox needs an `sh` on `PATH`.

## Finding a browser

Browser sign-ins, `jerk tab` and `jerk intercept` find a Chromium with remote debugging the same way [slicc-cdp](https://github.com/ai-ecoverse/slicc-cdp#finding-a-browser) does: `--cdp`, then `SLICC_CDP_URL`, then the browsers `slicc browsers` knows, then a saved endpoint, then ports 9222–9229. jerk names the browser it picked on stderr, and when it finds none it exits 4 and says what it tried. It only dials browsers on this machine, or on the host you named.

## In SLICC

The npm package also carries `jerk.wasm`, which seven runs as a [slicc-kernel](https://github.com/ai-ecoverse/slicc-kernel) command. There, tokens go straight into the [vault](https://github.com/ai-ecoverse/slicc-vault): `get` prints only a placeholder, even with `--reveal`, and the vault refreshes the token. OAuth sign-ins run in seven's browser; MCP sign-ins happen in Settings › MCP servers. Sign-ins that need a real CLI run on your machine, through the [slicc CLI](https://github.com/ai-ecoverse/slicc-cli)'s link. `lease` and `sync` aren't available in seven.

A host that seven routes through a linked slicc CLI gets no token yet: requests answer 403 `exit-link`. Under Settings › Network, send such hosts (for AEM, `api.aem.live` and `admin.hlx.page`) through "this computer".

## Security

- jerk prints a token only to a terminal or with `--reveal`, and never logs one or puts it in an error.
- A CLI's token stays in that CLI's store. What jerk keeps itself (its own grants, a token a CLI prints once, a pasted key) goes in the OS keyring, or a private 0600 file if configured. On Linux that keyring doesn't survive a reboot.
- Provider CLIs run from argument lists, never through a shell, and without the provider's token variables. On Windows, jerk refuses shell metacharacters in arguments to `.cmd` and `.bat` launchers; upgrade to 1.3.5 or later for that.
- OAuth URLs must be https (http only on loopback), and a captured redirect must match the configured one exactly.
- In seven, jerk seals tokens into the vault and fails closed when it can't.

## `@ai-ecoverse/jerk-oauth`

jerk's OAuth core, compiled to WebAssembly for the browser. [slicc-bios](https://github.com/ai-ecoverse/slicc-bios) uses it for sign-ins in seven and [slicc-vault](https://github.com/ai-ecoverse/slicc-vault) for refreshes. It does no I/O: the caller does every fetch and supplies the clock and random bytes. Its API is in [crates/jerk-oauth-wasm](crates/jerk-oauth-wasm).

## Related projects

- [slicc-cli](https://github.com/ai-ecoverse/slicc-cli): links seven to this machine, installs jerk, and runs it over that link.
- [slicc-kernel](https://github.com/ai-ecoverse/slicc-kernel): seven's process kernel, which runs `jerk.wasm`.
- [slicc-vault](https://github.com/ai-ecoverse/slicc-vault): the sealed store for tokens in seven.
- [slicc-bios](https://github.com/ai-ecoverse/slicc-bios): boots seven and runs its sign-ins with `jerk-oauth`.
- [slicc-cdp](https://github.com/ai-ecoverse/slicc-cdp) and [slicc-browsers](https://github.com/ai-ecoverse/slicc-browsers): browser control and discovery.
- [mcpcat](https://github.com/ai-ecoverse/mcpcat): a curl for MCP, which signs in through jerk.
- [fnox](https://fnox.jdx.dev): secrets and leases, with jerk as a lease backend.

## Development

- `npm run lint`: lint, shellcheck, rustfmt and clippy.
- `npm test`: builds jerk and runs the integration tests in [test/integration/](test/integration/), which drive the real CLI against fake provider CLIs and stub servers. They are the specification of jerk's behaviour.
- `npm run test:unit`: local unit tests with coverage.
- `npm run build:wasm` and `npm run build:oauth-wasm`: `jerk.wasm` and `@ai-ecoverse/jerk-oauth`.

CI runs lint and the integration tests on every pull request, through [slicc-shared-web](https://github.com/ai-ecoverse/slicc-shared-web)'s pipeline. Every merge to `main` is released by semantic-release.

## License

Apache-2.0
