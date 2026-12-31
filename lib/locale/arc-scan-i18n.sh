#!/bin/bash
# Writes arcpanel.pot, the messages that Crowdin translates: the strings of
# arcpanel-rust at the commit of src/rust.json (RUST_SRC_DIR, ../arcpanel-rust
# without it), of panel/ and of the list commands (scripts/scan-i18n.js, E55).

exec node "$(dirname "${BASH_SOURCE[0]}")/../../scripts/scan-i18n.js"
