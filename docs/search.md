# Search API

With [Docker Compose](../README.md#run-with-docker) running, request a page of JSON results.

```sh
curl 'http://localhost/api/search?q=rust&tab=all'
```

Use `tab=all` for web results, or choose `images`, `videos` or `news`. Each tab
has its own engine selection. AdminSearch combines provider rankings and gives
more weight to results that appear in multiple engines.

A search does not wait for the slowest engine. It answers once three engines
have results, or two after 600 ms, or one after 1.2 seconds. When all engines
are slow, for example right after the app has started, the first one with
results waits up to one second for a second one, and two wait 300 ms in all for
a third. Results from a late engine come with the next page. Loading more never
moves results you already see. If Google's browser is already running, a search
waits up to one second for Google, or up to three seconds if it is the first
search of that browser.

## Pagination

If the response includes `nextPageCursor`, pass its value as `cursor` and
increment `page`. For example, the second request would be
`/api/search?q=rust&tab=all&page=2&cursor=<nextPageCursor>`.
Keep the query, filters and engine choices unchanged.

A short page can still have a cursor. AdminSearch reuses buffered results and
requests more only from engines that reported another page.

| HTTP status | What to do                                                                         |
| ----------- | ---------------------------------------------------------------------------------- |
| 410         | The cursor is missing, expired or invalid for this search. Start over at page one. |
| 429         | Wait for the client's rate limit to reset.                                         |
| 503         | Follow `Retry-After` if present. Check provider availability if failures persist.  |

The `Server-Timing` header reports provider timings and request counts. An
engine marked `late` was still running when the page was sent.
Availability and support for language, date and SafeSearch filters vary by
engine. An engine that fails backs off independently.

## AI answer

With Google enabled, page one of a web search can have an `aiAnswer`, what
Google's AI writes about the search:

| Field     | Meaning                                                                        |
| --------- | ------------------------------------------------------------------------------ |
| `id`      | Follow the answer with it, see below. Valid for 30 minutes.                    |
| `state`   | `waiting`, `writing`, `done`, or `incomplete` if it broke off.                 |
| `blocks`  | Paragraphs, headings, lists, tables, code, and a `word` with its `sound`.      |
| `sources` | Pages it refers to. `cites` and `link` in the text are positions in this list. |

While the state is `waiting` or `writing`, get the rest from
`/api/answer?id=<id>`. Each line of the response is the whole answer so far, as
JSON. The last one has the state `done`, `incomplete`, or `none` if Google wrote
no answer.

```sh
curl -N 'http://localhost/api/answer?id=<id>'
```

## Info box

With Google enabled, page one of a web search can have one entry in
`infoboxes`, what Google knows about the person, place or thing searched for:

| Field         | Meaning                                                                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`       | Its name.                                                                                                                                                                                                                 |
| `subtitle`    | What it is, for example "Mountain in Europe".                                                                                                                                                                             |
| `rating`      | For places: the average `value` and the `count` of reviews on Google.                                                                                                                                                     |
| `description` | A short text. `source` is the `site` it is from, with a link if known.                                                                                                                                                    |
| `picture`     | `data` is the picture itself as a `data:` URL, or its address on this app, and `url` the page that shows it.                                                                                                              |
| `notice`      | For places: for example "Temporarily closed".                                                                                                                                                                             |
| `links`       | For places: the website, the menu and the like, each with a `label` and a `page`.                                                                                                                                         |
| `facts`       | Each has a `label` and a `value` in pieces: `text`, and maybe a `query` to search for, a `phone` number, a `place` to look for on a map or `isOpen`. Opening hours also have `days`.                                      |
| `lists`       | What belongs to it, with pictures: a cast, the songs of a band, the players of a team, and others like it. Each has a `title` and `items` with a `name`, a `note`, a `picture` and a `query`; `isRows` if they are songs. |
| `busy`        | For places: how many people are usually there in each hour of the `days`, from 0 to 100, and `live` right now.                                                                                                            |
| `offers`      | Where to watch, listen, read, play, book or buy it: groups with a `title`, `notes` such as dates, and the `offers` of other sites, as in the card `watch`. A group without a title is about watching.                     |
| `scores`      | The `value` that another site gives it, and the `page` there.                                                                                                                                                             |
| `words`       | What a place says about itself.                                                                                                                                                                                           |
| `quotes`      | For places: a few sentences that visitors wrote, with the number of `stars` that each gave.                                                                                                                               |
| `posts`       | The last news from a place.                                                                                                                                                                                               |
| `profiles`    | Its pages in social networks: `site` and `url`.                                                                                                                                                                           |

Every field but `title` and the lists can be missing. Links can have
an `openUrl`, as results do.

If the search was faster than Google, `infoboxes` and `cards` are empty but there
is an `aiAnswer` to follow. With `/api/answer?id=<id>&extras=1`, one of the lines
then also has both, and the `area` below.

## Place

Where a search depends on a place, page one has an `area`. Its `name` is the place
that Google took, for example "Zürich, Switzerland". Without a name, Google does
not know where the visitor is, and there is no weather card. Google goes by the
place that is set in the settings, and else by the address of the server.

## Small tools

Some searches open a tool above the results. It is not in the response of
`/api/search`: `findTool` in `src/features/tools/lib/find-tool.ts` recognizes the
search, in English and German, and the browser does the rest. No tool sends
anything anywhere. The search engines are asked as usual.

| Tool           | Examples                                           |
| -------------- | -------------------------------------------------- |
| Calculator     | 12 * (3 + 4), 15% of 80, square root of 16         |
| Converter      | 5 miles in km, kg to lbs, 5'11 in cm               |
| Timer          | timer 5 minutes, set a timer for 1 hour, timer     |
| Stopwatch      | stopwatch                                          |
| Color picker   | color picker, #ff8800, rgb(255, 136, 0) to hex     |
| Random number  | random number, random number 1-10                  |
| Coin           | flip a coin, heads or tails                        |
| Dice           | roll a die, 2d6 + d20                              |
| Wheel          | spin the wheel, wheel of names, yes or no wheel    |
| Dreidel        | dreidel, spin a dreidel                            |
| Metronome      | metronome, metronome 120 bpm                       |
| Tuner          | guitar tuner, ukulele tuner                        |
| Breathing      | breathing exercise, box breathing, 4-7-8 breathing |
| Periodic table | periodic table, periodic table of elements         |
| Tic-tac-toe    | tic tac toe                                        |
| Snake          | snake game, play snake                             |
| Minesweeper    | minesweeper                                        |
| Memory         | memory game                                        |
| Solitaire      | solitaire, klondike solitaire                      |
| Block breaker  | block breaker, brick breaker                       |
| Color tiles    | color tiles game                                   |

A timer with a time in the search starts by itself. Its sound needs one click on
the page first, as browsers block it otherwise. The tuner only listens after a
click on "Listen", and what it hears never leaves the browser. The best result in
a game is kept in the `localStorage` of the browser. The menu "More tools", or
"More games", changes to another one without a new search. The calculator and the
converter also need their own setting. A calculation or a conversion that this
server can do itself is still in `answers`, and then no engine is asked. The
setting "Small tools" turns all of them off, the games included. The figures in the
periodic table are from [PubChem](https://pubchem.ncbi.nlm.nih.gov/ptable/).

## Cards

`cards` on page one of a web search are finished answers. All but some of the
clocks are from Google. Their `kind` tells what is in them:

| Kind            | Example              | What is in it                                                                                                                     |
| --------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `weather`       | weather zurich       | `now`, the next `days`, all `hours` until then and official `warnings`. Temperatures and wind are in both systems.                |
| `price`         | apple stock          | The `price` of a share, an index or a coin as Google writes it, its `change`, `facts`, a `chart` and `related` prices.            |
| `exchange`      | 100 usd to chf       | The `amount`, the `rate` between `from` and `to`, and a `chart`.                                                                  |
| `clock`         | time in tokyo        | The `place` and its time `zone`, for example `Asia/Tokyo`.                                                                        |
| `translation`   | hello in french      | The text in both languages, how to say it, and `words` from a dictionary.                                                         |
| `fact`          | easter 2027          | A short `value` such as a date, the time of a sunset or the result of a calculation.                                              |
| `sports`        | premier league       | `sections` with matches, tables or races, and the `pictures` of the teams.                                                        |
| `flight`        | LX15                 | The `legs` of a flight on one day, or the last flights between two places.                                                        |
| `fares`         | zurich to rome       | What flights cost: maybe a `calendar` with a price for each day, and the `offers` of airlines.                                    |
| `trains`        | trains to milan      | The trains of one day in `lists`: `trips` with times, changes and prices, and some `facts` about them. Maybe the `operators`.     |
| `route`         | zurich to bern       | The `ways` to get from one place to another, how long each takes, and a `map`.                                                    |
| `quakes`        | earthquakes          | The last earthquakes and, if there was a strong one, the `lead` with a map.                                                       |
| `watch`         | watch inception      | The `services` that have a film, each with a `page`, its `terms` and a `logo`.                                                    |
| `episodes`      | the pitt season 2    | The `episodes` of a season with their `services`, and the other `seasons`.                                                        |
| `showtimes`     | dune 3 cinema        | The next `days` with the `cinemas` nearby and their times.                                                                        |
| `events`        | bruno mars tour      | The dates of a tour with `tickets`, or what is on in a city.                                                                      |
| `gallery`       | cast of friends      | People or things with a picture each, or, after some results, what others look for next.                                          |
| `pronunciation` | quinoa pronunciation | A `word` and the `ways` to say it: a `sound` for each country and its `syllables` with the time when each is heard.               |
| `animals`       | animal sounds        | Animals as `items`, each with a `picture` and its `sound`.                                                                        |
| `places`        | hotels in rome       | Restaurants, shops, hotels or sights that fit in `lists`: `places` with a `rating`, `status`, `price` and `links`, maybe a `map`. |
| `questions`     | metronome            | What people also ask, each question with its `text`, and some with a `topic`. There are no answers.                               |
| `news`          | ukraine              | Articles as `items`. Each has a `title`, its `page` and maybe a `picture`, a `logo` of the site and when it was published.        |
| `posts`         | taylor swift         | What people write on Reddit, X or Instagram: `items` with an `author`, a `note` such as "190+ comments" and a `comment`.          |
| `videos`        | fix a zipper         | Videos as `items`, with an `author` and a `duration`.                                                                             |
| `clips`         | guitar chords g      | The same for videos that are taller than wide.                                                                                    |
| `images`        | dog breeds           | Up to 24 `images`, each with its `page`, a small `picture`, the address of the full `image` and its size.                         |
| `products`      | espresso machine     | Up to 12 `items` to buy, each with a `price`, maybe an `oldPrice` and a `badge` such as "50% off". `page` only names the shop.    |
| `recipes`       | pancake recipe       | Recipes as `items` with a `rating`, their time in `facts`, and `ingredients`.                                                     |
| `tours`         | louvre museum        | Guided tours and tickets as `items`, each with its `page` and a `price`.                                                          |
| `jobs`          | nurse jobs boston    | Offers as `jobs`, each with a `company`, the `text` it wrote and the `offers`: where to apply.                                    |
| `links`         | electrician london   | Papers from Google Scholar, or other sites with a list of what is wanted, as `items` with a `page`.                               |

The lines of a `chart` are points: where they are on the time axis, from 0 to 1,
and the price there. `span` tells what the axis covers, in minutes after midnight
or days since 1970.

A `sports` card is about a competition, a team, a player or one match, which is
then the `lead`. A `badge` is a position in `pictures`. The `start` of a match is
in UTC. Where Google does not say enough to work it out, `when` has its words and
`zone` the time zone they are in. `asOf` is the time of the search and only there
while a match is on. Tables have as many rows as Google shows without a click.

A `leg` of a flight has `details` with two `stops`, where it starts and lands.
Their times are the local ones; `oldTime` and `oldDate` are what was planned.
`progress` is how much of the way is behind the plane, from 0 to 1, and `asOf`
when that was. In a `calendar`, `from` and `to` are the days of a trip, and
`selected` is the position of the one that the `offers` are for. A `route` only
has the ways that Google knows the duration of right away.

Cards of the kinds `places` and `trains` have one of the `lists`, or several for a
country in the EU, where Google has to show the lists of other sites next to its
own. A list then has a `source`, the site that made it, or a `title` such as
"Hotel websites". The language of a search decides about the country: `de-DE` is
Germany.

A card with `after` belongs between the results, after so many of them. The others
stand above. Between two of those that do not answer the search, such as `posts`
and `videos`, there are at least two results. A `page` on another site has a
`site`, its name, and links as results do. If only the name is known, there is
just an `openUrl`, or no link at all. A `query` is what to search for to learn
more. For a `season` that is on show, and for episodes that are all there, there
is none. The `price` of a hotel is for the days in the `notes` of the card.

Google writes the answer to one of the `questions` only when somebody asks for it.
`/api/question?q=<question>` does that. It is a search like any other and takes
`language` and `safeSearch` too. The response has an `aiAnswer` that can be
followed as above, the `result` that fits best and more `questions`. If Google has
nothing to say, the `result` is from one of the other engines.

A `sound` is an address on this app, which gets the recording from Google when
somebody plays it. The browser itself never asks Google. Google's page only has
the `syllables` of one country, so they are empty for the others.

The `age` of an article or a post is as Google wrote it, for example "5 hours
ago", and `publishedAt` is the time itself. For videos there is only the `age`.

Names, times and conditions are in the language of the search, or in that of the
interface if none is set.

## Result types

- **Web** results can have an `openUrl`. Google hides some addresses, and `url`
  is then only the site. Open `openUrl` on this server to get to the page. A
  response can also have a `correction`, the spelling that Google suggests, and
  `suggestions`, which are related searches.
  With Google enabled, a web result can also have:

  | Field     | Meaning                                                                                                                                                   |
  | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `rating`  | The `value` as Google writes it, for example "4.7" or "93%", and maybe the `count` of ratings. `about` tells what was rated if it is not the page itself. |
  | `facts`   | Short texts, for example a price, "30-day returns", "2 hr 45 min", "12 comments" or "PDF".                                                                |
  | `quote`   | The best answer to a question in a forum.                                                                                                                 |
  | `picture` | A small picture as a `data:` URL, or its address on this app. For a video, `duration` is its length.                                                      |
  | `links`   | Other pages of the site or parts of the page, each with a `title`, a `url` or `openUrl`, and maybe a `snippet` and `facts`.                               |

- **Images** use `imageUrl` for the image and `url` for the source page.
  Several photos can come from one page. Brave returns a single batch.
- **Videos** link to individual videos.
- **News** can include older articles. Relative publication times are approximate.

## Autocomplete

Autocomplete uses a separate provider in Settings. It never switches providers on
failure. Turn it off to stop suggestion requests. Digest commands are excluded
from suggestions.

Every letter asks for suggestions at once, at most every 50 milliseconds. Until
they arrive, the list shows those already known that fit the text. An open tab
remembers suggestions for ten minutes. The server keeps them in memory for an
hour, without who asked, and renews those older than ten minutes when they are
used. When somebody enters the search field, the server connects to the provider
ahead of the first letter, without sending any text.

Google's suggestions depend on the country. The server passes on the region of
the search language in Settings. If that has none, it takes the country that
Cloudflare or Vercel report for the visitor, then the one in the browser's
language. Otherwise Google goes by the address of the server.

### In the address bar

Browsers find AdminSearch by themselves, through `/opensearch.xml`. Open its home
page once, then choose AdminSearch in the browser's settings for search engines.
An entry that you made by hand has no suggestions and keeps the browser from
adding the right one, so remove it first.

The address bar then shows suggestions from the provider in Settings. They come
from `/api/autocomplete?format=opensearch&q=…`, with scores, as Chromium shows
only three without them. Behind a reverse proxy, pass on `Host` and
`X-Forwarded-Proto`, or the addresses in `/opensearch.xml` are wrong.

## Site icons

`/api/favicon/<service>/<site>.ico` returns the icon of a site from one of the
services in Settings, for example `/api/favicon/google/example.org.ico`. The
address contains no search and ends like a file, so browsers and a CDN in front
of the server keep the icon for a week. The server keeps it in memory for as
long and loads the icons of a result page while the page is on its way.

## Command line

After `npm ci`, run the engines directly without starting Next.js. The CLI
prints timings, result counts and failures for each engine.

```sh
npm run engines -- "rust ownership"
npm run engines -- "mountain lakes" --images --limit 5
npm run engines -- "sourdough starter" --videos --engines brave,startpage
npm run engines -- "technology" --news --lang en --time week --json
```
