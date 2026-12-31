import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const { readGoogleInfoBox } = await import(
  "../src/server/engines/google-info-box.ts"
);
const { googleEngine } = await import("../src/server/engines/google.ts");
const { openGoogleLink, readGoogleLink } = await import(
  "../src/server/engines/google-links.ts"
);
const { parseHtml } = await import("../src/server/engines/html.ts");
const { getBundledEngineSelectors } = await import(
  "../src/server/engines/selectors.ts"
);
const { getOpenHours } = await import(
  "../src/features/search/lib/busy-times.ts"
);
const { getMapSearchUrl, getMapUrl } = await import(
  "../src/features/search/lib/map-link.ts"
);
const { shareExtras } = await import("../src/features/search/server/extras.ts");
const { isAnswerCard, isInfoBox } = await import(
  "../src/features/search/lib/extras.ts"
);

// Parts of real pages, captured 2026-12-31 and reduced to a few places,
// without anything about the session. The pictures, the hidden links and the
// names of the photos and maps are made up.
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const { extra } = getBundledEngineSelectors("google");

function read(name, edit = (html) => html) {
  const html = edit(
    readFileSync(new URL(`place${name}.html`, fixtures), "utf8"),
  );
  const document = parseHtml(html);
  return {
    cards: readGoogleCards(document, html, extra),
    infoBox: readGoogleInfoBox(document, html, extra),
  };
}

const readLists = (name, edit) =>
  read(`s-${name}`, edit).cards.filter(({ kind }) => kind === "places");
const readList = (name, edit) => readLists(name, edit)[0];
const readPlaces = (name, edit) => readList(name, edit).lists[0].places;
const readBox = (name, edit) => read(`-${name}`, edit).infoBox;

const replace = (from, to) => (html) => {
  assert.ok(html.includes(from), from);
  return html.replaceAll(from, to);
};

/** The same without what makes a snapshot too long to read. */
function shortened(value) {
  return JSON.parse(JSON.stringify(value), (key, item) => {
    if (key === "page") {
      const { hidden, url } = item.result ?? {};
      const length = hidden ? ` (${hidden.length} characters)` : "";
      return `${item.site}: ${url || "unknown"}${length}`;
    }
    if (typeof item === "string" && /^(?:data:|\/api\/picture)/u.test(item)) {
      return item.replace(/^data:.*/u, "data").replace(/=.*/u, "=…");
    }
    if (key === "busy") {
      return {
        ...item,
        days: item.days.map(
          ({ hours, name, short }) =>
            `${name} (${short}): ${hours.map(({ hour, level }) => `${hour} ${level}`).join(", ")}`,
        ),
      };
    }
    if (key === "days" && item[0]?.times) {
      return item.map(({ name, notes, times }) =>
        [name, times.join(" and "), ...notes].join(" | "),
      );
    }
    return item;
  });
}

describe("google: places", () => {
  for (const name of [
    "list",
    "list-de",
    "list-new",
    "chargers",
    "hotels",
    "sights",
    "eu",
    "eu-hotels",
    "hotel-tips",
  ]) {
    test(`a list: ${name}`, (t) => {
      const card = readList(name);
      assert.ok(card.lists[0].places.length >= 2);
      t.assert.snapshot(shortened(card));
    });
  }

  for (const name of [
    "shop",
    "hotel",
    "museum",
    "restaurant",
    "closed",
    "night",
  ]) {
    test(`the box of one: ${name}`, (t) => {
      t.assert.snapshot(shortened(readBox(name)));
    });
  }

  test("a place that paid for being there is left out", () => {
    const ad = '<span class="xnnzce">Sponsored</span>';
    const all = readPlaces("list");
    const others = readPlaces("list", (html) =>
      html.replace(/(<div class="VkpGBb[^>]*>)/u, `$1${ad}`),
    );
    assert.deepEqual(
      others.map(({ name }) => name),
      all.slice(1).map(({ name }) => name),
    );
  });

  test("a place without a position has no spot on the map", () => {
    const zero = (html) =>
      html
        .replace(/("\/g\/\w+",null,)\[-?\d+,-?\d+\]/gu, "$1[0,0]")
        .replace(/data-(lat|lng)="[^"]*"/gu, 'data-$1="0"');
    for (const { position } of readPlaces("list-de", zero)) {
      assert.equal(position, undefined);
    }
  });

  test("south and west are below zero, however they are written", () => {
    const south = (html) =>
      html.replace(
        /("\/g\/\w+",null,)\[-?\d+,-?\d+\]/gu,
        `$1[${2 ** 32 - 338_567_840},1512152970]`,
      );
    assert.deepEqual(readPlaces("list-de", south)[0].position, {
      lat: -33.856784,
      lng: 151.215297,
    });
  });

  test("what a place sells is a list of its own", () => {
    const product = (name, price) =>
      `<div data-product-to-scroll="1"><img src="data:image/png;base64,AAAA"><div class="Gik6Zd">${name}</div><div class="utcCrd">${price}</div></div>`;
    const { lists } = readBox("shop", (html) =>
      html.replace(
        "</body>",
        `<div data-attrid="kc:/local:products_overview_for_desktop"><div role="heading">Products</div><div id="a"><div role="list">${product("Card", "EUR 25.00")}${product("Pass", "EUR 80.00")}</div></div></div></body>`,
      ),
    );
    const { items, title } = lists.at(-1);
    assert.equal(title, "Products");
    assert.deepEqual(
      items.map(({ name, note }) => [name, note]),
      [
        ["Card", "EUR 25.00"],
        ["Pass", "EUR 80.00"],
      ],
    );
  });

  test("only hotel prices that nobody paid for are shown", () => {
    const [nights] = readBox("hotel").offers;
    assert.equal(nights.title, "Compare prices");
    const ads = readBox(
      "hotel",
      replace('data-section-type="organic"', 'data-section-type="ads"'),
    ).offers;
    assert.deepEqual(
      ads.map(({ title }) => title),
      ["Admission"],
    );
  });

  test("the hours of a place without a week stay a line", () => {
    const box = readBox("shop", replace("WgFkxc", "gone"));
    const line = box.facts.find(({ label }) => label === "Öffnungszeiten");
    assert.equal(line.days, undefined);
    assert.deepEqual(line.value[0], { text: "Geöffnet", isOpen: true });
  });

  test("busy times that cannot be read are left out", () => {
    for (const edit of [
      replace("[[[[1,[", "[[[[one,["),
      replace('data-day="1"', ""),
    ]) {
      const box = readBox("museum", edit);
      assert.equal(box.title, "Louvre Museum");
      assert.equal(box.busy, undefined);
    }
  });

  test("when one place is open is an answer of its own", () => {
    const [answer] = read("-night").cards;
    assert.deepEqual(answer, {
      kind: "fact",
      title: "McDonald's, Thursday hours",
      value: "Open 24 hours",
      notes: [
        "New Year's Eve might affect these hours",
        "Delivery: 4:30 AM–4 AM",
        "Drive through: Open 24 hours",
      ],
    });
  });
});

describe("google: lists of several sites in the EU", () => {
  const siteOf = ({ source, title }) => source?.page.site ?? title;

  test("each site has its own list, the websites come last", () => {
    assert.deepEqual(readList("eu").lists.map(siteOf), [
      "Wolt",
      "Google",
      "Weitere Websites",
    ]);
    assert.deepEqual(readList("eu-hotels").lists.map(siteOf), [
      "Expedia",
      "Booking.com",
      "Hotel-Websites",
    ]);
  });

  test("a site whose list is missing is left out", () => {
    const [, google] = readList("eu").lists;
    const { lists } = readList("eu", replace("jsl.dh(", "changed("));
    assert.ok(google.places.length);
    assert.ok(!lists.map(siteOf).includes("Google"));
  });

  test("only the website of a place itself is opened directly", () => {
    const linkOf = (edit) =>
      readList("eu", edit).lists.at(-1).places[1].links[0].page.result;
    const url = "https://beast-berlin.com/";
    assert.deepEqual([linkOf().url, linkOf().hidden], [url, undefined]);

    const other = linkOf(replace(url, "https://tickets.test/beast"));
    assert.notEqual(other.url, "https://tickets.test/beast");
    assert.ok(other.hidden.length > 0);
  });

  test("a page without the lists in its scripts still has the places", () => {
    const gone = readList("eu", (html) =>
      html.replace(/<script>var places=.*?<\/script>/u, ""),
    );
    for (const [index, { places }] of gone.lists.entries()) {
      const names = readList("eu").lists[index].places.map(({ name }) => name);
      assert.deepEqual(
        places.map(({ name }) => name),
        names,
      );
      assert.ok(places.every(({ position }) => !position));
    }
  });

  test("the page is read on until all lists are there", () => {
    const { further } = googleEngine.buildRequest(
      { query: "x", page: 1 },
      { selectors: getBundledEngineSelectors("google") },
    ).browser;
    for (const [name, marker] of [
      ["s-eu", "<unit-heading"],
      ["s-hotel-tips", "/places/hotel/"],
    ]) {
      const html = readFileSync(new URL(`place${name}.html`, fixtures), "utf8");
      assert.ok(html.includes(marker), name);
      assert.ok(further.some((part) => part.marker === marker));
    }
  });

  test("lists in lists are not read again and again", () => {
    const unit =
      '<div><unit-heading><b role="heading">A</b></unit-heading><div class="dnXCYb" aria-controls="x"><b class="JCzEY">B</b></div><div id="x">';
    const html = `<html><body>${(unit.repeat(60) + "</div></div>".repeat(60)).repeat(20)}</body></html>`;
    const started = performance.now();
    assert.deepEqual(readGoogleCards(parseHtml(html), html, extra), []);
    assert.ok(performance.now() - started < 2_000);
  });
});

describe("google: the page of a train or flight on a booking site", () => {
  const link = (path, url, name = "w") => {
    const { length } = url;
    const size = length < 128 ? [length] : [(length & 127) | 128, length >> 7];
    const data = [Buffer.from([18, ...size]), url, Buffer.from([24, 1])];
    const packed = Buffer.concat(data.map((part) => Buffer.from(part)));
    return `https://www.google.com${path}?${name}=${packed.toString("base64url")}&s=x`;
  };

  test("is in the link, however long it is", () => {
    for (const url of [
      "https://a.test/",
      `https://a.test/${"x".repeat(112)}`,
      `https://a.test/${"x".repeat(113)}`,
      `https://a.test/${"x".repeat(400)}`,
    ]) {
      assert.deepEqual(readGoogleLink(link("/travel/clk/g", url)), { url });
      assert.deepEqual(readGoogleLink(link("/travel/clk/tr", url, "pc")), {
        url,
      });
    }
  });

  test("is unknown if there is no address in the link", () => {
    for (const other of [
      "https://www.google.com/travel/clk/g",
      "https://www.google.com/travel/clk/g?w=abc",
      "https://www.google.com/travel/clk/g?w=aHR0cHM6Ly9hLnRlc3Qv",
      link("/travel/clk/g", "http:"),
    ]) {
      assert.equal(readGoogleLink(other), undefined, other);
    }
  });
});

describe("google: the page of a hotel on a booking site", () => {
  const link = "https://www.google.com/travel/lodging/clk?pc=abc";

  test("is opened by asking Google where it leads", async () => {
    assert.deepEqual(readGoogleLink(link), { link, length: 0 });
    const asked = [];
    const opened = await openGoogleLink(link, undefined, async (_, request) => {
      asked.push(request.url);
      return {
        status: 302,
        url: request.url,
        headers: new Headers({ location: "https://booking.test/ritz" }),
        body: "",
      };
    });
    assert.deepEqual(opened, { url: "https://booking.test/ritz" });
    assert.deepEqual(asked, [link]);
  });

  test("other pages of Google are never opened", async () => {
    const other = "https://www.google.com/travel/search?q=abc";
    assert.equal(readGoogleLink(other), undefined);
    assert.equal(
      await openGoogleLink(other, undefined, () => assert.fail()),
      undefined,
    );
  });
});

describe("places: on their way to the browser", () => {
  const share = (extras) => shareExtras(extras, true);

  test("the browser gets links and pictures of this app only", () => {
    for (const name of ["hotel", "museum", "restaurant", "closed"]) {
      const { infoboxes } = share({ infoBox: readBox(name), cards: [] });
      const [box] = JSON.parse(JSON.stringify(infoboxes));
      assert.ok(isInfoBox(box), name);
      assert.doesNotMatch(
        JSON.stringify(box),
        /google\.com|googleusercontent|gstatic/u,
      );
      assert.match(box.links[0].page.openUrl, /^\/api\/open\?r=/u);
    }
    for (const name of [
      "list",
      "list-new",
      "hotels",
      "sights",
      "chargers",
      "eu",
      "eu-hotels",
      "hotel-tips",
    ]) {
      const { cards } = share({ cards: [readList(name)] });
      const [card] = JSON.parse(JSON.stringify(cards));
      assert.ok(isAnswerCard(card), name);
      assert.doesNotMatch(
        JSON.stringify(card),
        /google\.com|googleusercontent|gstatic/u,
      );
    }
  });

  test("stored data of another shape is not shown", () => {
    const [box] = share({ infoBox: readBox("hotel"), cards: [] }).infoboxes;
    assert.ok(isInfoBox(box));
    for (const change of [
      { links: undefined },
      { links: [{ label: 1, page: { site: "a" } }] },
      { links: [{ label: "a", page: { site: "a", openUrl: "//a.org" } }] },
      { offers: [{ title: "a", notes: [] }] },
      { offers: [{ title: "a", notes: [], offers: [{ price: 5 }] }] },
      { posts: [{ notes: [] }] },
      { posts: [{ text: "a", notes: [], link: { label: "a", page: {} } }] },
      { busy: { days: [], today: 0 } },
      { busy: { days: [{ name: "a", short: "a" }], today: 0 } },
      { quotes: undefined },
      { quotes: [{ text: "a" }] },
      { words: "a" },
      { notice: 1 },
      { facts: [{ label: "a", value: [], days: [{ name: "a" }] }] },
      {
        picture: { data: "/api/picture?photo=../x", width: 9, height: 9 },
      },
    ]) {
      assert.equal(isInfoBox({ ...box, ...change }), false);
    }
  });
});

describe("places: hours and maps", () => {
  const day = (...hours) => ({
    name: "",
    short: "",
    hours: hours.map(([hour, level]) => ({ hour, level })),
  });

  test("a chart begins and ends with somebody there on any day", () => {
    assert.deepEqual(
      getOpenHours([
        day([22, 0], [23, 0], [0, 5], [1, 0], [2, 9], [3, 0]),
        day([23, 1]),
        day(),
      ]),
      [23, 0, 1, 2],
    );
    assert.deepEqual(getOpenHours([day([1, 0]), day()]), []);
    assert.deepEqual(getOpenHours([]), []);
  });

  test("a place is found on OpenStreetMap", () => {
    assert.equal(
      getMapUrl({ lat: 47.123456789, lng: -8.5 }),
      "https://www.openstreetmap.org/?mlat=47.12346&mlon=-8.50000#map=17/47.12346/-8.50000",
    );
    assert.equal(
      getMapSearchUrl("Heimpl. 1/5, 8001 Zürich & Co"),
      "https://www.openstreetmap.org/search?query=Heimpl.%201%2F5%2C%208001%20Z%C3%BCrich%20%26%20Co",
    );
  });
});
