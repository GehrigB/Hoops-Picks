"""Download Bart Torvik team data once a day and save the raw files.

Phase 1: just grab the data and keep it, so we can see its real format.
Run by the GitHub Action in .github/workflows/update.yml.
"""
import datetime
import pathlib
import sys
import urllib.request

today = datetime.date.today()
# College basketball seasons are named by the year they end in (2026-27 = 2027).
season = today.year + 1 if today.month >= 11 else today.year

# Candidate downloads. Torvik's exact endpoints are unverified, so we try several
# and keep whichever respond. Check the Action log to see which worked.
CANDIDATES = {
    f"team_results_{season}.csv": f"https://barttorvik.com/{season}_team_results.csv",
    f"trank_{season}.json": f"https://barttorvik.com/trank.php?year={season}&json=1",
}

out = pathlib.Path("data")
out.mkdir(exist_ok=True)
ok = 0
for name, url in CANDIDATES.items():
    try:
        req = urllib.request.Request(
            url, headers={"User-Agent": "personal-hoops-picks/1.0 (daily, single request)"}
        )
        with urllib.request.urlopen(req, timeout=60) as r:
            body = r.read()
        if len(body) < 500:
            print(f"SKIP {name}: only {len(body)} bytes")
            continue
        (out / name).write_bytes(body)
        print(f"OK   {name}: {len(body)} bytes from {url}")
        ok += 1
    except Exception as e:
        print(f"FAIL {name}: {e}")

(out / "last_updated.txt").write_text(datetime.datetime.utcnow().isoformat() + "Z\n")
if ok == 0:
    sys.exit("No downloads worked. See the log above.")
