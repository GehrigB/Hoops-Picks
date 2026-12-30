#!/usr/bin/env python3
"""NBA, NFL and college football games from Real's public match feed (no login), in the same shape as the CBB schedule.

    python fetch_nba.py          NBA   (files end in _n)
    python fetch_nba.py nfl      NFL   (files end in _l)
    python fetch_nba.py ncaaf    CFB   (files end in _c)
    python fetch_nba.py nhl      NHL   (files end in _h)

  data/schedule_X.json   the games to show (Real's own game ids, spread / total / moneylines from Real)
  data/history_X.json    final scores, so the History tab can grade the picks
  data/realpolls_X.json  minimum bet / option prices of the spread and total polls, when Real shows them
  every sport:
  data/placements_X.json where each player landed in Real's player polls (for the projections)
  data/box_X.json        ESPN box scores, to grade player picks (NBA keeps its old name, nba_box_n.json)

Real's game ids are Real's own numbers (one series per sport), so the script walks a range of ids the way
tools/fetch_fc_games.ps1 does. The starting ranges below are where each sport's 2026-27 games were found.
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
    # 23850-23999: the nationally televised games (opening week, Thanksgiving, Christmas, holidays), numbered before the rest of the season
    "nba": ("_n", "nba_state.json", [[23850, 23999], [24000, 24700]], True),
    "nfl": ("_l", "nfl_state.json", [[19600, 19800]], True),      # 2026 season: ~19400-19730 (Week 11 = 19600)
    "ncaaf": ("_c", "ncaaf_state.json", [[48200, 48700]], True),  # bowls and playoff: ~48280 and up
    # NHL ids are the NHL's own game ids: 2026 season, 02 = regular season, then the game number (Dec 20 = 0576)
    "nhl": ("_h", "nhl_state.json", [[2026020560, 2026020760]], True),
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


POLLS_REFUSED = 0   # refusals in a row from the poll addresses


def polls_off():
    return POLLS_REFUSED >= 4


def poll_get(url):
    """A Real poll address: without a login they refuse (401), so after 4 refusals in a row this run stops asking."""
    global POLLS_REFUSED
    if polls_off():
        return 0, None
    st, j = jget(url)
    if st in (401, 403):
        POLLS_REFUSED += 1
        if polls_off():
            print(f"POLLS Real refuses the poll addresses ({st}), so they are skipped for the rest of this run")
    elif st == 200:
        POLLS_REFUSED = 0
    return st, j


def read_db(fp):
    """A saved file, {} when there is none yet. A file that is there but cannot be read raises: it must not be replaced by an empty one."""
    return json.loads(fp.read_text()) if fp.exists() else {}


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
    if w.startswith("recep"):
        return "Receptions"
    if "total yard" in w or ("rush" in w and "rec" in w):
        return "Rush+Rec yards"
    if "rush" in w:
        return "Rushing yards"
    if "receiv" in w:
        return "Receiving yards"
    if "pass" in w:
        return "Passing yards"
    if w.startswith("shot"):
        return "Shots on goal"
    if w.startswith("goal"):
        return "Goals"
    return w.title() or "Stat"


STAT_WORDS = re.compile(r"(\d+)\s*\+\s*(points?|pts|rebounds?|reb|assists?|ast|3-?pointers?|three-?pointers?|threes|3s|"
                        r"receptions?|total yards|rushing yards|receiving yards|passing yards|shots(?: on goal)?|goals?)\b", re.I)


def poll_stat(post):
    """(stat, threshold) of a player poll. Basketball polls carry them as fields; football and hockey
    polls only say it in words: "Player to get 3+ receptions", "Player to score a TD in this game"."""
    info = post.get("additionalInfo") or {}
    if info.get("isOverUnder"):      # one player's over / under (a bet on a line), not a pick-a-player poll
        return None, None
    if info.get("stat"):
        try:
            return stat_of(info.get("stat")), int(float(info.get("threshold")))
        except (TypeError, ValueError):
            return stat_of(info.get("stat")), None
    tx = " ".join("".join(c.get("text") or "" for c in n.get("children") or [])
                  for n in ((post.get("content") or {}).get("nodes") or []))
    hd = str(post.get("header") or "")
    m = STAT_WORDS.search(tx)
    if m:
        return stat_of(m.group(2)), int(m.group(1))
    if re.search(r"\b(TD|touchdown)", tx + " " + hd, re.I):
        return "Anytime TD", 1
    if re.search(r"\bgoal\b", tx + " " + hd, re.I):
        return "Anytime goal", 1
    return None, None


def harvest(games, now):
    """After tip-off Real shows how many picked each player in a player poll. Save each player's place."""
    fp = DATA / f"placements{SUF}.json"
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
        if polls_off():
            break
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
            stat, k = poll_stat(post)
            if not stat:
                continue
            rows = []
            pj = None
            _, res = poll_get(f"{REAL_M}/polls/{pid}/results")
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
                _, pj = poll_get(f"{REAL_M}/polls/{pid}")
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
        (DATA / f"probe{SUF}.json" if SPORT != "nba" else DATA / "nba_probe.json").write_text(json.dumps(probe, indent=1))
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
        if polls_off():
            break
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
            _, pj = poll_get(f"{REAL_M}/polls/{pid}")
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


ESPN = "https://site.api.espn.com/apis/site/v2/sports/" + {
    "nba": "basketball/nba", "nfl": "football/nfl", "ncaaf": "football/college-football", "nhl": "hockey/nhl"}[SPORT]
BOX = DATA / ("nba_box_n.json" if SPORT == "nba" else f"box{SUF}.json")


def box_rows(sj):
    """ESPN summary -> {player key: stats} with the fields the page grades on."""
    players = {}
    for team in ((sj or {}).get("boxscore") or {}).get("players") or []:
        for grp in team.get("statistics") or []:
            gname = str(grp.get("name") or "").lower()
            labels = [str(x).upper() for x in grp.get("labels") or []]
            for a in grp.get("athletes") or []:
                nm = (a.get("athlete") or {}).get("displayName")
                st = a.get("stats") or []
                if not nm or len(st) < len(labels) or not labels:
                    continue
                row = dict(zip(labels, st))

                def iv(k):
                    m = re.match(r"-?\d+", str(row.get(k, "0")).strip())   # "5-11" is 5, "-3" (yards lost) is -3
                    return int(m.group()) if m else 0
                p = players.setdefault(pkey(nm), {})
                if SPORT == "nba":
                    p.update({"pts": iv("PTS"), "reb": iv("REB"), "ast": iv("AST"), "tpm": iv("3PT")})
                elif SPORT == "nhl":
                    if gname in ("forwards", "defenses", "skaters"):
                        g_, a_ = iv("G"), iv("A")
                        p.update({"g": g_, "a": a_, "pts": g_ + a_, "sog": iv("S")})
                else:      # football: each stat group has its own table
                    for f in ("rec", "ryd", "cyd", "pyd", "td"):
                        p.setdefault(f, 0)
                    if gname == "passing":
                        p["pyd"] = iv("YDS")
                    elif gname == "rushing":
                        p["ryd"] = iv("YDS")
                        p["td"] += iv("TD")
                    elif gname == "receiving":
                        p["rec"] = iv("REC")
                        p["cyd"] = iv("YDS")
                        p["td"] += iv("TD")
                    elif gname in ("kickreturns", "puntreturns"):
                        p["td"] += iv("TD")
    return {k: v for k, v in players.items() if v}


def norm_team(n):
    n = re.sub(r"\bst\.?$", "state", (n or "").lower().strip())
    return re.sub(r"[^a-z0-9]", "", n)


def side_match(side, t):
    """Real names a team by nickname (NHL), school (CFB), full name (NBA, NFL) or only its code. ESPN has all of them."""
    mine = {norm_team(side.get("name")), norm_team(side.get("abbr"))} - {""}
    full = norm_team(t.get("displayName"))
    theirs = {full, norm_team(t.get("location")), norm_team(t.get("name")), norm_team(t.get("shortDisplayName")),
              norm_team(t.get("abbreviation"))} - {""}
    return bool(mine & theirs) or any(len(m) >= 5 and (full.startswith(m) or full.endswith(m)) for m in mine)


def espn_box(games, now):
    """Final box scores from ESPN, so History can tell whether each player pick hit.
    Real's game is matched to ESPN's by the two team names and the date."""
    fp = BOX
    db = read_db(fp)
    bg = db.setdefault("games", {})
    # finished games whose box score was never found (an ESPN outage, or a game added late): a few more tries each
    tries = db.setdefault("tries", {})
    here = {g["id"] for g in games}
    hist = read_db(DATA / f"history{SUF}.json").get("games", {})
    late = [i for i in list(hist)[-200:] if i not in bg and i not in here and tries.get(i, 0) < 3][:10]
    for gid in late:
        st, j = feed(gid)
        time.sleep(PAUSE)
        if st in (200, 404):
            tries[gid] = tries.get(gid, 0) + 1
        g = parse(j) if st == 200 else None
        if g:
            games = games + [g]
    for i in list(tries):
        if i in bg or i not in hist:
            del tries[i]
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
                extra = "&groups=80&limit=300" if SPORT == "ncaaf" else ""     # every FBS game, not just the ranked ones
                _, sj = jget(f"{ESPN}/scoreboard?dates={day}{extra}")
                scoreboards[day] = sj or {}
                time.sleep(PAUSE)
            for e in scoreboards[day].get("events") or []:
                cs = (e.get("competitions") or [{}])[0].get("competitors") or []
                if all(any(side_match(g[s], c.get("team") or {}) for c in cs) for s in ("home", "away")):
                    ev = e
                    break
            if ev:
                break
        if not ev:
            missing += 1
            continue
        _, sj = jget(f"{ESPN}/summary?event={ev['id']}")
        time.sleep(PAUSE)
        players = box_rows(sj)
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
    # id blocks added since the state file was saved are walked too, first
    known = {b[0] for b in state["blocks"]}
    state["blocks"] = [list(b) for b in BLOCKS if b[0] not in known] + state["blocks"]
    starts = {b[0] for b in state["blocks"]}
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
                if cur > blk[1] - 100 and blk[1] + 1 not in starts:   # a block that runs into the next one stays as it is
                    blk[1] += 200
            cur += 1
            time.sleep(PAUSE)
        state["cursor"][k] = cur
    # a walk that has reached the end of its range starts again near the newest game, so tomorrow's games are found
    if state["seen"]:
        newest = max(int(i) for i in state["seen"])
        for blk in state["blocks"]:
            if state["cursor"].get(str(blk[0]), blk[0]) > blk[1] and blk[1] + 1 not in starts and newest + 1 <= blk[1] + 200:
                state["cursor"][str(blk[0])] = max(blk[0], newest - 40)
                blk[1] = max(blk[1], newest + 200)
    old = {}
    try:
        old = {g["id"]: g for g in read_db(DATA / f"schedule{SUF}.json").get("games", [])}
    except Exception:
        pass
    games, answered, asked = [], 0, 0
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
        asked += 1
        answered += st in (200, 404)
        if g:
            state["seen"][gid] = g["start"]
            games.append(g)
        elif st != 404 and gid in old:   # no answer this time: keep the game as it was instead of dropping it
            games.append(old[gid])
        time.sleep(PAUSE)
    if asked and not answered:
        sys.exit(f"Real did not answer for any of {asked} games. The files were left as they are.")
    games.sort(key=lambda g: g["start"])
    STATE.write_text(json.dumps(state, separators=(",", ":")))
    (DATA / f"schedule{SUF}.json").write_text(json.dumps({"updated": now.isoformat(), "games": games}, separators=(",", ":")))
    # final scores for the History tab
    hp = DATA / f"history{SUF}.json"
    hist = read_db(hp)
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
