"""Fetch a complete date window of published airport movements for demo ingestion."""

import argparse
import json
import re
from datetime import date, datetime, time, timedelta
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

ENDPOINT = "https://www.hongkongairport.com/flightinfo-rest/rest/flights/past"
ZONE = ZoneInfo("Asia/Hong_Kong")


def movements(day, arrival, carrier):
    url = (
        ENDPOINT
        + "?"
        + urlencode(
            {
                "date": day.isoformat(),
                "arrival": str(arrival).lower(),
                "cargo": "false",
                "lang": "en",
            }
        )
    )
    request = Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Accept": "application/json,text/plain,*/*",
        },
    )
    with urlopen(request, timeout=20) as response:
        documents = json.load(response)
    listed = next(
        (
            d
            for d in documents
            if d.get("date") == day.isoformat()
            and d.get("arrival") is arrival
            and d.get("cargo") is False
        ),
        None,
    )
    if not listed or not listed.get("list"):
        raise ValueError(
            f"The publisher has no snapshot for {day} ({'arrivals' if arrival else 'departures'})."
        )
    for i, row in enumerate(listed["list"]):
        flights = row["flight"]
        if not flights or flights[0]["airline"] != carrier:
            continue
        scheduled = datetime.combine(day, time.fromisoformat(row["time"]), ZONE)
        actual = None
        status = row["status"]
        m = re.fullmatch(
            r"(At gate|Arr|Dep)\s+(\d\d:\d\d)(?:\s+\((\d{2}/\d{2}/\d{4})\))?", status
        )
        if m and m[1] in ({"At gate", "Arr"} if arrival else {"Dep"}):
            actual_day = datetime.strptime(m[3], "%d/%m/%Y").date() if m[3] else day
            actual = datetime.combine(
                actual_day, time.fromisoformat(m[2]), ZONE
            ).isoformat()
        flight = flights[0]["no"]
        event = "Arrival" if arrival else "Departure"
        route = ", ".join(row["origin" if arrival else "destination"])
        yield {
            "operation_id": f"{flight} · {day} · {event}",
            "label": flight,
            "event": event,
            "station": "Hong Kong (HKG)",
            "destination": "HKG" if arrival else route,
            "scheduled_at": scheduled.isoformat(),
            "actual_at": actual,
            "status": status,
            "source_ref": f"{day} {event.lower()} list[{i}]",
            "source_url": url,
            "raw": row,
        }


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--start", type=date.fromisoformat, required=True)
    p.add_argument("--end", type=date.fromisoformat, required=True)
    p.add_argument("--carrier", required=True, help="Operating airline ICAO code")
    p.add_argument("--output", type=Path, required=True)
    args = p.parse_args()
    if not 0 <= (args.end - args.start).days < 366:
        p.error("Choose up to one year.")
    rows = []
    for n in range((args.end - args.start).days + 1):
        day = args.start + timedelta(days=n)
        for arrival in (False, True):
            rows.extend(movements(day, arrival, args.carrier))
    if not rows:
        raise ValueError("No operating flights matched this carrier and date window.")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temp = args.output.with_suffix(".tmp")
    temp.write_text(json.dumps(rows, indent=2, ensure_ascii=False) + "\n")
    temp.replace(args.output)
    print(f"Archived {len(rows)} published movement records.", flush=True)


if __name__ == "__main__":
    main()
