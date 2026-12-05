#!/usr/bin/env python3
"""Generate small, dated scheduled-departure files for Panel Casa from Dutch GTFS.
Usage: python3 scripts/generate_hermes_schedules.py /path/to/gtfs-nl.zip [YYYY-MM-DD]
"""
import csv
import io
import json
import sys
import zipfile
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

STOPS = {
    "churchilllaan": ({"3898298", "3898299"}, {"323", "404"}, None),
    "woensxl": ({"3898311"}, {"400"}, "airport"),
    "bic": ({"3898328"}, {"400"}, "eindhoven station"),
}
TZ = ZoneInfo("Europe/Amsterdam")

def rows(z, name):
    if name not in z.namelist():
        return iter(())
    return csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8-sig", newline=""))

def valid_service_ids(z, day):
    ymd = day.strftime("%Y%m%d")
    weekday = day.strftime("%A").lower()
    active = set()
    for r in rows(z, "calendar.txt"):
        if r.get("start_date", "") <= ymd <= r.get("end_date", "") and r.get(weekday) == "1":
            active.add(r["service_id"])
    for r in rows(z, "calendar_dates.txt"):
        if r.get("date") == ymd:
            if r.get("exception_type") == "1":
                active.add(r["service_id"])
            elif r.get("exception_type") == "2":
                active.discard(r["service_id"])
    return active

def main():
    if len(sys.argv) < 2:
        raise SystemExit("Usage: python3 scripts/generate_hermes_schedules.py GTFS_ZIP [YYYY-MM-DD]")
    archive = Path(sys.argv[1])
    day = date.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else datetime.now(TZ).date()
    if not archive.is_file():
        raise SystemExit("GTFS archive not found: " + str(archive))
    target_ids = set().union(*(x[0] for x in STOPS.values()))
    allowed_lines = set().union(*(x[1] for x in STOPS.values()))
    with zipfile.ZipFile(archive) as z:
        required = {"routes.txt", "trips.txt", "stop_times.txt", "calendar_dates.txt"}
        if not required.issubset(z.namelist()) or not ({"calendar.txt", "calendar_dates.txt"} & set(z.namelist())):
            raise SystemExit("GTFS archive missing required tables")
        route_lines = {r["route_id"]: r.get("route_short_name", "").strip()
                       for r in rows(z, "routes.txt") if r.get("route_short_name", "").strip() in allowed_lines}
        active = valid_service_ids(z, day)
        trips = {}
        for r in rows(z, "trips.txt"):
            if r.get("route_id") in route_lines and r.get("service_id") in active:
                trips[r["trip_id"]] = (route_lines[r["route_id"]], r.get("trip_headsign", ""))
        departures = defaultdict(list)
        # Stream the 1.2 GB stop_times table; never load it into memory.
        for r in rows(z, "stop_times.txt"):
            sid, tid = r.get("stop_id"), r.get("trip_id")
            if sid not in target_ids or tid not in trips:
                continue
            line, headsign = trips[tid]
            try:
                hh, mm, ss = (int(x) for x in r["departure_time"].split(":"))
                departure = datetime.combine(day, datetime.min.time(), tzinfo=TZ) + timedelta(hours=hh, minutes=mm, seconds=ss)
            except (ValueError, KeyError):
                continue
            for key, (stop_ids, lines, destination) in STOPS.items():
                if sid in stop_ids and line in lines and (destination is None or destination in headsign.casefold()):
                    departures[key].append({"departure": departure.isoformat(), "line": line,
                                            "destination": headsign, "stop_id": sid, "source": "scheduled"})
    output = Path("data/hermes")
    output.mkdir(parents=True, exist_ok=True)
    for key in STOPS:
        items = sorted(departures[key], key=lambda x: x["departure"])
        payload = {"date": day.isoformat(), "timezone": "Europe/Amsterdam", "source": "GTFS scheduled",
                   "stop": key, "departures": items}
        (output / (key + ".json")).write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        print(f"{key}: {len(items)} scheduled departures -> {output / (key + '.json')}")
    if not any(departures.values()):
        raise SystemExit("No matching departures: check GTFS date, service, and stop mapping")

if __name__ == "__main__":
    main()
