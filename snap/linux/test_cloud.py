import unittest
from unittest.mock import patch

import cloud


class BridgeTests(unittest.TestCase):
    def test_scoped_navigation(self):
        for url in ("file:///etc/passwd", "https://soundcloud.com.evil.example", "https://evil@soundcloud.com", "http://soundcloud.com"):
            self.assertFalse(cloud.allowed(url))
        self.assertTrue(cloud.allowed("https://soundcloud.com/you/likes"))

    def test_profile(self):
        rows = [dict(path=p, title="Song", art="https://invalid.example/a.png", extra="omit")
                for p in ("/artist/song", "//bad", "/you/likes", "/a/..", "/a/song#frag")]
        data = cloud.profile(dict(handle="user-name", tracks=rows))
        self.assertEqual(len(data["tracks"]), 1)
        self.assertEqual(data["tracks"][0]["id"], "https://soundcloud.com/artist/song")
        self.assertEqual(data["tracks"][0]["art"], "")
        self.assertNotIn("extra", data["tracks"][0])

    @patch("cloud.read")
    def test_mobile(self, read):
        read.return_value = ('<div data-testid="cell-entity"><a aria-label="One &amp; Two" '
                             'data-testid="cell-entity-link" href="/artist/song"></a>'
                             '<span class="Metadata_MetadataLabel__123">3:04</span></div>')
        result = cloud.metadata("search", {"q": "One Two"})
        self.assertEqual(result[0]["seconds"], 184)
        self.assertEqual(result[0]["title"], "One & Two")

    @patch("cloud.read")
    def test_meta(self, read):
        read.return_value = ('<meta property="og:title" content="Track">'
                             '<meta property="soundcloud:user" content="https://soundcloud.com/author">'
                             '<meta itemprop="duration" content="PT2M30S">')
        result = cloud.metadata("meta", {"url": "https://soundcloud.com/author/track"})
        self.assertEqual(result["artist"], "author")
        self.assertEqual(result["seconds"], 150)


if __name__ == "__main__":
    unittest.main()
