# Configuration

`pullboard.json`, at the root of your repo, sets the gate and the lanes.

```json
{
  "gate": "npm test",
  "lanes": {
    "web": { "owns": ["apps/web/"], "specs": ["G"] },
    "api": { "owns": ["apps/api/"], "specs": ["A"] }
  }
}
```

The **gate** is the shell command that proves your code, like `npm test` or `pytest`. Submit queues it on a runner and returns.

Each **lane** `owns` path prefixes and `specs` spec ids. A commit outside its lane is refused.

## The gate runs on a runner

The gate runs in a clean runner checkout. An install in a builder's folder does not reach it.

- Commit lockfiles and test requirements.
- Chain every setup step with `&&`.
- Put the tools on the runner service's `PATH`; Pullboard does not install them.

`pullboard doctor` checks the runners for the toolchains your languages need.

## A gate for each language

`pullboard init` detects languages at the repo root, or one folder down when the root has none, and suggests a gate. `pullboard init --verbose` prints the setup notes for each language.

To set a gate yourself, pick your stack's line. Replace `<exact-version>` with the version the project pins. Approve dependency build scripts in committed configuration, so an install never waits on a prompt.

- **pnpm:** pin `packageManager` to `pnpm@<exact-version>`, commit `pnpm-lock.yaml`, and approve needed build scripts in `pnpm-workspace.yaml` under `allowBuilds`. Gate: `pnpm install --frozen-lockfile && pnpm test`.
- **Yarn Classic:** pin `packageManager` to `yarn@1.22.22` (or the project's exact version) and commit `yarn.lock`. Gate: `yarn install --frozen-lockfile && yarn test`.
- **Modern Yarn:** pin `packageManager` to `yarn@<exact-version>`, commit `yarn.lock` and `.yarnrc.yml`, and approve build scripts in the committed Yarn configuration (for example `dependenciesMeta`). Gate: `yarn install --immutable && yarn test`.
- **Python:** commit `requirements-test.txt` with pinned test dependencies. Gate: `python3 -m venv .venv && .venv/bin/python -m pip install -r requirements-test.txt && .venv/bin/python -m pytest`.
- **Go:** commit `go.mod` and `go.sum`. Gate: `go mod download && go test ./...`.

Other stacks:

| Stack | Gate |
| --- | --- |
| JavaScript, TypeScript | `npm test` |
| Rust | `cargo test` |
| Java | `mvn test` or `gradle test` |
| Ruby | `bundle exec rspec` |
| C#, .NET | `dotnet test` |
