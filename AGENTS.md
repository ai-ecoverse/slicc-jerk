# slicc-jerk

`jerk`: get, list, create and drop OAuth tokens via each provider's CLI. Crates: `crates/jerk` (bin), `jerk-core`, `jerk-oauth`, `jerk-oauth-wasm`. Native on macOS, Linux (musl) and Windows; `wasm32-wasip1` for seven's kernel; `wasm32-unknown-unknown` via wasm-bindgen for bios/vault. npm `@ai-ecoverse/slicc-jerk`, `…-<os>-<arch>` and `@ai-ecoverse/jerk-oauth`.

No comments in files we write. Guidance only here (≤1000 chars); no CLAUDE.md. Unit tests: gitignored `test/unit/<crate>.rs` under `cfg(all(test, jerk_unit))`, fresh per worktree, never kept, changed code only, 100% diff coverage. Spec: committed `test/integration/` (CI, Linux) via the CLI, no internal mocks; each behaviour change or fix adds one. Update README.md, for people, when what users type or see changes.

Tests never read, print or use a real token, keychain or `~/.npmrc`; use fake CLIs on `PATH`. Never touch browsers on 127.0.0.1:9222–9229; use a stub CDP server. Releases: semantic-release on `main`.
