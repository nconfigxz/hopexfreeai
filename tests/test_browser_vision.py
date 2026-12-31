from __future__ import annotations

import json
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, patch

from app import browser
from app.tools import TOOLS


class FakePage:
    def __init__(self):
        self.url = "https://example.test/"
        self.scrolls = 0
        self.mouse = AsyncMock()
        self.states = [
            {
                "text": "Top section\n" + ("x" * 15000),
                "headings": ["Overview"],
                "tables": ["Item | Value\nA | 123.45"],
                "elements": ["Top button @ 100,100"],
                "images": [],
                "visuals": [],
            },
            {
                "text": "Below-the-fold section\nClient chart controls",
                "headings": ["Details"],
                "tables": ["Metric | Value\nPeak | 9876"],
                "elements": ["Details button @ 100,100"],
                "images": [{"alt": "Revenue chart", "file": "chart.png", "width": 640, "height": 320, "loaded": True}],
                "visuals": [{"type": "canvas", "label": "Revenue by month", "width": 640, "height": 320}],
            },
        ]

    async def goto(self, *args, **kwargs):
        return None

    async def wait_for_load_state(self, *args, **kwargs):
        return None

    async def wait_for_timeout(self, *args, **kwargs):
        return None

    async def title(self):
        return "Example client app"

    async def evaluate(self, expression):
        if expression == browser.SNAPSHOT:
            return self.states[min(self.scrolls, len(self.states) - 1)]
        if expression == "document.documentElement.scrollHeight":
            return 3000
        if expression.startswith("window.scrollY + innerHeight"):
            return self.scrolls >= 1
        if expression.startswith("window.scrollBy"):
            self.scrolls += 1
            return None
        raise AssertionError(f"Unexpected page evaluation: {expression}")


class FakeContext:
    def __init__(self, page):
        self.page = page

    async def route(self, *args, **kwargs):
        return None

    async def new_page(self):
        return self.page

    async def close(self):
        return None


class FakeBrowser:
    def __init__(self, page):
        self.page = page

    async def new_context(self, **kwargs):
        assert kwargs["viewport"] == {"width": 1280, "height": 900}
        return FakeContext(self.page)


class BrowserVisionTests(IsolatedAsyncioTestCase):
    async def test_read_collects_long_and_below_fold_content_with_tables_and_images(self):
        page = FakePage()
        fake_browser = FakeBrowser(page)
        with patch.object(browser, "_launch", new=AsyncMock(return_value=fake_browser)), patch.object(
            browser, "public_url", new=AsyncMock(return_value=True)
        ):
            result = json.loads(await browser.read("https://example.test/"))

        self.assertGreater(len(result["text"]), 14000)
        self.assertIn("Below-the-fold section", result["text"])
        self.assertIn("Item | Value", "\n".join(result["tables"]))
        self.assertIn("Peak | 9876", "\n".join(result["tables"]))
        self.assertIn("Details", result["headings"])
        self.assertIn("Details button @ 100,100", result["elements"])
        self.assertEqual(result["images"][0]["alt"], "Revenue chart")
        self.assertEqual(result["visuals"][0]["label"], "Revenue by month")
        self.assertGreaterEqual(page.scrolls, 1)

    async def test_screenshot_tool_returns_page_snapshot_and_image_payload(self):
        session = browser.Session()
        session.page = object()
        session._check = AsyncMock()
        session._settle = AsyncMock()
        session._state = AsyncMock(return_value='{"tables":["Metric | 9876"],"images":[{"alt":"Chart"}]}')
        session._shot = AsyncMock(return_value="data:image/jpeg;base64,c2NyZWVuc2hvdA==")

        ok, text, image = await session.run("browser_screenshot", {})

        self.assertTrue(ok)
        self.assertIn('"Metric | 9876"', text)
        self.assertEqual(image, "data:image/jpeg;base64,c2NyZWVuc2hvdA==")

    def test_zoom_tool_is_available_to_the_model(self):
        zoom = next(tool for tool in TOOLS if tool["function"]["name"] == "browser_zoom")
        self.assertEqual(zoom["function"]["parameters"]["required"], ["level"])
