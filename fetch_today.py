"""Save today's college basketball games and keep a running history of model vs sportsbook lines.

Writes:
  data/schedule.json  - yesterday/today/tomorrow's games with betting lines (when ESPN has them)
  data/history.json   - for each game: the model's prediction and the line, frozen just before
                        the game, plus the final score once the game is over

The model prediction uses the shared Torvik ratings in data/torvik_paste.txt (the same file the
website reads). Run by .github/workflows/schedule.yml.
"""
import datetime
import json
import math
import os
import pathlib
import re
import sys
import time
import urllib.request

# LEAGUE=womens python fetch_today.py  -> women's games, ratings file and history (files end in _w)
WOMEN = os.environ.get("LEAGUE", "mens").lower().startswith("w")
SPORT = "womens-college-basketball" if WOMEN else "mens-college-basketball"
SFX = "_w" if WOMEN else ""
URL = ("https://site.api.espn.com/apis/site/v2/sports/basketball/" + SPORT +
       "/scoreboard?dates={d}&groups=50&limit=500")
UA = {"User-Agent": "personal-hoops-picks/1.0 (a few requests per day)"}
D1_EFF = 107.1   # average D-I efficiency, used by the model
HOME_COURT = 3.0  # points of home-court advantage in the model
DATA = pathlib.Path("data")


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


# ---------- Torvik ratings (same reading rules as the website) ----------
ALIAS = {"uconn": "connecticut", "ole miss": "mississippi", "miami": "miami fl",
         "miami (oh)": "miami oh", "nc state": "n c st", "unc": "north carolina",
         "pitt": "pittsburgh", "umass": "massachusetts"}


def nk(s):
    s = re.sub(r"\.", "", str(s or "").lower())
    s = re.sub(r"\s+", " ", s).strip()
    s = ALIAS.get(s, s)
    s = re.sub(r"\bstate\b", "st", s)
    s = re.sub(r"\bsaint\b", "st", s)
    return re.sub(r"[()]", "", s)


def parse_teams(txt):
    tok = [t.strip() for t in re.split(r"[\t\r\n]+", txt)]
    tok = [t for t in tok if t]
    num = re.compile(r"^[+-]?(\d+\.?\d*|\.\d+)$")

    def start_at(i):  # index where the number tokens begin, or -1
        if i + 1 >= len(tok) or not tok[i].isdigit() or not re.search(r"[A-Za-z]", tok[i + 1]):
            return -1
        k, skip = i + 2, 0
        while skip < 2 and k < len(tok) and re.match(r"^\([A-Za-z]\)", tok[k]):
            k += 1
            skip += 1
        if (k + 2 < len(tok) and re.match(r"^[A-Za-z][A-Za-z0-9-]*$", tok[k])
                and tok[k + 1].isdigit() and re.match(r"^\d+-\d+$", tok[k + 2])):
            return k + 3
        return -1

    starts = []
    for i in range(len(tok) - 4):
        n = start_at(i)
        if n >= 0:
            starts.append((i, n))
    teams = {}
    for j, (i, n) in enumerate(starts):
        end = starts[j + 1][0] if j + 1 < len(starts) else len(tok)
        nums = [t for t in tok[n:end] if num.match(t)]
        # men's copy has value/rank pairs (38 numbers); the women's copy has the 19 values only
        stride = 2 if len(nums) >= 37 else (1 if len(nums) >= 19 else 0)
        if not stride:
            continue
        vals = [float(nums[q * stride]) for q in range(19)]
        name = tok[i + 1]
        teams[nk(name)] = {"name": name, "conf": tok[n - 3],
                           "adjoe": vals[0], "adjde": vals[1], "tempo": vals[17]}
    return teams


def model(a, h, neutral, d1=None):
    d1 = d1 or D1_EFF
    poss = (a["tempo"] + h["tempo"]) / 2
    pts_a = a["adjoe"] * h["adjde"] / d1 * poss / 100
    pts_h = h["adjoe"] * a["adjde"] / d1 * poss / 100
    return {"margin": pts_h - pts_a + (0 if neutral else HOME_COURT), "total": pts_a + pts_h}


# ---------- main ----------
def load_games(today):
    games, seen = [], set()
    for off in (-1, 0, 1):
        day = today + datetime.timedelta(days=off)
        sb = get(URL.format(d=day.strftime("%Y%m%d")))
        time.sleep(0.5)
        if not sb:
            continue
        print(f"ESPN {SPORT} {day}: {len(sb.get('events', []))} events")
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
            stype = ev.get("status", {}).get("type", {})
            games.append({
                "id": ev["id"],
                "start": ev["date"],
                "state": stype.get("state"),  # pre / in / post
                "completed": bool(stype.get("completed")),
                "neutral": bool(comp.get("neutralSite")),
                "away": teams["away"],
                "home": teams["home"],
                "spread": home_spread(odds, teams["home"]["abbr"], teams["away"]["abbr"]) if odds else None,
                "total": float(total) if isinstance(total, (int, float)) else None,
                "book": (odds.get("provider") or {}).get("name") if odds else None,
            })
    return games


def league_avg(ratings):
    """Men's keeps the fixed 107.1; women's uses the average adjusted offense of the loaded teams."""
    if WOMEN and len(ratings) >= 50:
        return sum(t["adjoe"] for t in ratings.values()) / len(ratings)
    return D1_EFF


def update_history(games, ratings, hist):
    """Freeze pre-game predictions and record final scores. Returns (new_snapshots, new_finals)."""
    H = hist.setdefault("games", {})
    now = datetime.datetime.now(datetime.timezone.utc).isoformat()
    snaps = finals = 0
    d1 = league_avg(ratings) if ratings else D1_EFF
    for g in games:
        rec = H.get(g["id"])
        if g["state"] == "pre" and ratings:
            a = ratings.get(nk(g["away"]["name"]))
            h = ratings.get(nk(g["home"]["name"]))
            if not (a and h):
                continue
            m = model(a, h, g["neutral"], d1)
            rec = rec or {"id": g["id"], "spread": None, "total": None, "book": None}
            rec.update({
                "start": g["start"],
                "away": {"name": g["away"]["name"], "abbr": g["away"]["abbr"], "conf": a["conf"]},
                "home": {"name": g["home"]["name"], "abbr": g["home"]["abbr"], "conf": h["conf"]},
                "neutral": g["neutral"],
                "snap": now,
                "model": {"margin": round(m["margin"], 2), "total": round(m["total"], 2)},
            })
            if g["spread"] is not None:   # keep the last line we saw if it disappears near tip-off
                rec["spread"] = g["spread"]
            if g["total"] is not None:
                rec["total"] = g["total"]
            rec["book"] = g["book"] or rec.get("book")
            H[g["id"]] = rec
            snaps += 1
        elif g["completed"] and not (rec and rec.get("final")):
            if rec is None:   # keep the final score of every game, so polls you typed for unrated teams can still be graded
                rec = {"id": g["id"], "start": g["start"], "spread": g["spread"], "total": g["total"], "book": g["book"],
                       "away": {"name": g["away"]["name"], "abbr": g["away"]["abbr"]},
                       "home": {"name": g["home"]["name"], "abbr": g["home"]["abbr"]}, "neutral": g["neutral"]}
            try:
                a_s, h_s = int(g["away"]["score"]), int(g["home"]["score"])
            except (TypeError, ValueError):
                continue
            if a_s == 0 and h_s == 0:
                continue
            rec["final"] = {"away": a_s, "home": h_s}
            H[g["id"]] = rec
            finals += 1
    return snaps, finals


def main():
    today = datetime.date.today()
    games = load_games(today)
    DATA.mkdir(exist_ok=True)
    (DATA / f"schedule{SFX}.json").write_text(json.dumps(
        {"updated": datetime.datetime.now(datetime.timezone.utc).isoformat(), "games": games},
        separators=(",", ":")))
    with_lines = sum(1 for g in games if g["spread"] is not None or g["total"] is not None)
    print(f"OK games: {len(games)}, with betting lines: {with_lines}")

    paste = DATA / f"torvik_paste{SFX}.txt"
    ratings = parse_teams(paste.read_text()) if paste.exists() else {}
    if not ratings:
        print(f"NOTE: data/torvik_paste{SFX}.txt is missing or unreadable, so no predictions were saved to the history.")
    hp = DATA / f"history{SFX}.json"
    hist = json.loads(hp.read_text()) if hp.exists() else {}
    snaps, finals = update_history(games, ratings, hist)
    tracked = len(hist.get("games", {}))
    done = sum(1 for r in hist.get("games", {}).values() if r.get("final"))
    hist["updated"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    hp.write_text(json.dumps(hist, separators=(",", ":")))
    print(f"HISTORY teams rated: {len(ratings)}, snapshots saved this run: {snaps}, "
          f"new final scores: {finals}, games tracked: {tracked}, finished: {done}")
    if not games:
        msg = "No games found. See the log above."
        if WOMEN:
            print(msg)  # a quiet day or off-season is not an error for the women's run
        else:
            sys.exit(msg)


if __name__ == "__main__":
    main()
