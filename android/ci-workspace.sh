#!/usr/bin/env bash
# Only run on a fresh GitHub Actions emulator. Never alter a developer's device.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" == 1 ]]
cd "$(dirname "$0")"
mkdir -p app/build/reports/welcome
pkg=com.desigrit.zebby.debug
adb install -t app/build/outputs/apk/debug/app-debug.apk
adb install -t app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
trap 'adb shell wm size reset; adb shell wm density reset; adb shell settings put system font_scale 1.0; adb shell cmd uimode night no' EXIT
run_device() {
    local name="$1" tests="$2"
    adb shell pm clear "$pkg"
    adb shell am instrument -w -r -e class "$tests" "$pkg.test/androidx.test.runner.AndroidJUnitRunner" | tee "app/build/reports/$name-test.txt"
    for frame in welcome plans plan-drawer applications application-editor board-editor record expanded activity status boards new-listings listings settings account connected updates drive failure; do
        if adb shell run-as "$pkg" test -f "files/$frame.png"; then
            adb exec-out run-as "$pkg" cat "files/$frame.png" > "app/build/reports/welcome/$name-$frame.png"
        fi
    done
    if ! grep -Eq 'OK \([1-9][0-9]* tests?\)' "app/build/reports/$name-test.txt"; then
        adb logcat -d -s 'WorkspaceTest:*' 'SQLiteLog:E' 'AndroidRuntime:E' | tail -n 150
        return 1
    fi
    for frame in welcome plans applications activity status boards new-listings listings settings account drive; do
        [[ $(wc -c < "app/build/reports/welcome/$name-$frame.png") -gt 1000 ]]
    done
}
suite=com.desigrit.zebby.MobileWorkspaceTest
adb shell wm size 1080x2424
adb shell wm density 420
# Exercise native sheet transitions on the phone and reduced motion on the other profiles.
adb shell settings put global animator_duration_scale 1.0
run_device phone "com.desigrit.zebby.UpdateRowTest,com.desigrit.zebby.TailoredResumeDeviceTest,$suite"
adb shell settings put global animator_duration_scale 0
adb shell cmd uimode night yes
adb shell settings put system font_scale 1.3
run_device dark "$suite#connectOrBrowseAWorkspace"
adb shell settings put system font_scale 1.0
adb shell cmd uimode night no
adb shell wm size 1920x1280
adb shell wm density 280
run_device tablet "$suite#connectOrBrowseAWorkspace"
