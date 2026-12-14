# slicc-jerk

`jerk` gets, lists, creates and drops OAuth tokens on macOS, Linux and Windows, and inside [SLICC 7](https://www.sliccy.ai/7/) ("seven"). Scripts, skills and agents need tokens for GitHub, npm, Cloudflare, Google and many other services, and most of those services already ship a CLI that knows how to sign you in. jerk asks that CLI (`gh`, `npm`, `wrangler`, `aio`, …) for its token, or runs the OAuth flow itself when there is no CLI, and gives you one command and one set of exit codes for all of them. Adding a provider is configuration, not code.

The name is the ice-cream kind: a soda jerk serves you what you asked for.

- [Install](#install) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Related projects](#related-projects)
- Reference: [Commands](#commands) · [Finding a browser](#finding-a-browser) · [Providers](#providers) · [Configuring providers](#configuring-providers) · [MCP servers](#mcp-servers) · [Moving a tab's session](#moving-a-tabs-session) · [fnox](#fnox) · [In SLICC](#in-slicc) · [Security](#security) · [`@ai-ecoverse/jerk-oauth`](#ai-ecoversejerk-oauth)

## Install

```sh
curl -fsSL https://get.sliccy.ai/jerk | sh
```

The installer puts `jerk` in `~/.local/bin` (`INSTALL_DIR` or `--dir` to change it, `VERSION` or `--version` to pin one), checks it against the release's `SHA256SUMS`, and never uses `sudo`. Pass options with `sh -s -- --help`. The same script is a [release asset](https://github.com/ai-ecoverse/slicc-jerk/releases/latest/download/install.sh) if get.sliccy.ai is unreachable. `jerk upgrade` updates it later.

- **npm:** `npm install -g @ai-ecoverse/slicc-jerk`. A small Node launcher picks the platform package `@ai-ecoverse/slicc-jerk-<os>-<arch>`.
- **slicc:** the [slicc CLI](https://github.com/ai-ecoverse/slicc-cli#companion-tools) installs jerk with it, or with `slicc install jerk`.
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

jerk never signs in on its own. When there's no token, `get` exits 3 and names the `create` to run, so a script can tell "sign in first" apart from a real error.

## How it works

- **Providers** are TOML tables. The [built-in ones](#providers) cover 24 services; each says which CLI to run for `get`, `create`, `list` and `drop`, or how to run the OAuth flow itself. A provider can chain steps, such as `cf`, then `wrangler`, then jerk's own sign-in. Your own or your organisation's files add or replace providers; see [Configuring providers](#configuring-providers).
- **Tokens stay where they are.** A CLI's token stays in that CLI's store. jerk keeps only what it signs in for or is handed itself (its own OAuth grants, a token a CLI prints once, a pasted key), in the OS keyring by default or a 0600 file when configured. A token in the provider's environment variable (`GH_TOKEN`, …) always wins.
- **Tokens don't leak by accident.** jerk prints a token only to a terminal or with `--reveal`, and never in an error. See [Security](#security).
- **Browsers.** Some sign-ins, and `jerk tab`, drive a Chromium browser over CDP. jerk finds it the same way [slicc-cdp](https://github.com/ai-ecoverse/slicc-cdp#finding-a-browser) does.
- **MCP servers** in pi's `mcp.json`, or any MCP URL, are providers too, and [mcpcat](https://github.com/ai-ecoverse/mcpcat#sign-in) signs in through them.
- **fnox.** jerk is a lease backend for [fnox](https://fnox.jdx.dev), so short-lived tokens reach `fnox proxy`.
- **In seven**, jerk runs as `jerk.wasm` in [slicc-kernel](https://github.com/ai-ecoverse/slicc-kernel#wasi-programs) and seals every token into [slicc-vault](https://github.com/ai-ecoverse/slicc-vault#kernel-oauth-refresh); you only ever see a placeholder. Sign-ins that need a real CLI run on your machine through the [slicc CLI's link](https://github.com/ai-ecoverse/slicc-cli#jerk-slicc-jerk-over-the-link). See [In SLICC](#in-slicc).
- **In the browser**, bios and the vault use [`@ai-ecoverse/jerk-oauth`](#ai-ecoversejerk-oauth), jerk's OAuth core as WebAssembly.

## Related projects

- [slicc-cli](https://github.com/ai-ecoverse/slicc-cli): links a running seven to this machine, installs jerk, and runs it over that link.
- [slicc-kernel](https://github.com/ai-ecoverse/slicc-kernel): seven's wasm process kernel, which runs `jerk.wasm`.
- [slicc-vault](https://github.com/ai-ecoverse/slicc-vault): the sealed store for tokens in seven, refreshed with `jerk-oauth`.
- [slicc-bios](https://github.com/ai-ecoverse/slicc-bios#vault): boots seven and runs its `[oauth]` sign-ins with `jerk-oauth`.
- [slicc-cdp](https://github.com/ai-ecoverse/slicc-cdp) and [slicc-browsers](https://github.com/ai-ecoverse/slicc-browsers#discovery): CDP, `playwright teleport`, and the browser discovery jerk uses.
- [mcpcat](https://github.com/ai-ecoverse/mcpcat): a curl for MCP, which signs in through jerk.
- [fnox](https://fnox.jdx.dev): secrets and leases, with jerk as a lease backend.
- [slicc](https://github.com/ai-ecoverse/slicc): SLICC 6, the browser-native agent jerk was first built for, and where its parts went in SLICC 7.

---

## Reference

The rest of this README is the contract for jerk's commands, configuration and guarantees.

### Commands

```
jerk list [--json]
jerk <provider> get    [--scope S] [--reveal] [--refresh] [--login] [--json] [-p k=v]
jerk <provider> list   [--json]
jerk <provider> create [--scope S] [--force] [--name N] [--expires D] [--cdp URL] [-p k=v]
jerk <provider> drop   [<id>] [--scope S] [--yes]
jerk <provider> lease
jerk <provider> drop --lease
jerk <provider> sync --fnox <SECRET> --provider <fnox provider> [--global]
jerk mcp:<server> create [--scope S] [--no-browser] | get | drop | import-pi
jerk mcp:url:<url> create [--scope S] [--no-browser] | get | drop | import-pi
jerk config path [--json] | check | show <provider> | fnox [--proxy] [<provider>...]
jerk intercept --authorize-url U --redirect R [--rewrite m=k=v]... [--pkce] [--exchange --token-url T --client-id C] [--cdp URL]
jerk intercept --from-file F.toml
jerk tab list [--cdp P] [--json]
jerk tab export (--tab ID | --url PATTERN) [--cdp P] > bundle
jerk tab import [--tab ID | --url PATTERN] [--cdp P] < bundle
jerk upgrade [--check] [--force]
```

`--config <file>` (or `SLICC_JERK_CONFIG`) adds a providers file on top of the others. `-p k=v` sets a provider parameter, for example `-p host=github.example.com`.

**`get`** prints the token to a terminal, or with `--reveal`; in a pipe it prints a masked form such as `gho_…1234`, so it doubles as a status check. `--json` prints `provider`, `source`, `masked`, `expires_at` and `scopes`, plus `token` only with `--reveal`. `--refresh` prints a status line, never the token. A token in one of the provider's `env` variables (`GH_TOKEN`, `GITHUB_TOKEN`, …) wins over the CLI, as in gh itself; for such a token `--scope` checks the JWT's `scp` or `scope` claim when there is one (the signature isn't verified), otherwise the provider's `scopes` command. jerk never signs in on its own: without a token `get` exits 3 and names the `create` to run, and `get --login` on a terminal runs it first.

| exit | meaning |
| --- | --- |
| 0 | ok |
| 1 | error |
| 2 | usage, config or policy refusal |
| 3 | needs an interactive sign-in, or the token doesn't cover `--scope` |
| 4 | not available here: the CLI is missing or too old, no browser, no linked slicc CLI |
| 5 | unsupported for this provider or runtime |

**`upgrade`** (or `update`) replaces a jerk from install.sh or the releases page with the latest release, in place. `--check` only reports whether one is newer.

- It fetches over https only, and the download must match the release's `SHA256SUMS` and answer `--version` with the release version before it replaces the old binary.
- It reads the latest tag from the redirect of `https://github.com/ai-ecoverse/slicc-jerk/releases/latest` and downloads from `releases/download/<tag>/`, sparing the API's 60 unauthenticated requests an hour. Only when github.com names no release does it ask the API's `releases/latest`, with `GH_TOKEN` (else `GITHUB_TOKEN`) as a bearer token sent to the API only; a used-up rate limit is named in the error.
- `SLICC_UPDATE_WEB_BASE` and `SLICC_UPDATE_API_BASE` replace `https://github.com` and `https://api.github.com`, for mirrors and tests; with only the API base set, jerk asks only that API. Overrides and redirect targets are shown only as an origin.
- It leaves alone a binary or directory it can't write, needs `--force` for a development build, and leaves a copy from npm, cargo or `slicc install jerk` to that tool, naming the command to run.
- The kernel build can't replace itself: it exits 5 and names the update from where `/proc/self/exe` says it runs: `sudo env PATH=/usr/local/share/pnpm/bin:/usr/local/bin:/usr/bin:/bin pnpm add -g @ai-ecoverse/slicc-jerk@latest` for exactly `/usr/local/share/pnpm/global/v<n>/<group>/node_modules/@ai-ecoverse/slicc-jerk/bin/jerk.wasm` (`<group>` a 64-digit hex hash, or hex parts joined by `-`), `pnpm add -g @ai-ecoverse/slicc-jerk@latest` for the same layout under `~/.local/share/pnpm/global/`, and otherwise to update `@ai-ecoverse/slicc-jerk` the way it was installed. Its `--check` makes one tokenless API request through the kernel's fetch proxy, which must be an IP address; it refuses any redirect it sees and requires the final `url` to be a release of this repository under that API. The exchange has a 10-second budget after connecting, a 64 KiB head and 4 MiB body cap, and fixed failure messages.
- An unknown provider's error suggests an update, since a newer jerk may have it built in.

### Finding a browser

`jerk tab`, `jerk intercept` and `jerk <provider> create` find a CDP browser in the same order and with the same messages as `playwright-cli` and `curlwright` from [slicc-cdp](https://github.com/ai-ecoverse/slicc-cdp#finding-a-browser), through `cdp_client::resolve` in [slicc-cdp-client](https://crates.io/crates/slicc-cdp-client). The first step that yields an endpoint wins:

1. `--cdp <value>`.
2. `SLICC_CDP_URL`.
3. `slicc browsers --json`, when `slicc` is on `PATH`: a browser with a seven tab on `--seven-origin` (create only), then `sevenOpen`, then a slicc profile, then the best tier; loopback `ws://` only.
4. The newest live `DevToolsActivePort` under slicc `seven-profiles`, legacy `profiles` and SLICC six profile dirs, checked with a loopback `/json/version` whose websocket pathname must match the file.
5. The loopback endpoint `playwright-cli` saved for the working directory (`slicc/playwright-cli/sessions/` under the user config dir), which jerk only reads. One found by the port probe is reused only while it answers; a non-loopback one is never dialled.
6. The first of `127.0.0.1:9222`-`9229` whose `/json/version` answers (`SLICC_CDP_PORTS` replaces the range in tests, which never dial 9222-9229).

The kernel build stops after step 2 and uses `127.0.0.1:9222`, as the slicc-cdp wasm builds do; `jerk tab` there needs `SLICC_CDP_URL`.

| `--cdp` / `SLICC_CDP_URL` | Example | Means |
| --- | --- | --- |
| port | `9333` | `http://localhost:9333/json/version` |
| host, host:port | `localhost`, `127.0.0.1:9333`, `[::1]:9333` | that host's `/json/version`, port 9222 when left out |
| `http://`, `https://` | `http://127.0.0.1:9333` | `/json/version` discovery |
| path-less `ws://`, `wss://` | `ws://127.0.0.1:9333` | `/json/version` discovery |
| `ws://`, `wss://` with a path | `ws://127.0.0.1:9333/devtools/browser/<id>` | dialled as it is |
| `auto` | `--cdp auto` | skip this step and `SLICC_CDP_URL` |

Anything else, `0` included, exits 2 with `unsupported CDP URL "<value>" (expected a port, host:port, ws://, wss://, http://, or https://; use --cdp auto to search for a running browser)`. A misspelt option gets a hint, such as `Did you mean --cdp?`.

- **No foreign sockets.** A `webSocketDebuggerUrl` from `/json/version` is dialled only when it is `ws://` or `wss://` on the host jerk asked, or on this machine when jerk asked this machine. Anything else is refused before dialling with `CDP discovery at <url> returned <socket>, a host other than this machine; refusing to dial it`, and the port probe skips that port. This machine means the literal `localhost`, `127.x.x.x`, `::1`, `0.0.0.0` and `::`, not look-alikes (`evil.localhost`, `127.0.0.1.`, `0x7f.0.0.1`, `127.0.0.1@evil.example`).
- A saved endpoint that doesn't answer is named in the error instead of falling through to the port probe.
- Before connecting, jerk prints the endpoint and the step that picked it on stderr, never stdout, where a token may go:

  ```
  * CDP http://127.0.0.1:9222/json/version (via slicc browsers)
  ```

- When nothing is found, it exits 4 and says why each step was passed over:

  ```
  jerk tab: no CDP browser found. Tried, in order:
    --cdp               not given
    SLICC_CDP_URL       not set
    slicc browsers      slicc not on PATH, or it failed
    DevToolsActivePort  no live file under slicc seven-profiles, profiles, or six profiles
    saved endpoint      none for this directory
    port probe          nothing answered on 127.0.0.1:9222-9229
  Pass --cdp <port|host:port|ws://...|http://...>, set SLICC_CDP_URL, or start a browser with --remote-debugging-port.
  ```

**Sign-ins.** A `loopback` or `auto` sign-in opens its page in the CDP browser when `--cdp` or `SLICC_CDP_URL` is given, or when stdin isn't a terminal and a browser is found; otherwise in the system browser. With a local browser, jerk says where it opened the page and how long it waits, or prints the URL to open by hand. With a remote endpoint, or a local port that belongs to a connected `slicc … cdp` relay in `slicc tray --json`, jerk captures the callback over CDP instead, needing no free callback port. Another tunnel that looks local can't be detected; use `mode = "intercept"` for it. Device, client-credentials and CLI providers say `--cdp` is ignored, except Fastly SSO in seven.

### Providers

Built in: `github`, `npm`, `claude`, `openai`, `huggingface`, `cloudflare`, `aws`, `gcloud`, `microsoft-graph`, `adobe-aio`, `firefly`, `aem`, `fastly`, `xai`, `linkedin`, `printful`, `gmail`, `google`, `garmin`, `rescuetime`, `slack`, `kagi`, `elevenlabs` and `openrouter`. Every [MCP server](#mcp-servers) is one too. `jerk config show <provider>` prints the definition in effect, and [providers.toml](crates/jerk-core/providers.toml) holds them all.

<details>
<summary>What each built-in provider runs</summary>

| id | backed by | notes |
| --- | --- | --- |
| `github` | `gh` | `--scope` understands GitHub's implied scopes (`repo` covers `public_repo`). `-p host=…` for GitHub Enterprise. |
| `npm` | `npm` | `get` reads `//registry.npmjs.org/:_authToken` from `$NPM_CONFIG_USERCONFIG` or `~/.npmrc`, since `npm config get` won't print it. `create` mints a granular token (npm 11.6.3+) and records only its id, for `drop <id>` to revoke. |
| `claude` | `claude` (Claude Code) | `create` runs `claude setup-token` and keeps the one-year token it prints once; `--force` gets a new one. Env `ANTHROPIC_API_KEY` wins. `list` needs Claude Code 2.1.41+. `drop` forgets the kept token and leaves the Claude Code sign-in alone. |
| `openai` | `codex` (Codex CLI) | `get` reads `OPENAI_API_KEY` from `${CODEX_HOME:-~/.codex}/auth.json`, no `codex` needed; env `OPENAI_API_KEY` wins. A ChatGPT-only sign-in has no API key (its access token is for `chatgpt.com`), so `get` exits 3; run `codex login --with-api-key`. Keyring-stored Codex credentials aren't read. No `list`. |
| `huggingface` | `hf` | Reads the token file in `huggingface_hub`'s order (`$HF_TOKEN_PATH`, `$HF_HOME/token`, `${XDG_CACHE_HOME:-~/.cache}/huggingface/token`); env `HF_TOKEN`, then `HUGGING_FACE_HUB_TOKEN`, wins. `drop [<name>]` logs out one named token. |
| `cloudflare` | `cf`, then `wrangler`, then browser OAuth | `get` via `cf` mints an account-owned API token and needs `CLOUDFLARE_ACCOUNT_ID` and `-p policies=…`, passed in a private file. Wrangler needs 4.57.0+ (4.65.0+ for `list`). The OAuth fallback uses Cloudflare's `cf` app on `localhost:8877`. Tokens are assumed to expire after 50 minutes. |
| `aws` | `aws` (CLI v2) | `get` prints `AccessKeyId`; `lease` also maps `AWS_SECRET_ACCESS_KEY` and, when present, `AWS_SESSION_TOKEN`. Env `AWS_*` wins when `AWS_ACCESS_KEY_ID` is set, even with no binary. Optional `-p profile=` / `-p region=`. `create` / `drop` are SSO login and logout. |
| `gcloud` | `gcloud`, then browser OAuth | Without the CLI, the Cloud SDK public desktop client on loopback `:8085` (`cloud-platform` scope). Tokens are assumed to expire after 55 minutes. |
| `microsoft-graph` | `az`, then Entra OAuth | The OAuth fallback is PKCE with the Microsoft Graph Command Line Tools app (`14d82eec-204b-4c2f-b7e8-296a70dab67e`), one delegated grant for Outlook, SharePoint, Excel and Teams, default scope `offline_access openid profile User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite Files.ReadWrite.All Sites.ReadWrite.All`. `--scope` (or `-p scope=…`) skips `az`, whose app gets only fixed Graph scopes: for Teams, `create --scope "offline_access Chat.ReadWrite ChannelMessage.Read.All Team.ReadBasic.All Channel.ReadBasic.All"`, then `get --scope Chat.ReadWrite`. Env `MICROSOFT_GRAPH_TOKEN`, `EXCEL_GRAPH_TOKEN` or `TEAMS_GRAPH_TOKEN` wins. |
| `adobe-aio` | `aio`, then IMS `client_credentials` | Interactive IMS through `aio` (default `-p ctx=cli`). `-p client_id=… -p client_secret=…` (optional `-p scope=…`, default includes `aem.cdn`) skips `aio` for an OAuth Server-to-Server token. Env `ADOBE_IMS_TOKEN`, then `AEM_EDGE_FUNCTIONS_TOKEN`. |
| `firefly` | jerk's own OAuth | IMS `client_credentials` for Firefly Services. Needs `-p client_id=… -p client_secret=…` (optional `-p org_id=… -p scope=…`). |
| `aem` | `aem-ext`, then browser OAuth | Needs `-p org=… -p site=…`; env `AEM_TOKEN` / `AEM_API_KEY` wins. With `aem-ext`, `create` registers a 365-day admin API key, printed once, with its jti kept for `drop`. Without it, jerk signs in through the aem-cli login on `admin.hlx.page` (redirect `http://localhost:56122/.aem/cli/login/ack`; confirm within 10 minutes) and keeps the admin JWT (about 24 hours) as `AEM_TOKEN`, valid on `admin.hlx.page` and `https://api.aem.live/<org>/sites/<site>/…` for Helix 5 and 6 sites. Send it as `Authorization: token …` or `X-Auth-Token: …`, never `Bearer`; in seven use `Authorization`, as the rules from `jerk config fnox --proxy aem` do. `-p login_host=…` picks another helix-admin host. |
| `fastly` | `fastly` | Env `FASTLY_API_TOKEN` wins. Native `create` runs `fastly sso`; in seven it's [browser SSO](#in-slicc). `-p profile=…` picks a profile, and native `drop <profile>` deletes it. |
| `xai` | jerk's own OAuth | Loopback PKCE in your browser. |
| `linkedin` | jerk's own OAuth | Authorization code caught over CDP. Needs your LinkedIn app's `-p client_id=… -p client_secret=…`. |
| `printful` | `printful` (skill CLI) | Store-level tokens for `api.printful.com`; `PRINTFUL_API_TOKEN` wins. `create -p token=…` stores a Developer Portal token, otherwise it mints one through a signed-in dashboard tab. |
| `gmail` | jerk's own OAuth | Loopback PKCE (`access_type=offline`) with Mozilla Thunderbird's public Google client unless `GWS_CLIENT_ID` / `GWS_CLIENT_SECRET` are set; `$GWS_REFRESH_TOKEN` is used when set. `drop` revokes at Google. |
| `google` | jerk's own OAuth | One grant for Calendar, Drive, Sheets, Docs and other Google APIs, as `GOOGLE_ACCESS_TOKEN`, separate from `gmail`'s. Name scopes with `--scope` or `-p scope=…` (such as `https://www.googleapis.com/auth/drive`); a bare `create` asks for `openid` and email. `create --scope` on an existing grant adds scopes (`include_granted_scopes=true`); `--force` asks for only what you name. The default client is `gmail`'s, which Google may refuse for Drive, Sheets and Docs; then use your own desktop client. `drop` revokes at Google. |
| `garmin` | jerk's own browser capture | Garmin SSO over CDP; the `ticket` from the `connect.garmin.com/modern` redirect is exchanged at `diauth.garmin.com` for `GARMIN_TOKEN` (`connectapi.garmin.com`). |
| `rescuetime` | jerk's own browser capture | `create` opens the API key page over CDP and keeps the key you create there once RescueTime accepts it. Env `RESCUETIME_API_KEY` wins. Send it as `Authorization: Bearer …` to `/anapi/*`. |
| `openrouter` | jerk's own OAuth | Loopback PKCE through `openrouter.ai/auth` (callback on `localhost:56124`), no app registration; the resulting key is `OPENROUTER_API_KEY`, with no expiry or refresh. Env `OPENROUTER_API_KEY` wins. |
| `slack` | jerk's own browser capture | `create -p workspace=<T… or E… id>` opens the workspace in an already signed-in browser and keeps the session `xoxc` token as `SLACK_TOKEN` and its `d` cookie as `SLACK_D_COOKIE`, valid until that browser session ends. Slack apps and admin approval are out of scope; for Slack's MCP server, use `jerk mcp:url:https://mcp.slack.com/mcp`. |
| `kagi` | a pasted key | `create` opens `https://kagi.com/api/keys` and reads the key you paste without echo, or from stdin (`printf %s "$KEY" \| jerk kagi create`); `--force` replaces it. Env `KAGI_API_KEY` wins. |
| `elevenlabs` | a pasted key | Like `kagi`, with `https://elevenlabs.io/app/settings/api-keys`. Env `ELEVENLABS_API_KEY`, then `XI_API_KEY`, wins. Send it as `xi-api-key: …`. |

For providers whose key jerk keeps (`claude`, `openrouter`, `rescuetime`, `slack`, `kagi`, `elevenlabs`), `drop` only forgets the local copy; revoke it on the provider's site.

</details>

### Configuring providers

Providers are TOML tables in layers, from lowest to highest priority. A provider in a later layer replaces the earlier one as a whole, except a system provider with `locked = true`. `jerk config check` validates every layer, and `jerk config path` shows where each one lives.

| layer | macOS | Linux | Windows |
| --- | --- | --- | --- |
| built-in | [providers.toml](crates/jerk-core/providers.toml), compiled into jerk | same | same |
| system | `/Library/Application Support/slicc-jerk/providers.d/*.toml` | `/etc/slicc-jerk/providers.d/*.toml` | `%ProgramData%\slicc-jerk\providers.d\*.toml` |
| user | `$XDG_CONFIG_HOME/slicc-jerk/providers.toml`, default `~/.config/slicc-jerk/providers.toml` | same | `%APPDATA%\slicc-jerk\providers.toml` |
| explicit | `--config <file>` or `SLICC_JERK_CONFIG` | same | same |

`SLICC_JERK_SYSTEM_DIR` overrides the system directory everywhere. On macOS, `jerk config check` warns while the old system directory `/etc/slicc-jerk/providers.d` still exists. jerk keeps its state (leases, minted token ids, file-stored grants) in `~/Library/Application Support/slicc-jerk` on macOS, `$XDG_STATE_HOME/slicc-jerk` (default `~/.local/state/slicc-jerk`) on Linux and `%LOCALAPPDATA%\slicc-jerk` on Windows; `SLICC_JERK_STATE_DIR` overrides it.

#### A CLI provider

```toml
[providers.github]
name = "GitHub (gh)"
env = ["GH_TOKEN", "GITHUB_TOKEN"]
domains = ["api.github.com", "github.com"]
requires = "gh"
params = { host = "github.com" }
get = { run = ["gh", "auth", "token", "--hostname", "{host}"], parse = "text" }
scopes = { run = ["gh", "auth", "status", "--hostname", "{host}", "--active", "--json", "hosts"], parse = "json:/hosts/{host}/0/scopes" }
create = { run = ["gh", "auth", "login", "--web", "--hostname", "{host}", "--scopes", "{scope}"], interactive = true }
drop = { run = ["gh", "auth", "logout", "--hostname", "{host}", "--user", "{id}"], interactive = true }
```

Commands are argument lists, never shell strings, and the CLI runs without the provider's token variables in its environment. `{name}` placeholders come from `params`, or from `scope`, `id`, `name`, `expires` and `user`. An argument whose placeholder is empty is dropped, together with the flag before it.

<details>
<summary>Provider and command fields</summary>

| provider field | meaning |
| --- | --- |
| `name` | display name |
| `env` | token variables; the first is checked before the CLI |
| `domains` | the hosts the token is for (fnox proxy rules) |
| `requires` | the CLI that must be on `PATH` |
| `params` | template defaults, overridable with `-p` |
| `kernel_login` | in seven, run the local CLI and open its sign-in page (see below); native `create` is unchanged |
| `max_age` | expiry to assume when the CLI reports none, such as `50m` |
| `store` | `keyring` (default) or `file`, for grants jerk keeps; `SLICC_JERK_STORE` sets the default |
| `lease_via` | `get` (default) or `create`, to mint a fresh token per fnox lease |
| `locked` | system files only: later layers can't replace this provider |
| `get`, `list`, `scopes`, `user`, `create`, `drop` | a command, or an array of commands tried in order ([Fallback chains](#fallback-chains)) |

| command field | meaning |
| --- | --- |
| `run` | the argument list |
| `read` | `get` only: read the token from a file instead: `{ ini = path, key = k }`, `{ file = path }` (trimmed) or `{ json = path, pointer = "/…" }` (a string). A missing, empty or null file, key or value moves the chain on. Paths expand `${NAME:-default}` (nested too) and a leading `~` |
| `parse` | `text`, `jwt`, `json:<pointer>`, or `scan:<prefix>`: the last token starting with `<prefix>` in screen output, ignoring ANSI codes and joining a token wrapped over lines |
| `fields` | `get` only: extra `env` names mapped to `json:<pointer>` values from the same stdout (multi-value credentials such as AWS) |
| `expiry` | `jwt`, or `json:<pointer>` to an RFC3339 or unix timestamp in the CLI JSON |
| `timeout` | such as `10s` |
| `min_version` | the oldest CLI version that supports this command (exit 4 below it) |
| `interactive` | the command keeps the terminal (sign-ins) |
| `echo` | an `interactive` `create` with `parse`: also show the CLI's screen output while jerk reads it, when stdin is a terminal |
| `ask` | a `create` with `keep = true` and nothing else but `needs` / `unless`: the http(s) page where the user makes a key. jerk prints it, opens it when stdin is a terminal, and keeps the key pasted without echo, or the first line of stdin otherwise (exit 3 when empty) |
| `keep` | `true` on a `create` with `parse` keeps the printed token in jerk's grant store, expiring after `max_age`; a `get` or `drop` step with `keep = true` and nothing else but `needs` / `unless` returns or forgets it |
| `link` | a `create` that may run from seven over the slicc link |
| `id`, `lookup` | for a `create` that mints a token: where to find its id for revocation |
| `requires` | this step's CLI, in place of the provider's |
| `oauth` | `true` for a `get`, `create` or `drop` step that uses the provider's `[oauth]` block, with nothing else but `needs` / `unless` |
| `needs` / `unless` | param names that must be non-empty / empty for this step to be available |
| `at_file` | params a `run` step passes as `@<path>` to a private file holding the value, removed when the step ends. An empty value, or one starting with `@`, passes as it is, but a `@` value is refused over the link. The step fails on macOS and Linux if the state directory is a symlink, isn't yours, or is group- or world-writable, and on Windows if a `.cmd` or `.bat` launcher can't take the path; jerk says so on stderr when a later step wins |

</details>

#### Let the provider CLI own the browser login in seven

A CLI provider can define `[providers.<id>.kernel_login]`, **instead of** an `[oauth]` block. In seven, jerk runs the program named by `requires`, opens the URL it prints, and returns its exit code; the CLI does the exchange and stores and refreshes its own credentials. For a CLI like Fastly that takes the whole loopback redirect on stdin:

```toml
[providers.fastly.kernel_login]
mode = "redirect"
args = ["auth", "login", "--sso", "--token", "{name}"]
authorize_prefix = "https://accounts.fastly.com/"
redirect_uri = "http://localhost:8080/callback"
remove_env = ["FASTLY_DEBUG_MODE"]
requires_cli = "@ai-ecoverse/wasi-fastly 17.2.0-2 or later"
```

- `args` uses the usual placeholders; the built-in Fastly provider sets `params.name = "sso"`, and `--name` overrides it.
- `authorize_prefix` must be a literal HTTPS URL with a slash after its host. The CLI must print the matching URL on its own stdout line (indentation is fine).
- `mode = "redirect"`: jerk intercepts a GET to exactly the configured loopback scheme, host, port and path in the new tab, and writes the full redirect and a newline only to the CLI's piped stdin. jerk doesn't seal, print or exchange it.
- `mode = "device"`, without `redirect_uri`: for a CLI that prints a verification URL and waits for approval. jerk opens the URL and waits, intercepting nothing and sending no input.
- In both modes jerk closes only the tab it created. `url_timeout` (default `30s`) bounds the wait for the URL and `timeout` (default `2m`) each later phase, both from `1ms` to `1h`.
- Configure only trusted CLIs whose login doesn't print tokens or echo private stdin: other output is forwarded. Provider token variables are always removed from its environment, and `remove_env` strips more, such as debug settings. `requires_cli` is an install hint for when the command is missing or never prints the URL. The CLI must support its mode; a listener-only CLI can't take a redirect on stdin.

#### An OAuth provider

A provider can have an `[oauth]` block instead of CLI commands. jerk then runs the flow itself.

```toml
[providers.xai]
name = "xAI Grok"
env = ["XAI_API_KEY"]
domains = ["api.x.ai"]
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

`create` signs in and keeps the grant in the OS keyring (service `slicc-jerk`), or with `store = "file"` in a 0600 file. On Linux that's the kernel keyring, which doesn't survive a reboot. `get` refreshes the token at `token_url` when it's close to expiring, and `drop` removes the grant.

<details>
<summary>Modes, flows and optional fields</summary>

| `mode` | how the sign-in comes back |
| --- | --- |
| `loopback` | jerk listens on the `redirect_uri` port and opens your browser |
| `device` | RFC 8628: jerk prints a URL and a code on stderr and polls `token_url` |
| `intercept` | jerk drives a browser over CDP and catches the redirect, for clients whose loopback port is taken or that only redirect somewhere jerk can't listen |
| `auto` | `loopback` when the port is free, otherwise `intercept` |
| `client_credentials` | machine grant: POST `token_url` with `client_id` / `client_secret` / `scope` (no browser). `get` re-mints when the cached access token is near expiry |

| `flow` | token grant shape |
| --- | --- |
| `pkce` | authorization code + PKCE (`code_verifier` on the token request) |
| `code` | authorization code without PKCE (optional `client_secret` for public desktop clients) |
| `implicit` | the capture value is the access token (no token endpoint) |
| `exchange` | POST `token_url` with `[oauth.exchange]` (`grant_type` plus a `body` map) |
| `client_credentials` | same machine grant as `mode = "client_credentials"` (no browser / capture) |

`[oauth.exchange]` shapes the token request. With `flow = "exchange"` it needs `grant_type`, and jerk sends `grant_type` and `client_id` ahead of `body`. With `pkce` or `code` it replaces the standard code exchange: `grant_type` is optional, and without it jerk sends exactly `body`. In `body`, `{value}` is the captured param, `{code_verifier}` the PKCE verifier, and `{client_id}`, `{redirect_uri}` and `{scope}` work too. `format = "json"` posts JSON instead of the default `"form"`. `token_field` names the response field holding the token (default `access_token`); with it set, `token_type` may be missing. `config check` rejects `[oauth.exchange]` on `implicit`, `client_credentials` and `mode = "device"`.

Optional fields: `client_secret` (sent on code exchange and refresh), `revoke_url` (best-effort revoke on `drop`), and `refresh_env` (a variable holding a refresh token that `get` mints from before it looks at the stored grant). `client_id` and `client_secret` may use `${NAME:-default}` expansion.

For `intercept`, the browser is found as in [Finding a browser](#finding-a-browser); with none, jerk exits 4. State is checked only when `authorize_url` contains `{state}`.

- **Error pages on the callback.** For a state-bearing loopback GET, if Chrome commits an error page before jerk sees the callback pause, jerk can recover the `unreachableUrl` of its own sign-in tab: it needs a matching main-frame document GET, a connection or name-resolution failure, the registered callback and the expected state. POST bodies and browser policy refusals can't be recovered this way. Keep the registered URI; don't substitute `<port>.kernel.localhost`.
- **HTTP errors on the sign-in page.** When the tab's main document ends on an HTTP 4xx or 5xx from the `authorize_url` host, once the page has loaded and nothing has navigated it on for 2 seconds, jerk closes the tab and stops with `the sign-in page on <host> answered HTTP <status>` instead of waiting out `timeout`. Redirects, subresources, other hosts (such as the identity provider) and Cloudflare challenges (`cf-mitigated: challenge`) don't count. This applies to every sign-in captured over CDP (intercept, the kernel, a relayed or remote browser); a loopback sign-in that jerk only opens while it listens itself isn't observed and still waits out `timeout`.

</details>

<details>
<summary>Capturing from a request or response body</summary>

`rescuetime` uses `capture = { at = "network", from = "body", url = "https://www.rescuetime.com/anapi/setup_submit", param = "candidate" }`.

- With `from = "body"`, jerk waits for the response to a request matching `url`, and only when the status is below 400 takes `param` from its form or JSON body as the token. `capture.stage = "request"` reads the request body on the way out instead.
- `capture.fields` takes more values from the same paused request: `cookie:<name>`, `header:<name>`, `body:<name>` or `query:<name>`. A cookie comes from the `Cookie` header, or from the browser cookie jar when that header is missing. Each field name must be in `env`, but not first.
- A provider with `capture.fields` stays multi-value when a secondary variable is unset, so `lease` and `sync` don't copy the token into that name. `get --json` masks `credentials` unless `--reveal`.
- The provider's `cors_origins` is the CORS allow-list for a body capture.
- The stored grant is keyed by `user` when set, otherwise by `workspace`, otherwise `default`.
- `{placeholders}` in an intercept `authorize_url` or `capture.url`, other than the built-in OAuth ones, must be declared in `params` and come from `-p`. Built-in names in `capture.url`, such as `{client_id}`, get the same values as in the login URL. `config check` rejects a name that isn't a param, `{code_challenge}` unless the flow is `pkce`, and `{client_secret}` unless `client_secret` is set.

</details>

#### Fallback chains

Each command can be an array of steps, tried in order. The built-in `cloudflare` provider prefers `cf`, then `wrangler`, then jerk's own OAuth sign-in:

```toml
[[providers.flare.get]]
requires = "cf"
run = ["cf", "accounts", "tokens", "create", "--quiet", "--name", "{name}", "--policies", "{policies}"]
parse = "json:/value"
at_file = ["policies"]

[[providers.flare.get]]
requires = "wrangler"
run = ["wrangler", "auth", "token", "--json"]
parse = "json:/token"
min_version = "4.57.0"

[[providers.flare.get]]
oauth = true
```

- A step is **unavailable**, and always skipped, when its CLI isn't on `PATH` or its `min_version` probe fails or reports an older version.
- `get`, `list`, `scopes` and `user` also move on when a step fails: a non-zero exit, an empty or unparseable token, or a timeout. When every `get` step fails, it exits 3 if some step ran, or 4 if none was available; the message lists each step and why it failed, but never a token or the CLI's output.
- `create` and `drop` run the first available step, and its result is final. jerk never starts a second sign-in.
- On Windows, jerk refuses unsafe characters in the path of, or an argument to, a `.cmd` or `.bat` launcher: it exits 1 without repeating the value, and no later step runs.
- A token in any of the provider's `env` variables still wins over every step. `get --login`, `lease`, `sync`, `--via-link` and the "already signed in" check in `create` use the same chains.
- An `[oauth]` block that no step names is used by `get` in place of any CLI steps, and by `create` and `drop` only when they have no command. Add `{ oauth = true }` to put it in a chain.
- jerk's own OAuth grant is separate from the CLIs' sign-ins, so a chain can hold two different accounts. `jerk list` shows each step's CLI, such as `cf (missing), wrangler, oauth`, and `jerk config show cloudflare` the full chain.

### MCP servers

Every server with a `url` in [pi](https://github.com/earendil-works/pi)'s `~/.pi/agent/mcp.json` (or `PI_MCP_CONFIG`) is a provider named `mcp:<server>`, with its token in `MCP_<SERVER>_TOKEN`. Any other server can be named by its URL, `mcp:url:<url>`. [mcpcat](https://github.com/ai-ecoverse/mcpcat#sign-in) uses these providers whenever jerk is installed.

```sh
jerk mcp:linear create            # discovers the authorization server, registers a client, signs in
jerk mcp:linear get --reveal --json
jerk mcp:linear import-pi         # copy an existing sign-in from pi's mcp-auth.json
jerk mcp:url:https://mcp.example.com/mcp create
```

`create` follows the MCP authorization spec: it finds the authorization server through RFC 9728 and RFC 8414 metadata, registers through mcpcat's client metadata document or dynamic registration (or uses the `clientId` from `mcp.json`), and signs in with PKCE, sending the server as `resource` (RFC 8707). `--no-browser` prints the URL and reads the redirected URL from stdin. pi's `oauth` fields in `mcp.json` are honoured. In seven, sign-in happens in Settings › MCP servers instead; see [In SLICC](#in-slicc).

<details>
<summary>How <code>mcp:url:</code> ids work</summary>

- **Canonical form.** The URL must be `https`, or `http` on loopback (`localhost`, `127.0.0.1`, `::1`). Userinfo, a query or a fragment exit 2, and the error never repeats the URL. The scheme and host are lower-cased, the default port is dropped and an empty path becomes `/`; the rest of the path is kept, including a trailing slash. So `mcp:url:HTTPS://MCP.Example.com:443/mcp` is `mcp:url:https://mcp.example.com/mcp`.
- **Same URL as an `mcp.json` entry.** `mcp:url:` is that entry: its `oauth` fields, its variable and its grant. If several entries share the URL, the first by name wins, and `config show` lists the others.
- **URL only.** There are no `oauth` fields: the client is mcpcat's metadata document, else dynamic registration, with the default callback. There is no variable, so `get` never reads the environment and `get --json` reports `"env": []`. The grant goes in the OS keyring under `slicc-jerk` / `mcp:url:<canonical url>/url`. `import-pi` looks the URL up in `mcp-auth.json` and exits 5 when several pi servers use it. `jerk list` doesn't show URL-only ids.
- Server names in `mcp.json` that start with `url:` are skipped.

</details>

### Moving a tab's session

`jerk tab` copies one tab's signed-in state (its cookies, `localStorage` and `sessionStorage`) into another tab, in the same Chromium browser or a different one. It's like `playwright teleport` from [slicc-cdp](https://github.com/ai-ecoverse/slicc-cdp), but you pick the tab and the state goes through a file or a pipe.

```sh
jerk tab list --cdp 9222                                        # tab ids, URLs and titles
jerk tab export --url mail.example.com --cdp 9222 > tab.bundle
jerk tab import --cdp 9333 < tab.bundle                         # a new tab in another browser
jerk tab export --tab 3F2A --cdp 9222 | jerk tab import --tab 9C1B --cdp 9222
```

- **Picking the tab:** `--tab` takes a target id or a unique prefix of one. `--url` matches part of the URL, or the whole URL when the pattern contains `*`. If more than one tab matches, jerk lists them and exits 2. The browser is found as in [Finding a browser](#finding-a-browser).
- **`export`** writes one base64 line: the cookies Chrome sends to the page and its frames (HttpOnly included), plus the top frame's storage. Base64 isn't encryption, so treat the bundle like a password. jerk won't print it to a terminal.
- **`import`** opens a new tab, or uses the one `--tab` or `--url` picks, and sets the cookies (host-only and `__Host-` cookies stay host-only). It then opens `/robots.txt` on the exported origin, so the app's scripts can't redirect the tab first, or the origin's root if `/robots.txt` doesn't stay on the origin (such as Chrome's error page for an empty 404), checks the page really is on that origin, and writes the storage there. Finally it opens the exported URL and prints the tab id. No script stays registered in the tab. If both pages redirect to another origin, such as a sign-in page, jerk exits 1 without writing storage; if only the exported URL redirects away, jerk says where the tab ended up.
- **Not carried:** IndexedDB, Cache Storage, service workers, other sites' cookies (an identity provider's, say), and anything tied to the device, such as client certificates or device-bound session credentials. Some sites also tie a session to its IP address or user agent.
- jerk never opens, exports or reads cookies of a seven tab, and on import it leaves seven's cookies out of a bundle that has any.

### fnox

jerk is a `command` lease backend for [fnox](https://fnox.jdx.dev). `jerk config fnox` prints the stanzas for `~/.config/fnox/config.toml`, and `--proxy` adds `[[proxy.rules]]` for the provider's domains:

```toml
[leases.github]
type = "command"
create_command = "jerk github lease"
revoke_command = "jerk github drop --lease"
duration = "1h"
```

- **`lease`** prints fnox's lease JSON: every `env` name mapped to the token, an `expires_at` that is the earlier of the token's own expiry and now + `FNOX_LEASE_DURATION`, and a `lease_id`. It refuses a terminal.
- **`drop --lease`** reads `FNOX_LEASE_ID` and revokes upstream only a token jerk minted for that lease. A token jerk only read is left to expire.
- **`sync --fnox <SECRET> --provider <p>`** pipes the token into `fnox set` on stdin, which is how jerk tokens reach `fnox proxy`. It only writes to fnox providers that encrypt or use an OS store (age, keychain, 1password, bitwarden, fido2, yubikey and the cloud KMSes), never `plain`. Run it again when the token is refreshed.
- **On Windows,** fnox runs lease commands with `sh -c`, so it needs an `sh` on `PATH` (Git for Windows, MSYS2 or similar).

### In SLICC

The npm package also carries `bin/jerk.wasm`, a `wasm32-wasip1` build that seven runs as a [slicc-kernel](https://github.com/ai-ecoverse/slicc-kernel#wasi-programs) command (`slicc.abi` `wasi`). Tokens live in the [vault](https://github.com/ai-ecoverse/slicc-vault#devsealed-the-vault-side)'s sealed store behind `/dev/sealed`. jerk may briefly hold a CLI or OAuth token to seal it, but never prints it, even with `--reveal`. Sealing failures fail closed, including `EEXIST` for a record only root can replace.

- **`jerk list`** shows the built-in catalog, which provider CLIs are on the kernel's `PATH`, and configured OAuth providers. A linked machine's providers stay separate `host:<device>` rows, even when a kernel provider has the same name.
- **`get`** prints only a placeholder, even with `--reveal`. CLI providers take the first non-empty environment value, then a live vault record, then an available kernel CLI, sealing raw values before output.
  - Environment placeholders win. Unconfirmed legacy placeholders work without a vault; known managed references need authoritative status, and non-standard placeholder formats count only when the vault confirms the value for that name.
  - Managed OAuth records are checked against the vault on every `get`. Tokens within five minutes of expiry refresh, and `--refresh` forces a vault refresh without revealing either token. A selected unmanaged environment value can't refresh a different record. Managed `--json` adds authoritative `expires_at` (Unix seconds or `null`), `state: "ready"` and `refreshable`.
  - Lock, removal, invalid grant, transport failure and malformed managed replies never fall back to a cached token or the provider CLI. Existing vault-backed sign-ins work without a local grant file. Client-credentials `get` seals before caching or re-minting.
- **`drop`** removes the managed access record and its private linked grant; legacy drops unseal. Local references go only after confirmed success.
- **OAuth `create`** runs configured loopback, auto, device and intercept flows in the kernel, even when a CLI minting step is configured, so CLI output can't bypass sealing.
  - Loopback and auto capture the redirect over CDP rather than listening on sandbox loopback, since the browser's `127.0.0.1` is the user's machine. The registered redirect URI is unchanged, PKCE and state are checked, and only the new sign-in tab is closed.
  - JSON callback POSTs (such as AEM's `authToken`) and their CORS preflights are intercepted for the configured callback path and allowed origins only; invalid or oversized callbacks are blocked.
  - Device flow prints its verification URL and code and needs no browser.
  - HTTP(S) goes through the kernel's outbound fetch proxy (`https_proxy`), refusing credential redirects.
  - CLI providers with `kernel_login` run their own CLI locally; other non-OAuth and MCP `create`s use the linked machine or bios.
- **`fastly create [--name N] [--cdp URL]`** needs `@ai-ecoverse/wasi-fastly` 17.2.0-2 or later and runs `fastly auth login --sso --token N` locally (`N` defaults to `sso`). You sign in in the tab jerk opens; jerk answers `http://localhost:8080/callback` with a signed-in page, closes the tab and writes the full redirect only to the CLI's stdin. Fastly exchanges the code with its own PKCE verifier and stores and renews the token itself; jerk seals nothing and registers no vault grant. `get` keeps the usual env, vault, CLI order, and an existing vault placeholder isn't rotated. `drop --yes` removes the vault record; `fastly profile delete N` forgets the CLI profile.
- **OAuth storage.** Public-client code, PKCE and device sign-ins hand access and refresh tokens, expiry and resolved OAuth metadata to the vault atomically, and the vault owns refresh, rotation and provider egress ([Kernel OAuth refresh](https://github.com/ai-ecoverse/slicc-vault#kernel-oauth-refresh)). The kernel keeps only a provider, account, name and placeholder reference, never a refresh token, client secret or OAuth configuration.
  - Without a refresh token the record is managed and access-only, and `get --refresh` fails. An unknown expiry is `null`, not a promise of perpetual validity.
  - The vault keeps placeholders across rotation and same-identity reauthentication, and enforces ownership and immutable endpoint and client binding. Older kernel sign-ins discarded their refresh tokens and need one reauthentication.
  - Access-only: implicit and captured-field sign-ins (captured fields can't accompany managed refresh), and confidential interactive sign-ins, which warn first. v1 supports public `authMethod = "none"` only: no confidential refresh, Basic authentication, private-key JWT or custom refresh templates. Client-credentials re-minting is unchanged. Kernel `refresh_env` can't mint outside the vault; use `create`. `store = "file"` never enables plaintext kernel grants.
- **`mcp:<server>` and `mcp:url:<url>`** sign in from Settings › MCP servers, where the token is sealed, and every hint in seven says so. `create` asks the linked machine's jerk, and without a linked slicc CLI exits 4 naming Settings. `get` prints the sealed record's placeholder, or exits 3 without one. Like mcpcat, jerk finds `mcp.json` through `PI_MCP_CONFIG`, then `PI_CODING_AGENT_DIR` or `PI_AGENT_DIR`; otherwise root reads `/etc/slicc/agent/mcp.json`, which Settings writes, and other users `~/.pi/agent/mcp.json`.
- **`tab`** drives seven's browser through the kernel's CDP endpoint in `SLICC_CDP_URL` (from the slicc extension or slicc CLI), a plain `ws://127.0.0.1:9222/devtools/browser/...` inside the sandbox that `--cdp 9222` also names; it isn't the host's port 9222. With no CDP TLS in the kernel build, `wss://` and `https://` endpoints don't work ([Browser automation](https://github.com/ai-ecoverse/slicc-kernel#browser-automation-cdp)). A bundle exported in seven is plain text: keep it out of shared folders.
- **`<provider> list`** merges the CLI's redacted listing with `/dev/sealed list` records named like the provider's `env` variables, without removed or unrelated records and without materializing a token. CLI-only output matches native; otherwise it's a pretty JSON array, or `{ "items": [...] }` with `--json`, with `source: "sealed"` on vault rows. Either source works when the other is unavailable.
- **`intercept`** captures in a new tab over `SLICC_CDP_URL`, exchanging codes through the kernel's HTTPS fetch proxy, and seals the code or token as `JERK_INTERCEPT_TOKEN`, printing only its placeholder, in a pipe too. A sealing refusal is an error with no credential output. Since it never reveals a token, it needs no terminal.
- **`lease`, `sync` and popup OAuth** exit 5 until there's a vault-aware lifecycle and injection policy. Missing or unsupported CDP transport exits 4; bad intercept arguments exit 2.

**Over the link.** On the machine side, the [slicc CLI](https://github.com/ai-ecoverse/slicc-cli#jerk-slicc-jerk-over-the-link) runs jerk with `--via-link`. `create --via-link` prints progress and a final status as newline-delimited JSON and never prompts; it refuses `--force`, minted tokens and sign-ins that need a terminal. `lease --via-link` prints the lease, then a status. `drop --lease --via-link` prints a status whose `revoked` is `true` when jerk revoked upstream, `false` when there was nothing to revoke, and absent on failure; a CLI sign-out never runs over the link.

An `mcp:` lease over the link that has to refresh a token is confined by address: every hop must be loopback if the server's URL is, and public otherwise. Public excludes the ranges slicc always refuses (loopback, private, link-local, unique-local, unspecified, multicast, CGNAT, documentation, Teredo and other special-use space), and NAT64 and 6to4 addresses count as their embedded IPv4 address. jerk checks the address each connection really uses, redirects included, ignores proxy settings, and refuses with exit 2. A URL-only lease names its token `MCP_TOKEN`.

#### Kernel OAuth protocol v1

Managed sign-in needs end-to-end support for `{"v":1,"op":"capabilities"}`, answered with `{"v":1,"capabilities":{"kernelOAuth":1}}`: deploy supporting vault and bios versions and kernel 1.178.0 or newer first. An old kernel, bios or vault never silently downgrades public sign-in to access-only sealing. Legacy named records and status lookups stay compatible; `oauthManaged: true` in a legacy placeholder or list reply needs authoritative managed support even without local reference files. The vault side is [slicc-vault's Kernel OAuth refresh](https://github.com/ai-ecoverse/slicc-vault#kernel-oauth-refresh).

| Device operation | Request fields after `v: 1` and `op` | Success |
| --- | --- | --- |
| `oauthGrant` | `name`, `provider`, `account`, `accessToken`, `oauth: {tokenUrl, clientId, authMethod: "none", scope?}`, optional `refreshToken`, `tokenType`, `expiresAt` | Metadata-only status |
| `oauthStatus` | `name`, `provider`, `account` | Metadata-only status, no provider I/O |
| `oauthRefresh` | Same identity only, no replacement URLs/configuration | Metadata-only status after one bounded refresh |
| `oauthRemove` | Same identity only | `{"v":1,"removed":true}` |

- Status is exactly `v`, `placeholder`, `state`, `expiresAt` (safe-integer epoch milliseconds or `null`; CLI JSON shows seconds) and `refreshable`.
- States: `ready`, `refreshing` (an expired refreshable record, not proof a request is running), `expired`, `reauth-required`, `removed` and `locked`. Only checked `ready` records give successful `get` output.
- Errors are validated fixed codes and causes; provider bodies and arbitrary error text are never printed.
- The kernel stamps the writer and bios supplies the trusted outer `kernelOAuth: 1` assertion; jerk supplies no ownership or source claims and no private grant references.
- Registration and refresh aren't replayed after an interruption. A timeout can follow a committed vault mutation, so jerk keeps an identity-only local reference and the next command reconciles through exact-identity status.
- Kernel OAuth calls have a 45-second transport deadline; the vault has its own 40-second budget.
- Drop is local vault removal, not upstream revocation. Confidential, implicit and client-credentials paths gain no managed refresh. A managed `create --scope` signs in again, since status doesn't export grant scopes.

### Security

- **Printing tokens:** jerk prints a token only to a terminal or with `--reveal`, and never logs one. Errors never repeat tokens, codes, verifiers, `state`, config values or response bodies.
- **Tokens at rest:** CLI providers' tokens stay in the CLI's own store, except a token a `create` with `keep = true` prints once or a key pasted into an `ask` create. jerk's own OAuth grants live in the OS keyring, or a 0600 file only when the config says so. In seven, tokens are sealed in the vault.
- **URLs:** OAuth and discovery URLs must be https, except http on loopback, with no userinfo. A captured redirect must match `redirect_uri` exactly.
- **The link:** a lease seven asks for over the link can't be pointed at the machine's own network; see [In SLICC](#in-slicc).
- **Child processes:** provider CLIs run from argument lists, never a shell, and without the provider's token variables, except that on Windows a `.cmd` or `.bat` launcher runs through cmd.exe.
- **Windows launchers:** before spawning a `.cmd` or `.bat`, jerk refuses `% & | ^ < > ! " ( )` and control characters in arguments, and `% " ! ^`, control characters and `::` in the launcher path, so values sent over the link can't be expanded or run by cmd.exe. Not covered: a launcher that re-parses its own arguments, a native program that starts cmd.exe itself, and inherited environment values. Versions before 1.3.5 lack this check; upgrade.

### `@ai-ecoverse/jerk-oauth`

jerk's OAuth core, compiled to WebAssembly for the browser (ESM, wasm-bindgen `web` target). [bios](https://github.com/ai-ecoverse/slicc-bios#vault) uses it for sign-ins in seven, and the [vault](https://github.com/ai-ecoverse/slicc-vault#tokens-and-refresh) for refreshes. It does no I/O: the caller does every fetch, opens every popup, and supplies the clock and the random bytes.

<details>
<summary>API</summary>

```js
import init, { parseConfig, beginSignIn, completeSignIn, parseTokenResponse, parseRefreshResponse,
  refreshRequest, refreshTokenRequest, refreshTokenRequestBytes, scopesSatisfied, shouldBackoff } from '@ai-ecoverse/jerk-oauth';
```

| function | returns |
| --- | --- |
| `parseConfig(tomlOrJson)` | `{ ok, config?, errors? }` for an `[oauth]` block |
| `beginSignIn(config, scope, nowSecs, random32, random16)` | `{ authorizeUrl, state, expectedNonce?, pending }`; keep `pending` in memory |
| `completeSignIn(config, pending, capturedUrl)` | `{ kind: "exchange", url, body, contentType }` to POST, or `{ kind: "token", … }` for implicit flows |
| `parseTokenResponse(config, body, nowSecs)` | `{ accessToken, refreshToken?, expiresAt?, scope? }`, with the token read from `exchange.token_field` when set |
| `refreshTokenRequest(paramsJson)` | `{ url, body }` from `{ token_url, client_id, refresh_token, scope?, resource?, client_secret? }`, no sign-in config needed |
| `refreshTokenRequestBytes(bytes)` | the same, and it zeroes the caller's buffer |
| `parseRefreshResponse(body, nowSecs)` | like `parseTokenResponse`, no config needed |
| `refreshRequest(config, refreshToken)` | `{ url, body }` from a full config |
| `scopesSatisfied(granted, requested)` | boolean |
| `shouldBackoff(lastFailureSecs, nowSecs)` | boolean, a 5-minute window after a failed refresh |

Errors are thrown as `{ kind: "error", code, message }`. Provider errors (`code: "idp_error"`) also carry `error` and `description`, cut to 128 printable ASCII characters; show `code` and `error` rather than the provider's free text. `nowSecs` must be whole, non-negative seconds (`invalid_clock` otherwise). The random bytes must come from `crypto.getRandomValues`; jerk only checks they aren't constant.

</details>

---

## Development

- `npm run lint`: slicc lint, shellcheck, rustfmt and clippy.
- `npm test`: builds jerk and runs `test/integration/`.
- `npm run test:unit`: the gitignored unit tests in `test/unit/`, with coverage through `cargo-llvm-cov`.
- `npm run build:wasm`: the kernel build, `bin/jerk.wasm`.
- `npm run build:oauth-wasm`: `@ai-ecoverse/jerk-oauth`, into `dist/jerk-oauth/`, with the prebuilt `wasm-bindgen` of the version in `Cargo.lock`.
- `npm run lint:wasm`: two `jerk-oauth` builds that must be byte-identical.

CI runs [slicc-shared-web's pipeline](https://github.com/ai-ecoverse/slicc-shared-web#pipeline) on Linux: lint, the integration tests and AI reviews on pull requests. semantic-release releases every merge to `main`: signed, notarized and attested binaries, `jerk.wasm`, `SHA256SUMS` and `install.sh` on the GitHub release, and the npm packages with provenance.

## License

Apache-2.0
