# Archived: Jupiter Perps feasibility study

This folder is the earlier Jupiter Perps research (Architecture A/B), kept for
reference only. It is **not** part of the Phoenix product and is not wired into
the workspace build.

It documents what was learned before switching venue: Jupiter's keeper
allowlist, the 45-second request window, why a PDA-owned position can create but
not fill a request, and the wallet-policy prototype. Those findings are why the
product moved to Phoenix native conditional orders.

The scripts assume the original `/workspace/project/...` layout and are not
expected to run as-is. For the current product see the top-level `README.md` and
`docs/`.

Moved here from the repository root during the Phoenix cleanup.
