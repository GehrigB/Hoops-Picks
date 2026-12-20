#!/usr/bin/env python3
"""NBA, NFL and college football games from Real's public match feed (no login), in the same shape as the CBB schedule.

    python fetch_nba.py          NBA   (files end in _n)
    python fetch_nba.py nfl      NFL   (files end in _l)
    python fetch_nba.py ncaaf    CFB   (files end in _c)
    python fetch_nba.py nhl      NHL   (files end in _h)

  data/schedule_X.json   the games to show (Real's own game ids, spread / total / moneylines from Real)
  data/history_X.json    final scores, so the History tab can grade the picks
  data/realpolls_X.json  minimum bet / option prices of the spread and total polls, when Real shows them
  NBA only:
  data/placements_n.json where each player landed in Real's player polls (for the projections)
  data/nba_box_n.json    ESPN box scores, to grade player picks

Real's game ids are Real's own numbers (one series per sport), so the script walks a range of ids the way
fetch_fc.py does. The starting ranges below are where each sport's 2026-27 games were found.
"""
import datetime
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.request

SPORTS = {
    # sport: (file suffix, state file, starting id blocks, player-poll extras)
    "nba": ("_n", "nba_state.json", [[24000, 24700]], True),
    "nfl": ("_l", "nfl_state.json", [[19600, 19800]], False),      # 2026 season: ~19400-19730 (Week 11 = 19600)
    "ncaaf": ("_c", "ncaaf_state.json", [[48200, 48700]], False),  # bowls and playoff: ~48280 and up
    # NHL ids are the NHL's own game ids: 2026 season, 02 = regular season, then the game number (Dec 20 = 0576)
    "nhl": ("_h", "nhl_state.json", [[2026020560, 2026020760]], False),
}
SPORT = (sys.argv[1] if len(sys.argv) > 1 else "nba").lower()
if SPORT not in SPORTS:
    sys.exit(f"Unknown sport {SPORT!r}; use one of {', '.join(SPORTS)}")
SUF, STATE_NAME, BLOCKS, EXTRAS = SPORTS[SPORT]
LABEL = {"nba": "NBA", "nfl": "NFL", "ncaaf": "CFB", "nhl": "NHL"}[SPORT]

DATA = pathlib.Path("data")
STATE = DATA / STATE_NAME
UA = {"User-Agent": "personal-hoops-picks/1.0 (a few requests per day)"}
REAL = "https://web.realapp.com"
REAL_M = "https://mobileweb.realapp.com"
FEED = REAL + "/games/{}/sport/" + SPORT + "/feed?version=2&view=recent&viewFrame=default"
PER_RUN = 400
PAUSE = 0.15
NO_ONE = re.compile(r"^(no ?one|nobody|none|no )", re.I)


def jget(url):
    """Returns (status, json or None). Never raises."""
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, None
    except Exception:
        return 0, None


def feed(gid):
    return jget(FEED.format(gid))


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def parse(j):
    """One feed -> a schedule game, or None when it is not an NBA game."""
    g = (j or {}).get("game")
    if not g or not g.get("dateTime") or not g.get("homeTeam") or not g.get("awayTeam"):
        return None
    ht, at = g["homeTeam"], g["awayTeam"]
    hm, am = g.get("homeMoneyline"), g.get("awayMoneyline")
    ps = num(g.get("pointSpread"))
    spread = None          # the HOME team's line: negative when the home team is the favourite
    if ps is not None:
        fav = g.get("spreadTeamId")
        if fav is not None:
            spread = -abs(ps) if fav == g.get("homeTeamId") else abs(ps)
        elif isinstance(hm, (int, float)) and isinstance(am, (int, float)):
            spread = -abs(ps) if hm < am else abs(ps)
        else:
            spread = ps
    st = g.get("status")
    if isinstance(st, dict):
        st = st.get("name") or st.get("type")
    s = str(st or "").lower()
    start = g["dateTime"]
    try:
        started = datetime.datetime.fromisoformat(start.replace("Z", "+00:00")) <= datetime.datetime.now(datetime.timezone.utc)
    except Exception:
        started = False
    if g.get("isClosed") or re.search(r"final|closed|complete|ended|finish", s):
        state = "post"
    elif re.search(r"progress|live|half|quarter|period|inprogress", s) or (started and s not in ("scheduled", "")):
        state = "in"
    else:
        state = "in" if started else "pre"
    name = lambda t: t.get("displayName") or t.get("name")
    return {
        "id": str(g.get("id")),
        "start": start,
        "state": state,
        "completed": state == "post",
        "neutral": False,
        "away": {"name": name(at), "abbr": at.get("key") or g.get("awayTeamKey"), "score": g.get("awayTeamScore")},
        "home": {"name": name(ht), "abbr": ht.get("key") or g.get("homeTeamKey"), "score": g.get("homeTeamScore")},
        "spread": spread,
        "total": num(g.get("overUnder")),
        "ml": [hm if isinstance(hm, (int, float)) else None, am if isinstance(am, (int, float)) else None],
        "book": "Real",
    }


def when(s):
    return datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))


def pkey(n):
    return re.sub(r"[^a-z]", "", (n or "").lower())


def stat_of(word):
    w = (word or "").lower()
    if w.startswith(("point", "pts")):
        return "Points"
    if w.startswith("reb"):
        return "Rebounds"
    if w.startswith(("ass", "ast")):
        return "Assists"
    if "three" in w or w.startswith("3") or "3p" in w:
        return "3-pointers made"
    return w.title() or "Stat"


def harvest(games, now):
    """After tip-off Real shows how many picked each player in a player poll. Save each player's place."""
    fp = DATA / "placements_n.json"
    try:
        db = json.loads(fp.read_text()) if fp.exists() else {}
    except Exception:
        db = {}
    polls, players = db.setdefault("polls", {}), db.setdefault("players", {})
    new = tried = denied = 0
    probe = []
    for g in games:
        try:
            age = (now - when(g["start"])).total_seconds()
        except Exception:
            continue
        if age < 0 or age > 30 * 3600:
            continue
        tried += 1
        st, fj = feed(g["id"])
        time.sleep(PAUSE)
        if st != 200 or not fj:
            continue
        for post in fj.get("posts") or []:
            info = post.get("additionalInfo") or {}
            pid = info.get("pollId")
            if info.get("type") != "player" or not pid or str(pid) in polls:
                continue
            stat, k = stat_of(info.get("stat")), None
            try:
                k = int(float(info.get("threshold")))
            except (TypeError, ValueError):
                k = None
            rows = []
            _, res = jget(f"{REAL_M}/polls/{pid}/results")
            for row in (res or {}).get("results") or []:
                pl = row.get("player") or {}
                try:
                    rank = int(row.get("rank"))
                except (TypeError, ValueError):
                    continue
                nm = row.get("label") or ((pl.get("firstName") or "") + " " + (pl.get("lastName") or "")).strip()
                if nm and pl:
                    rows.append((nm, rank, pl.get("teamId")))
            if not rows:           # results not open yet: the poll's options carry how many picked each player
                _, pj = jget(f"{REAL_M}/polls/{pid}")
                opts = [o for o in (((pj or {}).get("poll") or {}).get("options") or [])
                        if isinstance(o.get("count"), (int, float)) and not NO_ONE.match(str(o.get("label") or ""))]
                opts.sort(key=lambda o: -o["count"])
                for i, o in enumerate(opts):
                    pl = o.get("player") or {}
                    nm = o.get("label") or ((pl.get("firstName") or "") + " " + (pl.get("lastName") or "")).strip()
                    if nm:
                        rows.append((nm, i + 1, pl.get("teamId")))
            if not rows:
                denied += 1
                if len(probe) < 6:      # what the public feed offers about this poll, to work out another source
                    probe.append({"pid": pid, "post_keys": sorted(post.keys()), "info": info,
                                  "results_seen": bool(res), "poll_seen": bool(pj)})
                continue
            placed = {}
            for nm, rank, tid in rows:
                key = pkey(nm)
                if not key:
                    continue
                rec = players.setdefault(key, {"name": nm, "n": 0, "sum": 0, "s": {}, "last": [], "r": {}})
                rec["tid"] = tid
                rec["n"] += 1
                rec["sum"] += rank
                s2 = rec["s"].setdefault(stat, [0, 0])
                s2[0] += 1
                s2[1] += rank
                rec["last"] = (rec["last"] + [rank])[-10:]
                rr = rec.setdefault("r", {})
                rr[stat] = (rr.get(stat, []) + [rank])[-20:]
                placed[key] = rank
            polls[str(pid)] = {"gid": g["id"], "stat": stat, "k": k, "n": len(rows),
                               "r": {kk: v for kk, v in placed.items() if v <= 25}}
            new += 1
    if len(polls) > 2500:
        for old in list(polls)[:len(polls) - 2500]:
            del polls[old]
    db["updated"] = now.isoformat()
    fp.write_text(json.dumps(db, separators=(",", ":")))
    if probe:
        (DATA / "nba_probe.json").write_text(json.dumps(probe, indent=1))
    print(f"PLACEMENTS games checked {tried}, new polls {new}, no results yet {denied}, players {len(players)}")


def poll_info(games, now):
    """Minimum bet and option prices of each upcoming game's spread / total poll (public poll address)."""
    fp = DATA / f"realpolls{SUF}.json"
    try:
        db = json.loads(fp.read_text()) if fp.exists() else {}
    except Exception:
        db = {}
    got = failed = 0
    for g in games:
        if g["state"] != "pre":
            continue
        try:
            ahead = (when(g["start"]) - now).total_seconds()
        except Exception:
            continue
        if not 0 < ahead < 36 * 3600:
            continue
        st, fj = feed(g["id"])
        time.sleep(PAUSE)
        for post in (fj or {}).get("posts") or []:
            ai = post.get("additionalInfo") or {}
            t = str(ai.get("type") or "").lower()
            pid = ai.get("pollId")
            if not pid or not (t == "totaloverunder" or ai.get("isOverUnder") or t == "gamewinner"):
                continue
            old = db.get(str(pid))
            if old and now.timestamp() - old.get("ts", 0) / 1000 < 3600 and old.get("mw") is not None:
                continue
            _, pj = jget(f"{REAL_M}/polls/{pid}")
            time.sleep(PAUSE)
            P = (pj or {}).get("poll")
            if not P:
                failed += 1
                continue
            opts = [{"l": str(o.get("label") or ""), "o": num(o.get("odds"))} for o in P.get("options") or []]
            db[str(pid)] = {"ts": int(now.timestamp() * 1000), "gid": g["id"], "mw": P.get("minWager"), "o": opts}
            got += 1
    if len(db) > 1500:
        for k in list(db)[:len(db) - 1500]:
            del db[k]
    fp.write_text(json.dumps(db, separators=(",", ":")))
    print(f"REALPOLLS read {got}, failed {failed}, kept {len(db)}")


ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba"


def norm_team(n):
    return re.sub(r"[^a-z]", "", (n or "").lower())


def espn_box(games, now):
    """Final box scores from ESPN, so History can tell whether each player pick hit.
    Real's game is matched to ESPN's by the two team names and the date."""
    fp = DATA / "nba_box_n.json"
    try:
        db = json.loads(fp.read_text()) if fp.exists() else {}
    except Exception:
        db = {}
    bg = db.setdefault("games", {})
    new = missing = 0
    scoreboards = {}
    for g in games:
        if g["state"] != "post" or g["id"] in bg:
            continue
        try:
            d = when(g["start"])
        except Exception:
            continue
        ev = None
        for off in (0, -1):      # a late game starts on the next UTC day
            day = (d + datetime.timedelta(days=off)).strftime("%Y%m%d")
            if day not in scoreboards:
                _, sj = jget(f"{ESPN}/scoreboard?dates={day}")
                scoreboards[day] = sj or {}
                time.sleep(PAUSE)
            for e in scoreboards[day].get("events") or []:
                names = {norm_team(c.get("team", {}).get("displayName")) for c in (e.get("competitions") or [{}])[0].get("competitors") or []}
                if {norm_team(g["home"]["name"]), norm_team(g["away"]["name"])} <= names:
                    ev = e
                    break
            if ev:
                break
        if not ev:
            missing += 1
            continue
        _, sj = jget(f"{ESPN}/summary?event={ev['id']}")
        time.sleep(PAUSE)
        players = {}
        for team in ((sj or {}).get("boxscore") or {}).get("players") or []:
            for grp in team.get("statistics") or []:
                labels = [str(x).upper() for x in grp.get("labels") or []]
                for a in grp.get("athletes") or []:
                    nm = (a.get("athlete") or {}).get("displayName")
                    st = a.get("stats") or []
                    if not nm or len(st) < len(labels) or not labels:
                        continue
                    row = dict(zip(labels, st))

                    def iv(k):
                        try:
                            return int(float(str(row.get(k, "0")).split("-")[0]))
                        except ValueError:
                            return 0
                    players[pkey(nm)] = {"pts": iv("PTS"), "reb": iv("REB"), "ast": iv("AST"), "tpm": iv("3PT")}
        if players:
            bg[g["id"]] = players
            new += 1
    for k in list(bg)[:max(0, len(bg) - 400)]:
        del bg[k]
    db["updated"] = now.isoformat()
    fp.write_text(json.dumps(db, separators=(",", ":")))
    print(f"BOXSCORES new {new}, no ESPN match {missing}, kept {len(bg)}")


def main():
    DATA.mkdir(exist_ok=True)
    state = {"cursor": {}, "seen": {}, "blocks": BLOCKS}
    if STATE.exists():
        try:
            state.update(json.loads(STATE.read_text()))
        except Exception:
            pass
    now = datetime.datetime.now(datetime.timezone.utc)
    lo, hi = now - datetime.timedelta(days=2), now + datetime.timedelta(days=3)
    blocked = walked = 0
    for blk in state["blocks"]:
        k = str(blk[0])
        cur = state["cursor"].get(k, blk[0])
        while cur <= blk[1] and walked < PER_RUN:
            st, j = feed(cur)
            walked += 1
            if st in (401, 403, 429, 0):
                blocked += 1
                if blocked >= 8:
                    print("Real is refusing these requests; stopping the walk.")
                    walked = PER_RUN
                    break
                time.sleep(2)
                continue
            g = parse(j) if st == 200 else None
            if g:
                state["seen"][g["id"]] = g["start"]
                if cur > blk[1] - 100:
                    blk[1] += 200
            cur += 1
            time.sleep(PAUSE)
        state["cursor"][k] = cur
    # a walk that has reached the end of its range starts again near the newest game, so tomorrow's games are found
    if state["seen"]:
        newest = max(int(i) for i in state["seen"])
        for blk in state["blocks"]:
            if state["cursor"].get(str(blk[0]), blk[0]) > blk[1] and newest + 1 <= blk[1] + 200:
                state["cursor"][str(blk[0])] = max(blk[0], newest - 40)
                blk[1] = max(blk[1], newest + 200)
    games = []
    for gid, dt in list(state["seen"].items()):
        try:
            d = when(dt)
        except Exception:
            continue
        if d < now - datetime.timedelta(days=10):
            del state["seen"][gid]
            continue
        if not lo <= d <= hi:
            continue
        st, j = feed(gid)
        g = parse(j) if st == 200 else None
        if g:
            state["seen"][gid] = g["start"]
            games.append(g)
        time.sleep(PAUSE)
    games.sort(key=lambda g: g["start"])
    STATE.write_text(json.dumps(state, separators=(",", ":")))
    (DATA / f"schedule{SUF}.json").write_text(json.dumps({"updated": now.isoformat(), "games": games}, separators=(",", ":")))
    # final scores for the History tab
    hp = DATA / f"history{SUF}.json"
    try:
        hist = json.loads(hp.read_text()) if hp.exists() else {}
    except Exception:
        hist = {}
    hg = hist.setdefault("games", {})
    for g in games:
        try:
            a, h = int(g["away"]["score"]), int(g["home"]["score"])
        except (TypeError, ValueError):
            continue
        if g["state"] == "post" and (a or h):
            hg[g["id"]] = {"final": {"away": a, "home": h}}
    hist["updated"] = now.isoformat()
    hp.write_text(json.dumps(hist, separators=(",", ":")))
    steps = ((espn_box, "espn_box"), (harvest, "harvest"), (poll_info, "poll_info")) if EXTRAS else ((poll_info, "poll_info"),)
    for fn, label in steps:
        try:
            fn(games, now)
        except Exception as e:
            print(f"{label} skipped: {e}")
    print(f"{LABEL} walked {walked} ids, {len(state['seen'])} known games, {len(games)} in the window "
          f"({sum(1 for g in games if g['spread'] is not None)} with a spread), blocked {blocked}")


if __name__ == "__main__":
    sys.exit(main())
