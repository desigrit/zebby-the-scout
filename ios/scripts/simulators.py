import json
import re
import sys

devices = json.load(sys.stdin)["devices"]
for runtime in sorted(devices, key=lambda r: tuple(map(int, re.findall(r"\d+", r))), reverse=True):
    if ".iOS-" not in runtime:
        continue
    def choose(family):
        matches = [device for device in devices[runtime] if family in device["name"] and device["isAvailable"]]
        return next((d for d in matches if "Pro" in d["name"] and "Max" not in d["name"]), next(iter(matches), None))
    phone, tablet = choose("iPhone"), choose("iPad")
    if phone and tablet:
        for name, device in (("PHONE", phone), ("TABLET", tablet)):
            print(runtime, device["name"], file=sys.stderr)
            print(f"{name}={device['udid']}")
        break
else:
    sys.exit("An iOS simulator runtime with both iPhone and iPad is required.")
