import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";

const root = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    return specifier.startsWith("@/")
      ? next(new URL(`${specifier.slice(2)}.ts`, root).href, context)
      : next(specifier, context);
  },
});

const { getPictureSource, isPictureAddress, toPictureAddress } = await import(
  "../src/features/search/lib/picture-address.ts"
);
const { GET } = await import("../src/app/api/picture/route.ts");

const badge = "Th4fAVAZeCJWRcKoLW7koA";
const preview = `ANd9Gc${"R-_8x".repeat(8)}`;
const photo = `grass-cs/${"AL4_-x".repeat(8)}=w640-h426-p-k-no`;
const map = "Cj_-x".repeat(60);
const sourceOf = (query) => getPictureSource(new URLSearchParams(query))?.href;

describe("pictures that Google only gives the address of", () => {
  test("photos for people who are signed in are left out", () => {
    const id = `p/${"AF1Qip-x".repeat(5)}=k-no`;
    const source = `https://lh3.googleusercontent.com/${id}`;
    assert.equal(toPictureAddress(source), undefined);
  });

  for (const [source, address, origin] of [
    [
      `//ssl.gstatic.com/onebox/media/sports/logos/optimized/${badge}_48x48.png`,
      `badge=${badge}`,
      `https://ssl.gstatic.com/onebox/media/sports/logos/optimized/${badge}_96x96.png`,
    ],
    [
      `https://ssl.gstatic.com/onebox/media/sports/logos/${badge}_72x72.png`,
      `badge=${badge}`,
      `https://ssl.gstatic.com/onebox/media/sports/logos/optimized/${badge}_96x96.png`,
    ],
    [
      "https://www.gstatic.com/kpui/watch/fandango_at_home_40x40.png",
      "service=watch%2Ffandango_at_home_40x40",
      "https://ssl.gstatic.com/kpui/watch/fandango_at_home_40x40.png",
    ],
    [
      "https://ssl.gstatic.com/kpui/listen/deezer_44X44.png",
      "service=listen%2Fdeezer_44X44",
      "https://ssl.gstatic.com/kpui/listen/deezer_44X44.png",
    ],
    [
      `https://encrypted-tbn2.gstatic.com/images?q=tbn:${preview}&s=10`,
      `preview=${preview}`,
      `https://encrypted-tbn0.gstatic.com/images?q=tbn:${preview}`,
    ],
    [
      `https://encrypted-tbn3.gstatic.com/shopping?q=tbn:${preview}&usqp=CAc`,
      `product=${preview}`,
      `https://encrypted-tbn0.gstatic.com/shopping?q=tbn:${preview}`,
    ],
    [
      `https://encrypted-tbn0.gstatic.com/licensed-image?q=tbn:${preview}&s=19`,
      `licensed=${preview}`,
      `https://encrypted-tbn0.gstatic.com/licensed-image?q=tbn:${preview}&s=19`,
    ],
    [
      `https://lh5.googleusercontent.com/${photo}`,
      `photo=${encodeURIComponent(photo)}`,
      `https://lh3.googleusercontent.com/${photo}`,
    ],
    [
      `https://lh3.googleusercontent.com/${photo.slice(9)}`,
      `photo=${encodeURIComponent(photo.slice(9))}`,
      `https://lh3.googleusercontent.com/${photo.slice(9)}`,
    ],
    [
      "https://www.gstatic.com/local/vss/partner_logos/52px/google.png",
      "partner=google",
      "https://www.gstatic.com/local/vss/partner_logos/52px/google.png",
    ],
    [
      "//www.gstatic.com/travel-hotels/branding/icon_184.png",
      "travel=icon_184",
      "https://www.gstatic.com/travel-hotels/branding/icon_184.png",
    ],
    [
      "//www.google.com/logos/fnbx/animal_sounds/guinea-pig.png",
      "animal=guinea-pig",
      "https://www.google.com/logos/fnbx/animal_sounds/guinea-pig.png",
    ],
    [
      `//www.google.com/maps/vt/data=${map}`,
      `map=${map}`,
      `https://www.google.com/maps/vt/data=${map}`,
    ],
  ]) {
    test(`come from this app: ${address.slice(0, 20)}`, () => {
      assert.equal(toPictureAddress(source), `/api/picture?${address}`);
      assert.ok(isPictureAddress(`/api/picture?${address}`));
      assert.equal(sourceOf(address), origin);
    });
  }

  test("nothing else can be asked for", () => {
    for (const source of [
      undefined,
      "",
      `https://example.com/onebox/media/sports/logos/${badge}_48x48.png`,
      `https://gstatic.com.example.com/images?q=tbn:${preview}`,
      `//ssl.gstatic.com/onebox/media/sports/logos/../../../${badge}_48x48.png`,
      `//ssl.gstatic.com/onebox/media/sports/logos/${badge}_48x48.svg`,
      "https://www.gstatic.com/kpui/watch/../secret_40x40.png",
      "https://encrypted-tbn0.gstatic.com/images?q=other",
    ]) {
      assert.equal(toPictureAddress(source), undefined, source);
    }

    for (const query of [
      "",
      "badge=",
      "badge=../x",
      `badge=${badge}/`,
      `badge=${badge}x`,
      `badge=${badge}%0A`,
      `badge=${badge}&x=1`,
      `badge=${badge}&badge=${badge}`,
      "service=hulu",
      "service=../hulu",
      "service=watch/a/b",
      "preview=short",
      `constructor=${badge}`,
      `url=https://example.com/`,
      `photo=../${photo}`,
      `photo=grass-cs/..%2F${photo}`,
      `map=${map}/../../search`,
      `map=${map}%26x=1`,
    ]) {
      assert.equal(sourceOf(query), undefined, query);
      assert.equal(isPictureAddress(`/api/picture?${query}`), false, query);
    }
    assert.equal(isPictureAddress(`/api/other?badge=${badge}`), false);
    assert.equal(
      isPictureAddress(`https://a.org/api/picture?badge=${badge}`),
      false,
    );
  });
});

describe("/api/picture", () => {
  const ask = (query) =>
    GET(new Request(`http://localhost/api/picture?${query}`));
  const answer = (t, respond) =>
    t.mock.method(globalThis, "fetch", async () => respond());

  test("gets a picture once and passes it on", async (t) => {
    const { mock } = answer(
      t,
      () => new Response("logo", { headers: { "content-type": "image/png" } }),
    );
    for (let count = 0; count < 2; count += 1) {
      const response = await ask("service=watch%2Fnetflix");
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "image/png");
      assert.match(response.headers.get("cache-control"), /max-age=86400/u);
      assert.equal(await response.text(), "logo");
    }
    assert.equal(mock.callCount(), 1);
    const [url, init] = mock.calls[0].arguments;
    assert.equal(url.hostname, "ssl.gstatic.com");
    assert.equal(init.redirect, "error");
  });

  test("does not ask for anything but a picture", async (t) => {
    const { mock } = answer(t, () => new Response("page"));
    assert.equal((await ask("badge=../../../search?q=x")).status, 400);
    assert.equal(mock.callCount(), 0);
    // A page instead of a picture.
    assert.equal((await ask(`badge=${"B".repeat(22)}`)).status, 404);
  });

  test("a picture that cannot be had is missing", async (t) => {
    answer(t, () => Promise.reject(new Error("no way")));
    const response = await ask(`badge=${"C".repeat(22)}`);
    assert.equal(response.status, 404);
    assert.match(response.headers.get("cache-control"), /max-age=300/u);
  });
});
