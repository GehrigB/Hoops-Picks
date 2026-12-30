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
import urllib.error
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
            code = getattr(e, "code", 0)
            refused = 400 <= code < 500 and code not in (408, 429)   # asking again gives the same answer
            if attempt == 2 or refused:
                print(f"FAIL {url}: {e}")
                return None
            time.sleep(2 * (attempt + 1))


POLLS_REFUSED = 0   # refusals in a row from the poll addresses


def polls_off():
    return POLLS_REFUSED >= 4


def poll_get(url):
    """A Real poll address. Without a login they mostly refuse (401), so after 4 refusals in a row this run stops
    asking: retrying every poll used to make the job take 15 minutes for nothing."""
    global POLLS_REFUSED
    if polls_off():
        return None
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
            j = json.load(r)
        POLLS_REFUSED = 0
        return j
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            POLLS_REFUSED += 1
            if polls_off():
                print(f"POLLS Real refuses the poll addresses ({e.code}), so they are skipped for the rest of this run")
        return None
    except Exception:
        return None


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
def load_games(today, days=(-1, 0, 1)):
    games, seen, failed = [], set(), []
    for off in days:
        day = today + datetime.timedelta(days=off)
        sb = get(URL.format(d=day.strftime("%Y%m%d")))
        time.sleep(0.5)
        if not sb or not isinstance(sb.get("events"), list):
            failed.append(day)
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
    return games, failed   # the days ESPN did not answer for


# ---------- Real player polls: where each player placed ----------
REAL = "https://web.realapp.com"
REAL_M = "https://mobileweb.realapp.com"     # poll results and prices answer here without a login
NO_ONE = re.compile(r"^(no ?one|nobody|none|no )", re.I)
REAL_SPORT = "ncaaw" if WOMEN else "ncaam"
STAT_RE = re.compile(r"(\d+)\s*\+?\s*(points?|pts|rebounds?|reb|assists?|ast|3-?pointers?|three-?pointers?|threes|3s)\b", re.I)


def stat_of(word):
    w = word.lower()
    if w.startswith(("point", "pts")):
        return "Points"
    if w.startswith("reb"):
        return "Rebounds"
    if w.startswith(("ass", "ast")):
        return "Assists"
    return "3-pointers made"


def pkey(name):
    return re.sub(r"[^a-z]", "", (name or "").lower())


def read_rows(pid):
    """Each player's place in a closed poll: Real's results when open, else the option counts."""
    res = poll_get(f"{REAL_M}/polls/{pid}/results") or poll_get(f"{REAL}/polls/{pid}/results")
    time.sleep(0.4)
    rows = (res or {}).get("results") or []
    if not rows:     # results not open yet: after the poll locks, each option carries how many picked that player
        pj = poll_get(f"{REAL_M}/polls/{pid}")
        time.sleep(0.4)
        opts = [o for o in (((pj or {}).get("poll") or {}).get("options") or [])
                if isinstance(o.get("count"), (int, float)) and not NO_ONE.match(str(o.get("label") or ""))]
        opts.sort(key=lambda o: -o["count"])
        for i, o in enumerate(opts):
            pl = o.get("player") or {}
            nm = o.get("label") or ((pl.get("firstName") or "") + " " + (pl.get("lastName") or "")).strip()
            rows.append({"rank": i + 1, "label": nm, "player": pl or {"teamId": None}})
    return rows


def record_poll(pid, stat, k, gid, polls, players):
    rows = read_rows(pid)
    if not rows:
        return False
    placed = {}
    for r in rows:
        pl = r.get("player")
        try:
            rank = int(r.get("rank"))
        except (TypeError, ValueError):
            continue
        if not pl:
            continue   # the "No one" row
        name = r.get("label") or ((pl.get("firstName") or "") + " " + (pl.get("lastName") or "")).strip()
        key = pkey(name)
        if not key:
            continue
        rec = players.setdefault(key, {"name": name, "n": 0, "sum": 0, "s": {}, "last": [], "r": {}})
        rec["tid"] = pl.get("teamId")
        rec["n"] += 1
        rec["sum"] += rank
        st = rec["s"].setdefault(stat, [0, 0])
        st[0] += 1
        st[1] += rank
        rec["last"] = (rec["last"] + [rank])[-10:]
        rr = rec.setdefault("r", {})
        rr[stat] = (rr.get(stat, []) + [rank])[-20:]   # recent places in this stat's polls
        placed[key] = rank
    polls[str(pid)] = {"gid": gid, "stat": stat, "k": k, "n": len(rows),
                       "r": {kk: v for kk, v in placed.items() if v <= 25}}
    return True


def discover_daily():
    """Daily player polls have no game, so they are not in any game feed. Their ids sit just after the ones seen before:
    probe the next ids and keep any college daily player poll. Stops quietly if Real refuses the reads."""
    fp, cp = DATA / "daily.json", DATA / "daily_probe.json"
    try:
        lst = json.loads(fp.read_text()) if fp.exists() else {}
    except Exception:
        lst = {}
    try:
        cur = int(json.loads(cp.read_text()).get("next", 0)) if cp.exists() else 0
    except Exception:
        cur = 0
    top = max([int(k) for k in lst if str(k).isdigit()] + [415890])
    start = max(cur, top + 1)
    found = tried = refused = 0
    for pid in range(start, start + 120):
        tried += 1
        if polls_off() and found == 0 and refused == tried - 1:
            refused = tried
            break
        j = poll_get(f"{REAL}/polls/{pid}") or poll_get(f"{REAL_M}/polls/{pid}")
        time.sleep(0.3)
        if not j:
            refused += 1
            if refused >= 12 and found == 0 and refused == tried:
                break
            continue
        p = j.get("poll") or j
        ai = p.get("additionalInfo") or {}
        if ai.get("entityType") != "player" or ai.get("type") != "daily" or p.get("gameId") or str(p.get("sport") or ai.get("sport")) != "ncaam":
            continue
        try:
            lst[str(p["id"])] = {"id": p["id"], "key": str(p["id"]), "day": ai.get("day"), "stat": stat_of(str(ai.get("stat") or "")),
                                 "k": float(ai.get("threshold")), "locks": p.get("locksAt"), "mn": p.get("minWager") or 0,
                                 "ts": int(time.time() * 1000)}
            found += 1
        except (TypeError, ValueError, KeyError):
            pass
    if refused == tried:
        print(f"DAILY discovery: Real answered none of {tried} ids, so the page keeps using the usual lines (not an error)")
    else:
        cp.write_text(json.dumps({"next": start + tried}))
        fp.write_text(json.dumps(lst, separators=(",", ":")))
        print(f"DAILY discovery: probed {tried} ids from {start}, found {found} daily polls, {refused} unreadable")


def harvest_daily(db):
    """Daily player polls (one per stat for the whole day) are saved by the page in data/daily.json."""
    if SFX == "":
        discover_daily()
    fp = DATA / "daily.json"
    if not fp.exists():
        print("DAILY no data/daily.json yet (paste the daily polls on the Player Stat Pick tab)")
        return
    try:
        lst = json.loads(fp.read_text())
    except Exception:
        print("DAILY could not read data/daily.json")
        return
    polls, players = db.setdefault("polls", {}), db.setdefault("players", {})
    now = datetime.datetime.now(datetime.timezone.utc)
    new = waiting = 0
    for pid, d in lst.items():
        if str(pid) in polls or not isinstance(d, dict):
            continue
        try:
            locks = datetime.datetime.fromisoformat(str(d.get("locks")).replace("Z", "+00:00"))
        except Exception:
            continue
        if now < locks + datetime.timedelta(hours=3):   # the games are still being played
            waiting += 1
            continue
        stat = stat_of(str(d.get("stat") or ""))
        if record_poll(pid, stat, d.get("k"), "daily", polls, players):
            new += 1
        else:
            waiting += 1
    print(f"DAILY polls listed: {len(lst)}, new results saved: {new}, not ready or unreadable: {waiting}")


def harvest_placements(games):
    """Once a game has tipped off, Real shows how many votes each player got in its player polls.
    Save each player's place so the site can use the average place before the next poll locks."""
    fp = DATA / f"placements{SFX}.json"
    db = json.loads(fp.read_text()) if fp.exists() else {}
    polls, players = db.setdefault("polls", {}), db.setdefault("players", {})
    new_polls = tried = 0
    for g in games:
        if polls_off():   # the game feeds are only read here for their polls
            break
        recent = False
        try:   # a game that ended in the last hours may still have its polls up
            st = datetime.datetime.fromisoformat(g["start"].replace("Z", "+00:00"))
            recent = (datetime.datetime.now(datetime.timezone.utc) - st).total_seconds() < 7 * 3600
        except Exception:
            pass
        if g.get("state") != "in" and not (g.get("state") == "post" and recent):
            continue
        tried += 1
        feed = get(f"{REAL}/games/{g['id']}/sport/{REAL_SPORT}/feed?version=2&view=recent&viewFrame=default")
        time.sleep(0.4)
        if not feed:
            continue
        for post in feed.get("posts") or []:
            info = post.get("additionalInfo") or {}
            pid = info.get("pollId")
            if info.get("type") != "player" or not pid or str(pid) in polls:
                continue
            stat = k = None
            st_raw = str(info.get("stat") or "").lower()       # the post usually carries the stat and the line itself
            if st_raw and info.get("threshold") is not None:
                try:
                    stat, k = stat_of(st_raw), int(float(info["threshold"]))
                except (TypeError, ValueError):
                    stat = k = None
            if stat is None:
                text = " ".join(c.get("text", "") for n in (post.get("content") or {}).get("nodes", [])
                                for c in (n.get("children") or []))
                m = STAT_RE.search(text)
                if not m:
                    continue
                stat, k = stat_of(m.group(2)), int(m.group(1))
            if record_poll(pid, stat, k, g["id"], polls, players):
                new_polls += 1
    if SFX == "":
        harvest_daily(db)
    if len(polls) > 2500:
        for old in list(polls)[:len(polls) - 2500]:
            del polls[old]
    db["updated"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    fp.write_text(json.dumps(db, separators=(",", ":")))
    print(f"PLACEMENTS games checked: {tried}, new polls saved: {new_polls}, polls kept: {len(polls)}, players: {len(players)}")


def poll_info(games):
    """Real's minimum bet and option prices for each game's spread / total poll (public poll address, no login).
    The page reads data/realpolls.json, so it does not depend on the browser being allowed to ask Real itself."""
    fp = DATA / f"realpolls{SFX}.json"
    try:
        db = json.loads(fp.read_text()) if fp.exists() else {}
    except Exception:
        db = {}
    now = datetime.datetime.now(datetime.timezone.utc)
    got = failed = 0
    for g in games:
        if polls_off():
            break
        if g.get("state") != "pre":
            continue
        try:
            st = datetime.datetime.fromisoformat(g["start"].replace("Z", "+00:00"))
        except Exception:
            continue
        if not (0 < (st - now).total_seconds() < 36 * 3600):
            continue
        feed = get(f"{REAL}/games/{g['id']}/sport/{REAL_SPORT}/feed?version=2&view=recent&viewFrame=default")
        time.sleep(0.3)
        for post in (feed or {}).get("posts") or []:
            ai = post.get("additionalInfo") or {}
            t = str(ai.get("type") or "").lower()
            pid = ai.get("pollId")
            if not pid:
                continue
            if not (t == "totaloverunder" or ai.get("isOverUnder") or t == "gamewinner" or "spread" in t
                    or "spread" in str(post.get("header") or "").lower()):
                continue
            old = db.get(str(pid))
            if old and (now.timestamp() - old.get("ts", 0) / 1000) < 3600 and old.get("mw") is not None:
                continue
            pj = poll_get(f"{REAL_M}/polls/{pid}")
            time.sleep(0.3)
            P = (pj or {}).get("poll")
            if not P:
                failed += 1
                continue
            opts = []
            for o in P.get("options") or []:
                try:
                    od = float(o.get("odds"))
                except (TypeError, ValueError):
                    od = None
                opts.append({"l": str(o.get("label") or ""), "o": od})
            db[str(pid)] = {"ts": int(now.timestamp() * 1000), "gid": g["id"], "mw": P.get("minWager"), "o": opts}
            got += 1
    if len(db) > 1500:
        for k in list(db)[:len(db) - 1500]:
            del db[k]
    db_out = {str(k): v for k, v in db.items()}
    fp.write_text(json.dumps(db_out, separators=(",", ":")))
    print(f"REALPOLLS read {got}, failed {failed}, kept {len(db_out)}")


def league_avg(ratings):
    """Men's keeps the fixed 107.1; women's uses the average adjusted offense of the loaded teams."""
    if WOMEN and len(ratings) >= 50:
        return sum(t["adjoe"] for t in ratings.values()) / len(ratings)
    return D1_EFF


def final_of(rec, g):
    """The final score in the saved game's own home / away order. ESPN sometimes swaps the two sides of a
    neutral-court game between the preview and the final, which used to put the scores on the wrong teams."""
    try:
        a_s, h_s = int(g["away"]["score"]), int(g["home"]["score"])
    except (TypeError, ValueError):
        return None
    if a_s == 0 and h_s == 0:
        return None
    ra, rh = nk(rec["away"]["name"]), nk(rec["home"]["name"])
    ga, gh = nk(g["away"]["name"]), nk(g["home"]["name"])
    if ra == gh and rh == ga and ra != rh:
        a_s, h_s = h_s, a_s
    return {"away": a_s, "home": h_s}


def recheck(hist, today, per_run=3):
    """Read each past day once more, two days later: fills in finals that were missed and corrects wrong ones.
    A few days per run. The days already done are kept in hist["rechecked"]."""
    done = set(hist.get("rechecked") or [])
    H = hist.get("games", {})
    days = {}
    for gid, rec in H.items():
        try:   # ESPN files a game under its US Eastern day
            d = datetime.datetime.fromisoformat(rec["start"].replace("Z", "+00:00")) - datetime.timedelta(hours=5)
        except Exception:
            continue
        days.setdefault(d.date(), []).append(gid)
    due = [d for d in sorted(days, reverse=True) if (today - d).days >= 2 and d.isoformat() not in done][:per_run]
    filled = fixed = 0
    for d in due:
        games, failed = load_games(d, (0,))
        if failed:
            continue
        for g in games:
            rec = H.get(g["id"])
            f = final_of(rec, g) if rec and g["completed"] else None
            if f and f != rec.get("final"):
                if rec.get("final"):
                    fixed += 1
                else:
                    filled += 1
                rec["final"] = f
        done.add(d.isoformat())
    hist["rechecked"] = sorted(done)
    print(f"RECHECK days: {len(due)}, missing finals filled: {filled}, finals corrected: {fixed}")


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
            f = final_of(rec, g)
            if not f:
                continue
            rec["final"] = f
            H[g["id"]] = rec
            finals += 1
    return snaps, finals


def main():
    today = datetime.date.today()
    games, failed = load_games(today)
    if len(failed) == 3:   # nothing is written, so the last good list stays on the site
        sys.exit("ESPN did not answer for any day. The files were left as they are. See the log above.")
    DATA.mkdir(exist_ok=True)
    if failed:   # keep the games we already had for a day ESPN did not answer for
        try:
            old = json.loads((DATA / f"schedule{SFX}.json").read_text())["games"]
        except Exception:
            old = []
        have = {g["id"] for g in games}
        for g in old:
            d = datetime.datetime.fromisoformat(g["start"].replace("Z", "+00:00")) - datetime.timedelta(hours=5)
            if g["id"] not in have and d.date() in failed:
                games.append(g)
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
    recheck(hist, today)
    tracked = len(hist.get("games", {}))
    done = sum(1 for r in hist.get("games", {}).values() if r.get("final"))
    hist["updated"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    hp.write_text(json.dumps(hist, separators=(",", ":")))
    print(f"HISTORY teams rated: {len(ratings)}, snapshots saved this run: {snaps}, "
          f"new final scores: {finals}, games tracked: {tracked}, finished: {done}")
    try:
        harvest_placements(games)
    except Exception as e:   # never let this stop the schedule and history from saving
        print(f"PLACEMENTS skipped: {e}")
    try:
        poll_info(games)
    except Exception as e:
        print(f"REALPOLLS skipped: {e}")
    if not games:
        print("No games on these days.")  # a holiday or the off-season is not an error


if __name__ == "__main__":
    main()
