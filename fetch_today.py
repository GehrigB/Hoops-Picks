"""Save yesterday/today/tomorrow's college basketball games with betting lines (when ESPN has them).

Writes data/schedule.json. The website shows the games that fall on the visitor's own "today".
Run by .github/workflows/schedule.yml.
"""
import datetime
import json
import pathlib
import re
import sys
import time
import urllib.request

URL = ("https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/"
       "scoreboard?dates={d}&groups=50&limit=500")
UA = {"User-Agent": "personal-hoops-picks/1.0 (a few requests per day)"}


def get(url):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=45) as r:
                return json.load(r)
        except Exception as e:
            if attempt == 2:
                print(f"FAIL {url}: {e}")
                return None
            time.sleep(2 * (attempt + 1))


def home_spread(odds, home_abbr, away_abbr):
    """Spread from the home team's point of view (negative = home favored)."""
    det = (odds.get("details") or "").strip()
    m = re.match(r"^(.+?)\s+([+-]?\d+(?:\.\d+)?)$", det)
    if m:
        abbr, val = m.group(1).strip(), float(m.group(2))
        if abbr == home_abbr:
            return val
        if abbr == away_abbr:
            return -val
    if det.upper() in ("EVEN", "PK", "PICK"):
        return 0.0
    sp = odds.get("spread")
    return float(sp) if isinstance(sp, (int, float)) else None


today = datetime.date.today()
games, seen = [], set()
for off in (-1, 0, 1):
    day = today + datetime.timedelta(days=off)
    sb = get(URL.format(d=day.strftime("%Y%m%d")))
    time.sleep(0.5)
    if not sb:
        continue
    for ev in sb.get("events", []):
        if ev["id"] in seen:
            continue
        seen.add(ev["id"])
        comp = (ev.get("competitions") or [{}])[0]
        teams = {}
        for c in comp.get("competitors", []):
            t = c["team"]
            teams[c.get("homeAway")] = {
                "name": t.get("location") or t.get("displayName"),
                "abbr": t.get("abbreviation"),
                "score": c.get("score"),
            }
        if "home" not in teams or "away" not in teams:
            continue
        odds = (comp.get("odds") or [{}])[0]
        total = odds.get("overUnder")
        games.append({
            "id": ev["id"],
            "start": ev["date"],
            "state": ev.get("status", {}).get("type", {}).get("state"),  # pre / in / post
            "neutral": bool(comp.get("neutralSite")),
            "away": teams["away"],
            "home": teams["home"],
            "spread": home_spread(odds, teams["home"]["abbr"], teams["away"]["abbr"]) if odds else None,
            "total": float(total) if isinstance(total, (int, float)) else None,
            "book": (odds.get("provider") or {}).get("name") if odds else None,
        })

out = pathlib.Path("data")
out.mkdir(exist_ok=True)
(out / "schedule.json").write_text(json.dumps(
    {"updated": datetime.datetime.now(datetime.timezone.utc).isoformat(), "games": games},
    separators=(",", ":")))
with_lines = sum(1 for g in games if g["spread"] is not None or g["total"] is not None)
print(f"OK games: {len(games)}, with betting lines: {with_lines}")
if not games:
    sys.exit("No games found. See the log above.")
