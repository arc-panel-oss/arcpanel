# Dev container of the panel's front end and the shell code: Node.js LTS and shellcheck
# (docs/features/specs/2026-11-01-002-dev-container-design.md §4). The panel itself is
# Rust, in the arcpanel-rust repository.
FROM node:lts-slim

RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates git shellcheck \
	&& rm -rf /var/lib/apt/lists/*

# The user with id 1000 of the base image
USER node
