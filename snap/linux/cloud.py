"""Public SoundCloud metadata. Authenticated requests stay inside WebKit."""
import html
import json
import re
from urllib.parse import urlsplit, urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request

SITE = "https://soundcloud.com"
HOSTS = {"soundcloud.com", "www.soundcloud.com", "secure.soundcloud.com", "auth.soundcloud.com"}


def allowed(url, hosts=HOSTS):
    target = urlsplit(url)
    return target.scheme == 'https' and target.netloc.lower() in hosts


def cover(url):
    if isinstance(url, str) and len(url) <= 1024 and re.fullmatch(r"https://[\w.-]+\.sndcdn\.com/[^\s]+", url):
        return url
    return ""


def profile(data):
    handle = data["handle"]
    if not re.fullmatch(r"[\w-]{1,100}", handle, re.ASCII):
        raise ValueError("Invalid profile")
    if handle in "you discover stream upload search settings messages notifications signin logout feed".split():
        raise ValueError("Invalid profile")
    tracks = []
    for row in data.get("tracks", [])[:5000]:
        path = row.get("path", "")
        if not re.fullmatch(r"/[^/\\?#\s][^\\?#\s]{0,548}", path) or ".." in path or path.startswith("/you/"):
            continue
        kind = row.get("kind")
        if kind not in ("set", "album", "artist", "page", "station", "mix"):
            if path.count("/") != 2:
                continue
            kind = "track"
        if not row.get("title") or len(row["title"]) > 800:
            continue
        tracks.append(dict(id=SITE + path, title=row["title"], artist=row.get("artist") or path.split("/")[1],
                           kind=kind, art=cover(row.get("art")), seconds=row.get("seconds", 0),
                           section=row.get("section", ""), album=row.get("album", ""), plays=row.get("plays", "")))
    return dict(handle=handle, name=data.get("name", "")[:120], avatar=cover(data.get("avatar")),
                tracks=tracks, followers=data.get("followers", ""), complete=bool(data.get("complete")),
                empty=bool(data.get("empty")))


class Redirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if allowed(newurl, {"soundcloud.com", "m.soundcloud.com", "www.soundcloud.com"}):
            return super().redirect_request(req, fp, code, msg, headers, newurl)


def read(url):
    req = Request(url, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 Safari/605.1.15"})
    with build_opener(Redirect).open(req, timeout=12) as res:
        return res.read(6000000).decode("utf-8", "replace")


def field(text, start, end='"'):
    return html.unescape(text.partition(start)[2].partition(end)[0])


def search(page):
    items = []
    for block in page.split('data-testid="cell-entity"')[1:]:
        head, _, link = block.partition('data-testid="cell-entity-link"')
        path = field(link, 'href="')
        title = field(head, 'aria-label="')
        if not title or not re.fullmatch(r"/[^/\\?#]+/[^/\\?#]+", path):
            continue
        user = field(block.partition("Information_CellSubtitle__")[2], '">', '<')
        seconds = 0
        duration = re.search(r'Metadata_MetadataLabel__[^"]*">(\d+(?::\d+)+)<', block)
        if duration:
            for part in duration[1].split(":"):
                seconds = seconds * 60 + int(part)
        items.append(dict(id=SITE + path, title=title, artist=user or path.split("/")[1],
                          seconds=seconds, art=cover(field(block, 'src="'))))
    return items[:60]


def items(page, sets=False):
    results = []
    for row in re.split(r'<h2(?: itemprop="name")?><a (?:itemprop="url" )?href="', page)[1:]:
        path, _, rest = row.partition('">')
        if not path.startswith("/") or path.startswith("//") or ("/sets/" in path) != sets:
            continue
        if not sets and (path.count("/") != 2 or path.split("/")[-1] in
                         "comments followers following popular-tracks tracks reposts likes sets albums".split()):
            continue
        title = html.unescape(rest.partition("</a>")[0])
        if title and title.lower() != "latest comments":
            artist = field(rest.partition("by <a ")[2], '">', '</a>')
            results.append(dict(id=SITE + path, title=title, artist=artist or path.split("/")[1], seconds=0))
    return results[:200]


def metadata(op, args):
    if op == "lyrics":
        title, artist = args["title"], args["artist"]
        params = dict(q=title) if args.get("broad") else dict(track_name=title, artist_name=artist)
        rows = json.loads(read("https://lrclib.net/api/search?" + urlencode(params)))
        best, cost = None, float("inf")
        for row in rows:
            if args.get("broad") and artist.casefold() not in row["artistName"].casefold():
                continue
            delta = abs((row.get("duration") or 0) - args["seconds"]) if args.get("seconds") else 0
            score = delta + (0 if row.get("syncedLyrics") else 5)
            if delta < 12 and score < cost:
                cost = score
                best = dict(plain=row.get("plainLyrics"), synced=row.get("syncedLyrics"),
                            instrumental=row.get("instrumental"))
        return best
    url = args.get("url", "")
    if op == "search":
        url = args["q"].strip()
        if not url.startswith("https://"):
            query = urlencode({"q": url}).replace("+", "%20")
            try:
                rows = search(read("https://m.soundcloud.com/search/sounds?" + query))
            except OSError:
                rows = []
            return rows or items(read(SITE + "/search/sounds?" + query))[:24]
    if op == "publicProfile":
        handle = args["handle"].removeprefix(SITE + "/").strip("@/")
        if not re.fullmatch(r"[\w-]{1,100}", handle, re.ASCII):
            raise ValueError("Invalid handle")
        url = SITE + "/" + handle
    if not allowed(url, {"soundcloud.com", "www.soundcloud.com"}):
        raise ValueError("Invalid URL")
    page = read(url)
    def prop(name):
        return field(page, 'property="' + name + '" content="')
    if op == "playCount":
        return int(prop("soundcloud:play_count") or 0)
    if op == "publicItems" or (op == "search" and "/sets/" in url):
        return items(page, args.get("sets", False))
    if op == "publicProfile" and prop("og:type") == "music.musician":
        return dict(id="public:" + handle, name=prop("og:title"), handle=handle,
                    avatar=cover(prop("og:image")), url=url, preview=True)
    if op not in ("search", "meta") or not prop("og:title") or not prop("soundcloud:user"):
        raise ValueError("No track")
    time = field(page, 'itemprop="duration" content="PT')
    seconds = sum(int(n) * dict(H=3600, M=60, S=1)[k] for n, k in re.findall(r"(\d+)([HMS])", time))
    canonical = prop("og:url")
    track = dict(id=canonical if allowed(canonical) else url, title=prop("og:title"), seconds=seconds,
                 artist=prop("soundcloud:user").rstrip("/").split("/")[-1], art=cover(prop("og:image")))
    return [track] if op == "search" else track
