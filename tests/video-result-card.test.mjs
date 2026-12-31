import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("video thumbnails stay direct links without inline player triggers", async () => {
  const [videoResultCard, resultImage] = await Promise.all(
    ["video-result-card.tsx", "result-image.tsx"].map((name) =>
      readFile(
        new URL(`../src/features/search/components/${name}`, import.meta.url),
        "utf8",
      ),
    ),
  );

  assert.match(
    videoResultCard,
    /<a\s+href=\{result\.url\}\s+target=\{openInNewTab \? "_blank" : undefined\}\s+rel=\{openInNewTab \? "noreferrer noopener" : undefined\}[^>]*>\s*\{showThumbnails \? \(\s*<ResultImage\b/u,
  );
  assert.match(videoResultCard, /sources=\{\[result\.thumbnailUrl\]\}/u);
  assert.match(resultImage, /loading="lazy"/u);
  assert.match(videoResultCard, /className="h-full w-full object-cover"/u);

  assert.doesNotMatch(videoResultCard, /<iframe\b/u);
  assert.doesNotMatch(
    videoResultCard,
    /onMouseEnter|onMouseLeave|onFocus|onBlur/u,
  );
  assert.doesNotMatch(
    videoResultCard,
    /showPreview|setShowPreview|buildVideoPreviewEmbedUrl|useMemo|useState/u,
  );
});

test("an image that failed before hydration still reaches its fallback", async () => {
  const sources = await Promise.all(
    [
      "result-image.tsx",
      "image-grid.tsx",
      "image-suggestion-strip.tsx",
      "result-card.tsx",
      "video-result-card.tsx",
    ].map((name) =>
      readFile(
        new URL(`../src/features/search/components/${name}`, import.meta.url),
        "utf8",
      ),
    ),
  );
  const [resultImage, ...users] = sources;

  assert.match(resultImage, /ref=\{repeatMissedError\}/u);
  assert.match(resultImage, /image\?\.complete && image\.naturalWidth === 0/u);

  // A plain <img> would keep the broken image icon.
  for (const source of users) {
    assert.match(source, /<ResultImage\b/u);
    assert.doesNotMatch(source, /<img\b/u);
  }
});
