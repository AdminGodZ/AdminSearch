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

const { readGoogleCards } = await import(
  "../src/server/engines/google-cards.ts"
);
const { parseHtml } = await import("../src/server/engines/html.ts");
const { getBundledEngineSelectors } = await import(
  "../src/server/engines/selectors.ts"
);
const { isAnswerCard } = await import("../src/features/search/lib/extras.ts");
const { getSoundSource, isSoundAddress, toAccentAddress, toSoundAddress } =
  await import("../src/features/search/lib/sound-address.ts");
const { GET } = await import("../src/app/api/sound/route.ts");

const { extra } = getBundledEngineSelectors("google");
/** As the browser gets them, without what is undefined. */
const read = (html) =>
  JSON.parse(JSON.stringify(readGoogleCards(parseHtml(html), html, extra)));

const spoken = "//ssl.gstatic.com/dictionary/static/pronunciation/2024-04-19";
const animals = "//www.google.com/logos/fnbx/animal_sounds";

// The parts of real pages that count, captured 2026-12-30.
const syllable = (text, duration, name = "") =>
  `<span class="Jzw6hb"><span class="RES9jf ${name}" data-syllable-duration="${duration}">${text}</span></span>`;
const accent = (country, label, isChosen) =>
  `<g-menu-item data-country="${country}" data-language="en" ${isChosen ? 'aria-checked="true"' : ""} role="menuitemradio"><div><span>${label}</span></div></g-menu-item>`;
const pronunciation = ({ heading, accents = "", sound }) => `
  <div id="plugins-knowledge-verticals-language-pronunciation__onebox_content">
    <div data-attrid="PronunciationHeader">${heading}</div>
    <div data-attrid="PronunciationHeader"><img src="data:image/png;base64,AAAA">${accents}</div>
    <div data-attrid="SoundsLike">Sounds like ${syllable("", 15)}${syllable("wu", 145, "BBwThe")}·${syllable("stuh", 204.125)}·${syllable("shr", 397.04)}${syllable("", 200)}</div>
    <audio src="${sound}"></audio>
  </div>`;

describe("google: how a word is spoken", () => {
  test("each country has its own recording", () => {
    const [card, ...others] = read(
      pronunciation({
        heading:
          '<div role="heading" aria-level="2">Worcestershire</div><div class="i8LUid">Ceremonial county in England</div>',
        accents:
          accent("us", "American pronunciation", true) +
          accent("gb", "British pronunciation", false),
        sound: `${spoken}/audio/wo/worcestershire_en_us_1.mp3`,
      }),
    );
    const address = (country) =>
      `/api/sound?spoken=2024-04-19%2Faudio%2Fwo%2Fworcestershire_en_${country}_1`;
    assert.deepEqual(others, []);
    assert.deepEqual(card, {
      kind: "pronunciation",
      word: "Worcestershire",
      note: "Ceremonial county in England",
      ways: [
        {
          label: "American pronunciation",
          sound: address("us"),
          syllables: [
            { text: "wu", start: 15, end: 160, isStressed: true },
            { text: "stuh", start: 160, end: 364 },
            { text: "shr", start: 364, end: 761 },
          ],
        },
        {
          label: "British pronunciation",
          sound: address("gb"),
          syllables: [],
        },
      ],
    });
    assert.ok(isAnswerCard(card));
  });

  test("a word of another language says which one that is", () => {
    const [{ ways, word }] = read(
      pronunciation({
        heading:
          '<div role="heading" aria-level="2"><span class="JZxgu">Croissant</span><span> / </span><span class="LRag2b"><span>French pronunciation</span></span></div>',
        sound: `${spoken}/audio/cr/croissant_fr_fr_1.mp3`,
      }),
    );
    assert.equal(word, "Croissant");
    assert.equal(ways.length, 1);
    assert.equal(ways[0].label, "French pronunciation");
  });

  test("there is no card without its sound", () => {
    const heading = '<div role="heading">Quinoa</div>';
    for (const sound of ["", "https://example.com/quinoa_en_us_1.mp3"]) {
      assert.deepEqual(read(pronunciation({ heading, sound })), []);
    }
  });
});

describe("google: what animals sound like", () => {
  const animal = (file, name) =>
    `<div class="m6cn6" data-mid="/m/0" role="button"><img src="${animals}/${file}.png" alt="" height="112" width="112"><div><div class="nm8ICe"></div></div><div class="b3CYFf">${name}</div><audio src="${animals}/${file}.mp3"></audio></div>`;
  /** Markup in a string of a script that is itself in such a string. */
  const hide = (html) =>
    html.replaceAll("<", "\\x3c").replaceAll('"', '\\\\\\"');
  const result = '<a href="https://example.com/"><h3>Result</h3></a>';
  const page = (before = "") =>
    `<div id="rso">${before}<div data-bkt="animal_sounds">${animal("chicken", "Huhn")}${animal("raccoon", "Waschbär")}</div></div><script>(function(){jsl.dh('x',"${hide(animal("raccoon", "Waschbär") + animal("african-grey-parrot", "Afrikanischer Graupapagei"))}");})();</script>`;

  test("those in the scripts are there too, and none twice", () => {
    const [card, ...others] = read(page());
    const of = (name, file) => ({
      name,
      picture: `/api/picture?animal=${file}`,
      sound: `/api/sound?animal=${file}`,
    });
    assert.deepEqual(others, []);
    assert.deepEqual(card, {
      kind: "animals",
      items: [
        of("Huhn", "chicken"),
        of("Waschbär", "raccoon"),
        of("Afrikanischer Graupapagei", "african-grey-parrot"),
      ],
    });
    assert.ok(isAnswerCard(card));
  });

  test("they stay between the results where Google has them", () => {
    assert.equal(read(page(result + result))[0].after, 2);
  });

  test("a stored card must have sounds of this app", () => {
    const card = (sound) => ({
      kind: "animals",
      items: [{ name: "Frog", sound }],
    });
    assert.ok(isAnswerCard(card("/api/sound?animal=frog")));
    for (const sound of [undefined, "", "https://example.com/frog.mp3"]) {
      assert.equal(isAnswerCard(card(sound)), false);
    }
    const way = { sound: "/api/sound?animal=frog", syllables: [] };
    const word = { kind: "pronunciation", word: "Frog" };
    assert.ok(isAnswerCard({ ...word, ways: [way] }));
    assert.equal(isAnswerCard(word), false);
    assert.equal(
      isAnswerCard({ ...word, ways: [{ ...way, syllables: undefined }] }),
      false,
    );
  });
});

describe("addresses of sounds", () => {
  const sourceOf = (query) => getSoundSource(new URLSearchParams(query))?.href;

  for (const source of [
    "https://ssl.gstatic.com/dictionary/static/pronunciation/2024-04-19/audio/qu/quinoa_en_us_1.mp3",
    "https://ssl.gstatic.com/dictionary/static/pronunciation/2024-04-19/audio/%C3%BC/%C3%BCbung_de_de_1.mp3",
    "https://ssl.gstatic.com/dictionary/static/sounds/20250617/ubiquitous--_us_2.mp3",
    "https://www.google.com/logos/fnbx/animal_sounds/guinea-pig.mp3",
  ]) {
    test(`lead to this app and back: ${source.split("/").at(-1)}`, () => {
      const address = toSoundAddress(source);
      assert.match(address, /^\/api\/sound\?(?:animal|spoken|word)=/u);
      assert.ok(isSoundAddress(address));
      assert.equal(sourceOf(address.split("?")[1]), source);
    });
  }

  test("nothing else can be asked for", () => {
    for (const source of [
      undefined,
      `https://example.com/logos/fnbx/animal_sounds/frog.mp3`,
      `${animals}/../../../search.mp3`,
      `${animals}/frog.png`,
      `${spoken}/audio/qu/../../x.mp3`,
    ]) {
      assert.equal(toSoundAddress(source), undefined, source);
    }
    for (const query of [
      "",
      "animal=",
      "animal=../frog",
      "animal=frog.mp3",
      "animal=frog&animal=cat",
      "spoken=2024-04-19/audio/qu/../quinoa_en_us_1",
      "spoken=2024-04-19/audio/qu/quinoa%252Fx",
      "spoken=2024-04-19/audio/qu/quinoa?x=1",
      "word=20250617/a/b",
      "word=20250617/%252e%252e",
      "constructor=frog",
    ]) {
      assert.equal(sourceOf(query), undefined, query);
      assert.equal(isSoundAddress(`/api/sound?${query}`), false, query);
    }
    assert.equal(isSoundAddress("https://a.org/api/sound?animal=frog"), false);
  });

  test("another country is only another recording of the same word", () => {
    const source = `${spoken}/audio/qu/quinoa_en_us_1.mp3`;
    assert.equal(
      toAccentAddress(source, "gb"),
      toSoundAddress(source.replace("_us_", "_gb_")),
    );
    assert.equal(toAccentAddress(source, "../x"), undefined);
  });
});

describe("/api/sound", () => {
  const ask = (query, range) =>
    GET(
      new Request(`http://localhost/api/sound?${query}`, {
        headers: range ? { range } : {},
      }),
    );
  const answer = (t, body, type) =>
    t.mock.method(
      globalThis,
      "fetch",
      async () => new Response(body, { headers: { "content-type": type } }),
    );

  test("sends the part of a sound that a browser asks for", async (t) => {
    const { mock } = answer(t, "0123456789", "audio/mpeg");
    const all = await ask("animal=frog");
    assert.equal(all.status, 200);
    assert.equal(all.headers.get("accept-ranges"), "bytes");
    assert.equal(await all.text(), "0123456789");

    for (const [range, status, text, part] of [
      ["bytes=0-1", 206, "01", "bytes 0-1/10"],
      ["bytes=4-", 206, "456789", "bytes 4-9/10"],
      ["bytes=8-99", 206, "89", "bytes 8-9/10"],
      ["bytes=10-", 416, "", "bytes */10"],
      // Anything else may be answered with all of it.
      ["bytes=-2", 200, "0123456789", null],
      ["bytes=0-1,4-5", 200, "0123456789", null],
    ]) {
      const response = await ask("animal=frog", range);
      assert.equal(response.status, status, range);
      assert.equal(response.headers.get("content-range"), part, range);
      assert.equal(await response.text(), text, range);
    }
    assert.equal(mock.callCount(), 1);
    assert.equal(mock.calls[0].arguments[1].redirect, "error");
  });

  test("does not pass on anything but a sound", async (t) => {
    const { mock } = answer(t, "<p>Sorry</p>", "text/html");
    assert.equal((await ask("animal=cat")).status, 404);
    assert.equal((await ask("url=https://example.com/")).status, 400);
    assert.equal(mock.callCount(), 1);
  });
});
