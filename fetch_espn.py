"""Collect college basketball player game logs from ESPN's public JSON feed.

Keeps data/player_games.json: one row per player per game.
Usage: python fetch_espn.py [days_back]   (default 3; use ~45 for a first backfill)
"""
import datetime
import json
import os
import pathlib
import sys
import time
import urllib.request

# LEAGUE=womens python fetch_espn.py  -> women's logs in data/player_games_w.json
WOMEN = os.environ.get("LEAGUE", "mens").lower().startswith("w")
LEAGUE = "basketball/womens-college-basketball" if WOMEN else "basketball/mens-college-basketball"
SCORE = f"https://site.api.espn.com/apis/site/v2/sports/{LEAGUE}/scoreboard?dates={{d}}&groups=50&limit=500"
SUMM = f"https://site.web.api.espn.com/apis/site/v2/sports/{LEAGUE}/summary?region=us&lang=en&event={{e}}"
UA = {"User-Agent": "personal-hoops-picks/1.0 (daily, small)"}
PAUSE = 0.4  # seconds between requests, to be gentle on ESPN

OUT = pathlib.Path("data")
OUT.mkdir(exist_ok=True)
FILE = OUT / ("player_games_w.json" if WOMEN else "player_games.json")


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


def num(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return 0.0


def made(s):  # "5-11" -> 5
    try:
        return int(str(s).split("-")[0])
    except ValueError:
        return 0


rows = json.loads(FILE.read_text()) if FILE.exists() else []
have = {(r["game"], r["pid"]): r for r in rows}

days = int(sys.argv[1]) if len(sys.argv) > 1 else 3
today = datetime.date.today()
new = corrected = answered = games_seen = skipped_no_id = 0

for back in range(days, -1, -1):
    day = today - datetime.timedelta(days=back)
    sb = get(SCORE.format(d=day.strftime("%Y%m%d")))
    time.sleep(PAUSE)
    if not sb:
        continue
    answered += 1
    for ev in sb.get("events", []):
        comp = (ev.get("competitions") or [{}])[0]
        if not ev.get("status", {}).get("type", {}).get("completed"):
            continue
        games_seen += 1
        teams = {}
        for c in comp.get("competitors", []):
            teams[c["team"]["id"]] = {
                "name": c["team"].get("location") or c["team"].get("displayName"),
                "home": c.get("homeAway"),
            }
        neutral = bool(comp.get("neutralSite"))
        eid = ev["id"]
        sm = get(SUMM.format(e=eid))
        time.sleep(PAUSE)
        if not sm:
            continue
        for tb in sm.get("boxscore", {}).get("players", []):
            tid = tb.get("team", {}).get("id")
            me = teams.get(tid, {"name": (tb.get("team") or {}).get("displayName"), "home": None})
            opp = next((t for k, t in teams.items() if k != tid), {"name": None})
            for grp in tb.get("statistics", []):
                labels = grp.get("labels") or grp.get("names") or []
                for a in grp.get("athletes", []):
                    ath = a.get("athlete") or {}
                    pid = ath.get("id")
                    if not pid:          # some box scores list players without an ID (walk-ons, bad data)
                        skipped_no_id += 1
                        continue
                    if a.get("didNotPlay"):
                        continue
                    st = dict(zip(labels, a.get("stats", [])))
                    mins = num(st.get("MIN"))
                    if mins <= 0:
                        continue
                    pts, reb, ast = num(st.get("PTS")), num(st.get("REB")), num(st.get("AST"))
                    row = {
                        "game": eid, "pid": pid, "date": ev["date"][:10],
                        "player": ath.get("displayName") or ath.get("shortName") or "Unknown",
                        "team": me["name"], "opp": opp["name"],
                        "loc": "N" if neutral else ("H" if me["home"] == "home" else "A"),
                        "min": mins, "pts": pts, "reb": reb, "ast": ast,
                        "tpm": made(st.get("3PT")),
                    }
                    old = have.get((eid, pid))
                    if old is not None:      # ESPN corrects box scores in the days after a game
                        if old != row:
                            old.update(row)
                            corrected += 1
                        continue
                    rows.append(row)
                    have[(eid, pid)] = row
                    new += 1

rows.sort(key=lambda r: (r["date"], r["game"]))
FILE.write_text(json.dumps(rows, separators=(",", ":")))
(OUT / "espn_updated.txt").write_text(datetime.datetime.now(datetime.timezone.utc).isoformat() + "\n")
print(f"OK games checked: {games_seen}, new player rows: {new}, corrected rows: {corrected}, total rows: {len(rows)}, players skipped (no ID): {skipped_no_id}")
if not answered:
    sys.exit("ESPN did not answer for any day. See the log above.")
if games_seen and not new and not rows:
    sys.exit("Games were found but no player rows could be read. Send me this log.")
