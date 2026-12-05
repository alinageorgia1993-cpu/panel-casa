#!/usr/bin/env python3
"""Generate small scheduled-departure files for Panel Casa from the Dutch GTFS feed.

Usage:
  python3 scripts/generate_hermes_schedules.py GTFS_ZIP [--days 3] [--date YYYY-MM-DD] [--out data/hermes]
  python3 scripts/generate_hermes_schedules.py --validate data/hermes

Design rules:
  * stop_times.txt (over 1 GB) is streamed; it is never loaded into memory.
  * Times use Europe/Amsterdam, including daylight-saving changes and GTFS times above 24:00:00.
  * Output is written only when every stop has valid departures; otherwise the existing files are kept.
  * Standard library only.
"""
import argparse
import csv
import io
import json
import os
import sys
import tempfile
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Europe/Amsterdam")

# GTFS stop ids confirmed from the national feed (stops.txt).
STOPS = {
    "churchilllaan": {
        "stop_ids": {"3898298", "3898299"},
        "lines": {"323", "404"},
        "destinations": ["eindhoven station", "centraal station", "station eindhoven"],
    },
    "woensxl": {  # WoensXL/ZH Catharina, platform C, line 400 towards the airport
        "stop_ids": {"3898311"},
        "lines": {"400"},
        "destinations": ["airport"],
    },
    "bic": {  # BIC, line 400 towards Eindhoven Station
        "stop_ids": {"3898328"},
        "lines": {"400"},
        "destinations": ["eindhoven station"],
    },
}


def open_table(z, name):
    """Return (header_index, row_iterator) for a GTFS table, or (None, empty) if missing."""
    if name not in z.namelist():
        return None, iter(())
    reader = csv.reader(io.TextIOWrapper(z.open(name), encoding="utf-8-sig", newline=""))
    header = next(reader, None)
    if not header:
        return None, iter(())
    return {col.strip(): idx for idx, col in enumerate(header)}, reader


def active_services(z, day):
    ymd = day.strftime("%Y%m%d")
    weekday = day.strftime("%A").lower()
    active = set()
    idx, rows = open_table(z, "calendar.txt")
    if idx:
        for r in rows:
            if r[idx["start_date"]] <= ymd <= r[idx["end_date"]] and r[idx[weekday]] == "1":
                active.add(r[idx["service_id"]])
    idx, rows = open_table(z, "calendar_dates.txt")
    if idx:
        for r in rows:
            if r[idx["date"]] == ymd:
                if r[idx["exception_type"]] == "1":
                    active.add(r[idx["service_id"]])
                elif r[idx["exception_type"]] == "2":
                    active.discard(r[idx["service_id"]])
    return active


def day_reference_epoch(day):
    """GTFS reference instant: noon local time minus 12 hours (correct on DST days)."""
    noon = datetime(day.year, day.month, day.day, 12, 0, 0, tzinfo=TZ)
    return int(noon.astimezone(timezone.utc).timestamp()) - 12 * 3600


def parse_gtfs_seconds(text):
    h, m, s = text.split(":")
    return int(h) * 3600 + int(m) * 60 + int(s)


def build(archive, first_day, days):
    """Return {stop_key: [departure dicts]} and diagnostics for the requested window."""
    window_start = day_reference_epoch(first_day)
    window_end = day_reference_epoch(first_day + timedelta(days=days))
    service_days = [first_day + timedelta(days=n) for n in range(-1, days)]  # -1: after-midnight trips
    wanted_lines = set().union(*(s["lines"] for s in STOPS.values()))
    wanted_stops = set().union(*(s["stop_ids"] for s in STOPS.values()))

    with zipfile.ZipFile(archive) as z:
        missing = [t for t in ("routes.txt", "trips.txt", "stop_times.txt") if t not in z.namelist()]
        if missing or not ({"calendar.txt", "calendar_dates.txt"} & set(z.namelist())):
            raise RuntimeError("GTFS archive is missing required tables: " + ", ".join(missing or ["calendar"]))

        idx, rows = open_table(z, "routes.txt")
        route_line = {r[idx["route_id"]]: r[idx["route_short_name"]].strip()
                      for r in rows if r[idx["route_short_name"]].strip() in wanted_lines}

        active = {d: active_services(z, d) for d in service_days}
        any_active = set().union(*active.values())

        idx, rows = open_table(z, "trips.txt")
        trips = {}
        for r in rows:
            rid = r[idx["route_id"]]
            if rid in route_line and r[idx["service_id"]] in any_active:
                trips[r[idx["trip_id"]]] = (route_line[rid], r[idx["trip_headsign"]] if "trip_headsign" in idx else "",
                                            r[idx["service_id"]])

        idx, rows = open_table(z, "stop_times.txt")
        i_trip, i_stop, i_dep = idx["trip_id"], idx["stop_id"], idx["departure_time"]
        seen_headsigns = defaultdict(Counter)
        out = defaultdict(list)
        for r in rows:
            stop_id = r[i_stop]
            if stop_id not in wanted_stops:
                continue
            trip = trips.get(r[i_trip])
            if not trip or not r[i_dep]:
                continue
            line, headsign, service = trip
            try:
                seconds = parse_gtfs_seconds(r[i_dep])
            except ValueError:
                continue
            for key, spec in STOPS.items():
                if stop_id not in spec["stop_ids"] or line not in spec["lines"]:
                    continue
                seen_headsigns[key][(line, headsign)] += 1
                if not any(token in headsign.casefold() for token in spec["destinations"]):
                    continue
                for d in service_days:
                    if service in active[d]:
                        epoch = day_reference_epoch(d) + seconds
                        if window_start <= epoch < window_end:
                            out[key].append({"epoch": epoch, "line": line, "destination": headsign, "stop_id": stop_id})
    return out, seen_headsigns, window_start, window_end


def validate_payload(key, payload, now=None):
    problems = []
    if payload.get("stop") != key:
        problems.append("stop mismatch")
    for field in ("generated_at", "valid_from", "valid_until"):
        if not isinstance(payload.get(field), int):
            problems.append("missing integer " + field)
    rows = payload.get("departures")
    if not isinstance(rows, list) or not rows:
        problems.append("no departures")
        return problems
    last = 0
    for row in rows:
        epoch = row.get("epoch")
        if not isinstance(epoch, int) or not row.get("line") or not row.get("destination"):
            problems.append("invalid departure row")
            break
        if epoch < last:
            problems.append("departures are not sorted")
            break
        last = epoch
    if isinstance(payload.get("valid_until"), int):
        if rows[-1]["epoch"] >= payload["valid_until"] or rows[0]["epoch"] < payload.get("valid_from", 0):
            problems.append("departures outside validity window")
        if now is not None and payload["valid_until"] <= now:
            problems.append("schedule already expired")
    return problems


def write_outputs(directory, payloads):
    directory.mkdir(parents=True, exist_ok=True)
    staged = []
    try:
        for key, payload in payloads.items():
            fd, tmp = tempfile.mkstemp(dir=str(directory), prefix="." + key + ".", suffix=".tmp")
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
                fh.write("\n")
            os.chmod(tmp, 0o644)
            staged.append((tmp, directory / (key + ".json")))
        for tmp, final in staged:
            os.replace(tmp, final)
    finally:
        for tmp, _ in staged:
            if os.path.exists(tmp):
                os.remove(tmp)


def cmd_generate(args):
    archive = Path(args.gtfs)
    if not archive.is_file():
        print("GTFS archive not found: " + str(archive), file=sys.stderr)
        return 2
    first_day = date.fromisoformat(args.date) if args.date else datetime.now(TZ).date()
    departures, headsigns, start, end = build(archive, first_day, args.days)
    now = int(datetime.now(timezone.utc).timestamp())
    payloads, failed = {}, False
    for key in STOPS:
        rows = sorted(departures.get(key, []), key=lambda r: (r["epoch"], r["line"]))
        unique, seen = [], set()
        for row in rows:
            ident = (row["epoch"], row["line"], row["destination"])
            if ident not in seen:
                seen.add(ident)
                unique.append(row)
        payload = {"stop": key, "source": "GTFS gtfs.ovapi.nl (scheduled)", "timezone": "Europe/Amsterdam",
                   "generated_at": now, "valid_from": start, "valid_until": end, "departures": unique}
        problems = validate_payload(key, payload)
        print("{:<14} {:>4} departures  {}".format(key, len(unique), "OK" if not problems else "PROBLEM: " + "; ".join(problems)))
        if problems:
            failed = True
            print("   headsigns seen at this stop (line, destination -> trips):", file=sys.stderr)
            for (line, headsign), n in sorted(headsigns.get(key, {}).items()):
                print("     {} -> {!r}: {}".format(line, headsign, n), file=sys.stderr)
        payloads[key] = payload
    if failed:
        print("No files were written; previous schedules are untouched.", file=sys.stderr)
        return 1
    write_outputs(Path(args.out), payloads)
    print("Written to " + args.out + " (window {} days from {}).".format(args.days, first_day.isoformat()))
    return 0


def cmd_validate(args):
    now = int(datetime.now(timezone.utc).timestamp())
    ok = True
    for key in STOPS:
        path = Path(args.validate) / (key + ".json")
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            print("{}: cannot read ({})".format(path, exc), file=sys.stderr)
            ok = False
            continue
        problems = validate_payload(key, payload, now)
        print("{:<14} {:>4} departures  {}".format(key, len(payload.get("departures", [])), "OK" if not problems else "; ".join(problems)))
        ok = ok and not problems
    return 0 if ok else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("gtfs", nargs="?", help="Path to gtfs-nl.zip")
    parser.add_argument("--days", type=int, default=3, help="Number of local days to generate (default 3)")
    parser.add_argument("--date", help="First local day, YYYY-MM-DD (default: today in Europe/Amsterdam)")
    parser.add_argument("--out", default="data/hermes", help="Output directory")
    parser.add_argument("--validate", metavar="DIR", help="Validate existing JSON files and exit")
    args = parser.parse_args()
    if args.validate:
        return cmd_validate(args)
    if not args.gtfs:
        parser.error("GTFS zip path is required")
    if not 1 <= args.days <= 7:
        parser.error("--days must be between 1 and 7")
    return cmd_generate(args)


if __name__ == "__main__":
    sys.exit(main())
