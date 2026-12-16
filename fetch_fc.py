"""Finds upcoming soccer matches on Real without needing anyone's login.

Real's match list needs a signed-in app, but each match's own page feed is public.
Match ids are plain numbers, so this walks the id ranges slowly (a few hundred per run),
remembers each id's kickoff time, and then only refreshes matches in the next few days.
Writes data/fc_games.json, which the site reads in FC mode.
"""
import datetime
import json
import pathlib
import sys
import time
import urllib.request
import urllib.error

DATA = pathlib.Path("data")
OUT = DATA / "fc_games.json"
UA = {"User-Agent": "personal-hoops-picks/1.0 (a few requests per day)"}
FEED = "https://web.realapp.com/games/{}/sport/soccer/feed?version=2&view=recent&viewFrame=default"
BLOCKS = [[60000, 62500], [100000000, 100001500]]   # id ranges where soccer matches were seen
PER_RUN = 500        # unscanned ids to try per run
PAUSE = 0.15


def feed(gid):
    """Returns (status, json or None). 404 and similar mean the id is not a match."""
    try:
        req = urllib.request.Request(FEED.format(gid), headers=UA)
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, None
    except Exception:
        return 0, None


def parse(j):
    g = (j or {}).get("game")
    if not g or not g.get("dateTime") or not g.get("homeTeam") or not g.get("awayTeam"):
        return None
    ou = g.get("overUnder")
    try:
        ou = float(ou) if ou is not None else None
    except ValueError:
        ou = None
    st = g.get("status")
    if isinstance(st, dict):
        st = st.get("name") or st.get("type")
    return {
        "id": str(g.get("id")),
        "conf": str(g.get("conference") or g["homeTeam"].get("conference") or "?").upper(),
        "h": g["homeTeam"].get("name"), "a": g["awayTeam"].get("name"),
        "hk": g.get("homeTeamKey") or g["homeTeam"].get("key"),
        "ak": g.get("awayTeamKey") or g["awayTeam"].get("key"),
        "dt": g["dateTime"], "st": st, "ou": ou,
        "ml": [g.get("homeMoneyline"), g.get("drawMoneyline"), g.get("awayMoneyline")],
        "hs": g.get("homeTeamScore"), "as": g.get("awayTeamScore"),
    }


def when(s):
    return datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))


def pkey(n):
    import re
    import unicodedata
    n = unicodedata.normalize("NFKD", str(n or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z]", "", n)


def jget(url):
    """GET json without any login; None when refused."""
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
            time.sleep(PAUSE)
            return json.load(r)
    except Exception:
        return None


def harvest(state, now):
    """After kickoff Real may show how many votes each player got in the anytime goal / assist polls.
    Save each player's place, so the site can project where he usually lands."""
    fp = DATA / "placements_f.json"
    try:
        db = json.loads(fp.read_text()) if fp.exists() else {}
    except Exception:
        db = {}
    polls, players = db.setdefault("polls", {}), db.setdefault("players", {})
    new = tried = denied = 0
    for gid, g in state["games"].items():
        try:
            d = when(g["dt"])
        except Exception:
            continue
        age = (now - d).total_seconds()
        if age < 0 or age > 30 * 3600:
            continue
        tried += 1
        st, j = feed(gid)
        time.sleep(PAUSE)
        if st != 200 or not j:
            continue
        for post in j.get("posts") or []:
            info = post.get("additionalInfo") or {}
            pid = info.get("pollId")
            if info.get("type") != "player" or not pid or str(pid) in polls:
                continue
            kind = "Assist" if "assist" in (str(info.get("playType", "")) + " " + str(post.get("header", ""))).lower() else "Goal"
            rows = []     # (name, rank, teamId)
            res = jget(f"https://mobileweb.realapp.com/polls/{pid}/results")
            if res is None:
                res = jget(f"https://web.realapp.com/polls/{pid}/results")
            for row in (res or {}).get("results") or []:
                pl = row.get("player") or {}
                try:
                    rank = int(row.get("rank"))
                except (TypeError, ValueError):
                    continue
                name = row.get("label") or ((pl.get("firstName") or "") + " " + (pl.get("lastName") or "")).strip()
                if name:
                    rows.append((name, rank, pl.get("teamId")))
            if not rows:       # results not open yet: once the poll locks, its options carry how many picked each player
                pj = jget(f"https://mobileweb.realapp.com/polls/{pid}")
                opts = [o for o in ((pj or {}).get("poll") or {}).get("options") or [] if isinstance(o.get("count"), (int, float))]
                opts.sort(key=lambda o: -o["count"])
                for i, o in enumerate(opts):
                    nm = o.get("label") or ""
                    if not nm:
                        pl = o.get("player") or {}
                        nm = ((pl.get("firstName") or "") + " " + (pl.get("lastName") or "")).strip()
                    if nm:
                        rows.append((nm, i + 1, (o.get("player") or {}).get("teamId")))
            if not rows:
                denied += 1
                continue
            placed = {}
            for name, rank, tid in rows:
                key = pkey(name)
                if not key:
                    continue
                rec = players.setdefault(key, {"name": name, "r": {}})
                rec["tid"] = tid
                rec["r"][kind] = (rec["r"].get(kind, []) + [rank])[-20:]
                placed[key] = rank
            if placed:
                polls[str(pid)] = {"gid": gid, "stat": kind, "r": {k: v for k, v in placed.items() if v <= 25}}
                new += 1
    if len(polls) > 2500:
        for old in list(polls)[:len(polls) - 2500]:
            del polls[old]
    db["updated"] = now.isoformat()
    fp.write_text(json.dumps(db, separators=(",", ":")))
    print(f"PLACEMENTS matches checked {tried}, new polls {new}, results refused {denied}, players {len(players)}")


# ---------------------------------------------------------------- FotMob: lineups and player rates
FM = "https://www.fotmob.com/api/data"


def fm_get(url):
    try:
        req = urllib.request.Request(url, headers={**UA, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, None
    except Exception:
        return 0, None


def norm(n):
    import re
    import unicodedata
    n = unicodedata.normalize("NFKD", str(n or "")).encode("ascii", "ignore").decode().lower()
    n = re.sub(r"\b(fc|cf|afc|ac|as|sc|ssc|us|rc|rcd|ud|sv|vfl|vfb|fsv|1\.|ca|club|de|the)\b", " ", n)
    return re.sub(r"[^a-z0-9 ]", " ", n).split()


GENERIC = {"united", "city", "town", "albion", "hotspur", "real", "club", "athletic", "sporting", "rovers", "wanderers", "county"}


def same_team(a, b):
    x, y = norm(a), norm(b)
    if not x or not y:
        return False
    if " ".join(x) == " ".join(y):
        return True
    kx = [t for t in x if t not in GENERIC] or x
    ky = [t for t in y if t not in GENERIC] or y
    for t in kx:
        for u in ky:
            if t == u and len(t) >= 3:
                return True
            if len(t) >= 3 and len(u) >= 5 and u.startswith(t):
                return True
            if len(u) >= 3 and len(t) >= 5 and t.startswith(u):
                return True
    return False


def walk_matches(o, out):
    """FotMob's match lists have changed shape before, so collect anything that looks like a match."""
    if isinstance(o, dict):
        h, a = o.get("home"), o.get("away")
        if isinstance(h, dict) and isinstance(a, dict) and h.get("name") and a.get("name"):
            t = o.get("utcTime") or (o.get("status") or {}).get("utcTime")
            if t and o.get("id") is not None:
                out.append({"id": str(o["id"]), "h": h["name"], "a": a["name"], "t": t})
        for v in o.values():
            walk_matches(v, out)
    elif isinstance(o, list):
        for v in o:
            walk_matches(v, out)


def fm_day(day):
    st, j = fm_get(f"{FM}/matches?date={day:%Y%m%d}&timezone=UTC&ccode3=USA")
    out = []
    if st == 200 and j:
        walk_matches(j, out)
    return st, out


def lineup_info(j):
    """Starters (or predicted starters) with season goals/assists, who is out, and goals/assists so far."""
    c = (j or {}).get("content") or {}
    lu = c.get("lineup") or {}
    res = {"type": lu.get("lineupType"), "p": [], "out": [], "gp": [None, None]}
    ts = (c.get("matchFacts") or {}).get("topScorers") or {}
    for i, k in enumerate(("homePlayer", "awayPlayer")):
        try:
            res["gp"][i] = ts[k]["stats"]["gamesPlayed"]
        except Exception:
            pass
    for i, side in enumerate(("homeTeam", "awayTeam")):
        t = lu.get(side) or {}
        for pl in t.get("starters") or []:
            perf = pl.get("performance") or {}
            res["p"].append({"n": pl.get("name"), "t": "HA"[i], "g": perf.get("seasonGoals", 0), "a": perf.get("seasonAssists", 0),
                             "pos": pl.get("usualPlayingPositionId")})
        for pl in t.get("unavailable") or []:
            res["out"].append({"n": pl.get("name"), "t": "HA"[i], "why": (pl.get("unavailability") or {}).get("expectedReturn")})
    ev = ((c.get("matchFacts") or {}).get("events") or {}).get("events") or []
    goals = []
    for e in ev:
        if not isinstance(e, dict) or str(e.get("type", "")).lower() != "goal":
            continue
        if str(e.get("goalDescription", "")).lower().startswith("own") or e.get("ownGoal"):
            continue
        pl = e.get("player") or {}
        nm = pl.get("name") or e.get("nameStr") or e.get("fullName")
        asst = e.get("assistStr") or e.get("assistInput") or ""
        asst = str(asst).replace("assist by", "").replace("Assist by", "").strip() or None
        goals.append({"n": nm, "a": asst})
    res["goals"] = goals
    return res


def fotmob(state, now):
    games = state["games"]
    day_cache = {}
    n_join = n_detail = 0
    for gid, g in games.items():
        try:
            d = when(g["dt"])
        except Exception:
            continue
        if not (now - datetime.timedelta(hours=8) <= d <= now + datetime.timedelta(hours=30)):
            continue
        if not g.get("fm"):
            day = d.date()
            if day not in day_cache:
                st, ms = fm_day(day)
                day_cache[day] = ms
                print(f"FOTMOB schedule {day}: status {st}, {len(ms)} matches")
                if st in (401, 403):
                    print("FotMob refuses automatic requests; lineups come from the page's helper script instead.")
                    return
                time.sleep(PAUSE)
            for m in day_cache[day]:
                try:
                    if abs((when(m["t"]) - d).total_seconds()) <= 1200 and same_team(g["h"], m["h"]) and same_team(g["a"], m["a"]):
                        g["fm"] = m["id"]
                        n_join += 1
                        break
                except Exception:
                    pass
        if g.get("fm"):
            st, j = fm_get(f"{FM}/matchDetails?matchId={g['fm']}")
            time.sleep(PAUSE)
            if st == 200 and j:
                g["lu"] = lineup_info(j)
                n_detail += 1
            else:
                g["lu_status"] = st
    print(f"FOTMOB joined {n_join} new matches, lineups loaded {n_detail}")


def main():
    DATA.mkdir(exist_ok=True)
    state = {"cursor": {}, "seen": {}, "games": {}, "blocks": BLOCKS}
    if OUT.exists():
        try:
            state.update(json.loads(OUT.read_text()))
        except Exception:
            pass
    blocks = state["blocks"]
    now = datetime.datetime.now(datetime.timezone.utc)
    lo, hi = now - datetime.timedelta(days=2), now + datetime.timedelta(days=3)
    blocked = 0
    # 1) walk new ids
    todo = []
    for a, b in blocks:
        k = str(a)
        cur = state["cursor"].get(k, a)
        todo.append((k, cur, b))
    n = 0
    for k, cur, b in todo:
        while cur <= b and n < PER_RUN:
            st, j = feed(cur)
            n += 1
            if st in (401, 403, 429, 0):
                blocked += 1
                if blocked >= 8:
                    print("Real is refusing these requests; stopping the walk.")
                    n = PER_RUN
                    break
                time.sleep(2)
                continue          # try the same id again later
            g = parse(j) if st == 200 else None
            if g:
                state["seen"][g["id"]] = g["dt"]
                if cur > b - 150:         # matches near the end of the range: extend it
                    for blk in blocks:
                        if str(blk[0]) == k:
                            blk[1] = b = b + 300
            cur += 1
            time.sleep(PAUSE)
        state["cursor"][k] = cur
    # 2) refresh the matches kicking off soon (or just finished)
    state["games"] = {}
    for gid, dt in list(state["seen"].items()):
        try:
            d = when(dt)
        except Exception:
            continue
        if d < now - datetime.timedelta(days=10):
            del state["seen"][gid]
            continue
        if not (lo <= d <= hi):
            continue
        st, j = feed(gid)
        g = parse(j) if st == 200 else None
        if g:
            state["seen"][gid] = g["dt"]
            state["games"][gid] = g
        time.sleep(PAUSE)
    try:
        fotmob(state, now)
    except Exception as e:
        print("fotmob failed:", e)
    try:
        harvest(state, now)
    except Exception as e:
        print("harvest failed:", e)
    state["updated"] = now.isoformat()
    state["blocked"] = blocked
    OUT.write_text(json.dumps(state, separators=(",", ":")))
    print(f"walked {n} ids, {len(state['seen'])} known matches, {len(state['games'])} in the next 3 days, blocked {blocked}")


if __name__ == "__main__":
    sys.exit(main())
