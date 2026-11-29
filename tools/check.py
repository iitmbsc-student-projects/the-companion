#!/usr/bin/env python3
"""Regression and link checker for The Companion.

Run from anywhere:   python3 tools/check.py            (fast, offline: safe to run before every commit)
                     python3 tools/check.py --external (also tests every outside URL; needs internet)

Exit code is 0 when nothing is broken, 1 when there are errors, so it can gate a commit or a CI run.

Offline checks
  1. Every data/*.json and data/courses/*.json parses; course files have the fields the templates need.
  2. Every page (root *.html and courses/*.html) is well formed enough to read, has a <title>, and
     has no duplicate element ids.
  3. Every local link, stylesheet, script, image and favicon points at a file that exists, and a
     #fragment points at an id that exists in the target page (JS-routed hashes are skipped).
  4. The ?v= cache stamp on each asset matches the file, so browsers never mix new pages with old CSS/JS.
  5. courses/ matches data/courses/: one page per data file, and no page without data.
  6. Course pages have the structure the scripts depend on (ids the JS looks up).
  7. Every course in data/courses is reachable from courses.html; every lecture has a title and a
     video id or a slide link; YouTube ids look like YouTube ids.

External checks (--external)
  Every http(s) URL found in pages and data is requested. 404/410/DNS failures are errors.
  401/403/429/999 and timeouts are warnings only (sites often block scripts, and IITM/Discourse links
  need a login), so a warning means "check by hand", not "broken".
"""
import argparse
import concurrent.futures as cf
import glob
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))

errors = []
warnings = []


def err(where, msg):
    errors.append(f"{where}: {msg}")


def warn(where, msg):
    warnings.append(f"{where}: {msg}")


def rel(path):
    return os.path.relpath(path, ROOT).replace(os.sep, "/")


# ---------------------------------------------------------------- HTML parsing

class Page(HTMLParser):
    """Collects what the checks need: links, ids, title."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.refs = []      # (tag, attr, value)
        self.ids = []
        self.title = ""
        self._in_title = False
        self._skip = 0      # inside <script>/<style>: not markup

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("script", "style"):
            self._skip += 1
        if tag == "title":
            self._in_title = True
        if a.get("id"):
            self.ids.append(a["id"])
        if tag == "a" and a.get("href"):
            self.refs.append((tag, "href", a["href"]))
        elif tag == "link" and a.get("href"):
            # preconnect / dns-prefetch point at a bare site address, not a page, so they are not links to test
            if a.get("rel", "") not in ("preconnect", "dns-prefetch"):
                self.refs.append((tag, "href", a["href"]))
        elif tag in ("script", "img", "source", "iframe") and a.get("src"):
            self.refs.append((tag, "src", a["src"]))

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self._skip:
            self._skip -= 1
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._in_title:
            self.title += data


def parse(path):
    p = Page()
    text = open(path, encoding="utf-8").read()
    p.feed(text)
    return p, text


# ---------------------------------------------------------------- 1. JSON

def check_json():
    files = sorted(glob.glob(os.path.join(ROOT, "data", "*.json")) +
                   glob.glob(os.path.join(ROOT, "data", "courses", "*.json")))
    data = {}
    for f in files:
        try:
            data[f] = json.load(open(f, encoding="utf-8"))
        except Exception as e:  # noqa: BLE001
            err(rel(f), f"invalid JSON ({e})")
    return data


COURSE_FIELDS = ("stem", "code", "kind", "title", "program")
YT_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


def check_course_data(data):
    stems = []
    for f, d in data.items():
        if os.sep + "courses" + os.sep not in f:
            continue
        w = rel(f)
        stem = os.path.splitext(os.path.basename(f))[0]
        stems.append(stem)
        for k in COURSE_FIELDS:
            if not d.get(k):
                err(w, f"missing field '{k}'")
        if d.get("stem") and d["stem"] != stem:
            err(w, f"'stem' is {d['stem']!r} but file is {stem}.json")
        if d.get("kind") == "lecture":
            for wk in d.get("weeks_data", []):
                for it in wk.get("items", []):
                    label = f"{wk.get('w')} / {it.get('n')}"
                    if not it.get("t"):
                        err(w, f"lecture {label} has no title")
                    n = str(it.get("n", ""))
                    if re.search(r"\.\d{6,}", n):
                        err(w, f"lecture number {n!r} looks like a float rounding error")
                    v = it.get("v")
                    if v and not YT_ID.match(v):
                        err(w, f"lecture {label}: video id {v!r} is not a YouTube id")
                    if it.get("s") and not str(it["s"]).startswith("http"):
                        err(w, f"lecture {label}: slide link {it['s']!r} is not a URL")
    return stems


# ---------------------------------------------------------------- 2-4 pages and links

SKIP_SCHEMES = ("mailto:", "tel:", "javascript:", "data:", "blob:", "whatsapp:")
# Hashes that JavaScript routes on the course pages, not real anchors.
ROUTE_HASH = re.compile(r"^(week-|tab-|syllabus$|dashboard$|calendar|lec)")
ASSET_STAMP = re.compile(r"assets/[\w.-]+\.(?:css|js)\?v=([0-9a-f]+)")


def page_files():
    pages = glob.glob(os.path.join(ROOT, "*.html")) + glob.glob(os.path.join(ROOT, "courses", "*.html"))
    # Google Search Console verification files (google<id>.html) are plain text, not pages
    return sorted(p for p in pages if not re.match(r"google[0-9a-f]+\.html$", os.path.basename(p)))


def check_pages():
    pages = {}
    for f in page_files():
        try:
            pages[f] = parse(f)
        except Exception as e:  # noqa: BLE001
            err(rel(f), f"cannot read page ({e})")

    external = {}   # url -> [pages]
    for f, (p, text) in pages.items():
        w = rel(f)
        base = os.path.dirname(f)
        if not p.title.strip():
            err(w, "missing <title>")
        dup = sorted({i for i in p.ids if p.ids.count(i) > 1})
        if dup:
            err(w, f"duplicate element ids: {', '.join(dup[:6])}")
        for tag, attr, val in p.refs:
            val = val.strip()
            if not val or val.startswith(SKIP_SCHEMES):
                continue
            if val.startswith("//"):
                val = "https:" + val
            if re.match(r"https?://", val):
                external.setdefault(val.split("#")[0], []).append(w)
                continue
            if "{{" in val or "${" in val:
                continue   # template placeholder inside inline JS-built markup
            path, _, frag = val.partition("#")
            path = urllib.parse.unquote(path.split("?")[0])
            if path == "":
                target = f
            else:
                target = os.path.normpath(os.path.join(base, path))
                if os.path.isdir(target):
                    target = os.path.join(target, "index.html")
                if not target.startswith(ROOT):
                    err(w, f"link leaves the site: {val}")
                    continue
                if not os.path.exists(target):
                    err(w, f"broken {tag} {attr}: {val}")
                    continue
            if frag and target.endswith(".html") and not ROUTE_HASH.match(frag) and "/" not in frag:
                tp = pages.get(target)
                if tp is None and os.path.exists(target):
                    tp = parse(target)
                if tp and frag not in tp[0].ids:
                    err(w, f"anchor #{frag} not found in {rel(target)} (link: {val})")
        # cache stamps
        for m in re.finditer(r"(assets/[\w.-]+\.(?:css|js))\?v=([0-9a-f]+)", text):
            asset, stamp = m.group(1), m.group(2)
            ap = os.path.join(ROOT, asset)
            if os.path.exists(ap):
                want = hashlib.md5(open(ap, "rb").read()).hexdigest()[:8]
                if stamp != want:
                    err(w, f"stale cache stamp on {asset} (has {stamp}, file is {want}); run tools/generate.py")
    return pages, external


# ---------------------------------------------------------------- 5-7 structure

COURSE_PAGE_IDS = ("sidebar", "lecture-nav", "panel-lecture", "lec-prev", "lec-next", "video-frame", "current-title")


def check_structure(pages, data, stems):
    page_stems = {os.path.splitext(os.path.basename(f))[0] for f in pages if os.sep + "courses" + os.sep in f}
    for s in sorted(set(stems) - page_stems):
        err(f"courses/{s}.html", "page missing for data file (run tools/generate.py)")
    for s in sorted(page_stems - set(stems)):
        err(f"courses/{s}.html", "page has no data/courses file (orphan)")

    kinds = {}
    for f, d in data.items():
        if os.sep + "courses" + os.sep in f:
            kinds[os.path.splitext(os.path.basename(f))[0]] = d.get("kind")
    for f, (p, _t) in pages.items():
        stem = os.path.splitext(os.path.basename(f))[0]
        if os.sep + "courses" + os.sep in f and kinds.get(stem) == "lecture":
            missing = [i for i in COURSE_PAGE_IDS if i not in p.ids]
            if missing:
                err(rel(f), f"course page lacks required ids: {', '.join(missing)}")

    courses_html = os.path.join(ROOT, "courses.html")
    if courses_html in pages:
        hrefs = {r[2].split("#")[0].split("?")[0] for r in pages[courses_html][0].refs}
        for s in sorted(stems):
            if f"courses/{s}.html" not in hrefs:
                warn("courses.html", f"no link to courses/{s}.html")


# ---------------------------------------------------------------- data URLs

def urls_in(obj, out):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if isinstance(v, str) and k in ("url", "by_url", "s", "link", "href") and v.startswith("http"):
                out.append(v)
            else:
                urls_in(v, out)
    elif isinstance(obj, list):
        for v in obj:
            urls_in(v, out)
    elif isinstance(obj, str):
        for m in re.finditer(r'https?://[^\s"\'<>)]+', obj):
            out.append(m.group(0).rstrip(".,;"))


def data_urls(data):
    found = {}
    for f, d in data.items():
        out = []
        urls_in(d, out)
        for u in out:
            found.setdefault(u.split("#")[0], []).append(rel(f))
    return found


# ---------------------------------------------------------------- 8. external

SOFT = {401, 403, 405, 406, 429, 451, 999}
# Sites that refuse scripts whatever the link is. They are counted in one line instead of listed.
BOT_WALLED = ("medium.com", "linkedin.com", "leetcode.com", "x.com", "twitter.com", "instagram.com", "facebook.com")


def probe(url, timeout):
    headers = {"User-Agent": "Mozilla/5.0 (compatible; CompanionLinkCheck/1.0)", "Accept": "*/*"}
    last = None
    for method in ("HEAD", "GET"):
        try:
            req = urllib.request.Request(url, headers=headers, method=method)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, ""
        except urllib.error.HTTPError as e:
            last = (e.code, "")
            if method == "HEAD" and e.code in (400, 403, 404, 405, 501):
                continue   # some servers reject HEAD; retry with GET before judging
            return e.code, ""
        except Exception as e:  # noqa: BLE001
            last = (0, type(e).__name__)
            if method == "HEAD":
                continue
    return last


# Google answers "429 too many requests" when ~550 Drive links are fetched at once, so those hosts get a
# smaller number of simultaneous requests, a short pause between them, and a retry after a rate-limit reply.
GENTLE_HOSTS = {"drive.google.com": 3, "docs.google.com": 3}


def polite_probe(url, timeout, gates):
    import threading  # noqa: F401  (gates hold threading.Semaphore objects)
    import time
    host = urllib.parse.urlparse(url).netloc.lower()
    gate = gates.get(host)
    for attempt in range(4):
        if gate:
            with gate:
                code, why = probe(url, timeout)
                time.sleep(0.25)
        else:
            code, why = probe(url, timeout)
        slow = code == 429 or (code == 0 and "imeout" in why)
        if not slow or attempt == 3:
            return code, why
        time.sleep(2 * (attempt + 1))
    return code, why


def check_external(urls, timeout, workers):
    # sign-in-only or embed-only hosts: a plain request tells us nothing
    skip_hosts = ("accounts.google.com",)
    todo = {u: w for u, w in urls.items() if urllib.parse.urlparse(u).netloc not in skip_hosts}
    code, why = probe("https://www.google.com/", timeout)
    if not 200 <= code < 400:
        warn("--external", f"skipped: no internet access from here ({why or code}); run it on a machine that is online")
        return
    print(f"checking {len(todo)} outside URLs ({workers} at a time)...", flush=True)
    walled = []
    import threading
    gates = {h: threading.Semaphore(n) for h, n in GENTLE_HOSTS.items()}
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(polite_probe, u, timeout, gates): u for u in todo}
        for fu in cf.as_completed(futs):
            u = futs[fu]
            code, why = fu.result()
            where = ", ".join(sorted(set(todo[u]))[:3])
            if 200 <= code < 400:
                continue
            host = urllib.parse.urlparse(u).netloc.lower()
            if code in SOFT and any(host == h or host.endswith("." + h) for h in BOT_WALLED):
                walled.append(u)
            elif code in SOFT:
                warn(where, f"{u} answered {code} (often a login or bot wall; check by hand)")
            elif code == 0:
                if why in ("TimeoutError", "timeout") or "Timeout" in why:
                    warn(where, f"{u} timed out")
                else:
                    err(where, f"{u} unreachable ({why})")
            else:
                err(where, f"{u} answered {code}")
    if walled:
        warn("--external", f"{len(walled)} link(s) on Medium/LinkedIn/LeetCode and similar sites refuse scripts, "
                           "so they cannot be tested; open a few by hand now and then")


# ---------------------------------------------------------------- main

class Tee:
    """Send everything printed to the screen into a report file as well."""

    def __init__(self, stream, fh):
        self.stream, self.fh = stream, fh

    def write(self, text):
        self.stream.write(text)
        self.fh.write(text)

    def flush(self):
        self.stream.flush()
        self.fh.flush()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--external", action="store_true", help="also request every outside URL")
    ap.add_argument("--timeout", type=float, default=12)
    ap.add_argument("--workers", type=int, default=16)
    ap.add_argument("-q", "--quiet", action="store_true", help="hide warnings")
    a = ap.parse_args()

    # Keep the last report of each kind in reports/ (ignored by git) so results can be looked at afterwards.
    os.makedirs(os.path.join(ROOT, "reports"), exist_ok=True)
    report = os.path.join(ROOT, "reports", "external-latest.txt" if a.external else "check-latest.txt")
    fh = open(report, "w", encoding="utf-8")
    sys.stdout = Tee(sys.__stdout__, fh)
    import datetime
    print(f"The Companion check, {datetime.datetime.now():%Y-%m-%d %H:%M}"
          + (" (with outside links)" if a.external else ""))

    data = check_json()
    stems = check_course_data(data)
    pages, ext = check_pages()
    check_structure(pages, data, stems)

    if a.external:
        merged = dict(ext)
        for u, w in data_urls(data).items():
            merged.setdefault(u, []).extend(w)
        check_external(merged, a.timeout, a.workers)

    print(f"checked {len(pages)} pages, {len(data)} data files, {len(stems)} courses"
          + (", outside links included" if a.external else ", offline"))
    if warnings and not a.quiet:
        print(f"\n{len(warnings)} warning(s):")
        for m in sorted(warnings):
            print("  ! " + m)
    if errors:
        print(f"\n{len(errors)} ERROR(S):")
        for m in sorted(errors):
            print("  x " + m)
        print("\nFAIL")
        print(f"(report saved to {rel(report)})")
        return 1
    print("\nPASS")
    print(f"(report saved to {rel(report)})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
