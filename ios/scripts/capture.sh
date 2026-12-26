#!/bin/bash
set -euo pipefail
mkdir -p artifacts/screens
app="DerivedData/Build/Products/Debug-iphonesimulator/Zebby.app"
capture() {
  local device="$1" name="$2"
  shift 2
  xcrun simctl launch --terminate-running-process "$device" com.desigrit.zebby -UITesting "$@"
  sleep 4
  xcrun simctl io "$device" screenshot "artifacts/screens/$name.png"
}
prepare() {
  xcrun simctl bootstatus "$1" -b
  xcrun simctl install "$1" "$app"
  xcrun simctl ui "$1" appearance light
  xcrun simctl status_bar "$1" override --time "9:41" --batteryState charged --batteryLevel 100
}
prepare "$PHONE"
capture "$PHONE" welcome
for page in plans applications boards settings; do
  capture "$PHONE" "$page" -Seed -Screen "$page"
done
xcrun simctl ui "$PHONE" appearance dark
capture "$PHONE" dark -Seed -Screen applications
for page in plans boards settings; do
  capture "$PHONE" "dark-$page" -Seed -Screen "$page"
done
xcrun simctl ui "$PHONE" content_size accessibility-large
capture "$PHONE" large-type -Seed -Screen plans
capture "$PHONE" large-applications -Seed -Screen applications
xcrun simctl shutdown "$PHONE"
prepare "$TABLET"
capture "$TABLET" ipad -Seed -Screen applications
xcrun simctl shutdown "$TABLET"
