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
    return re.sub(r"[^a-z]", "", str(n or "").lower())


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
        if age < 0 or age > 8 * 3600:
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
            kind = "Assist" if "assist" in str(info.get("playType", "")).lower() else "Goal"
            try:
                req = urllib.request.Request(f"https://web.realapp.com/polls/{pid}/results", headers=UA)
                with urllib.request.urlopen(req, timeout=30) as r:
                    res = json.load(r)
            except urllib.error.HTTPError as e:
                denied += 1
                continue
            except Exception:
                continue
            time.sleep(PAUSE)
            placed = {}
            for row in (res or {}).get("results") or []:
                pl = row.get("player")
                try:
                    rank = int(row.get("rank"))
                except (TypeError, ValueError):
                    continue
                if not pl:
                    continue
                name = row.get("label") or ((pl.get("firstName") or "") + " " + (pl.get("lastName") or "")).strip()
                key = pkey(name)
                if not key:
                    continue
                rec = players.setdefault(key, {"name": name, "r": {}})
                rec["tid"] = pl.get("teamId")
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
        harvest(state, now)
    except Exception as e:
        print("harvest failed:", e)
    state["updated"] = now.isoformat()
    state["blocked"] = blocked
    OUT.write_text(json.dumps(state, separators=(",", ":")))
    print(f"walked {n} ids, {len(state['seen'])} known matches, {len(state['games'])} in the next 3 days, blocked {blocked}")


if __name__ == "__main__":
    sys.exit(main())
