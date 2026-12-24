#!/bin/bash

# ArcPanel upgrade script for target version 4.0.0
# shellcheck disable=SC2154

# Quick Install needs no PHP libraries any more (E54); Composer installed them
# on the server, so the package does not remove them
rm -rf "$ARCPANEL/lib/quickinstall/vendor"
