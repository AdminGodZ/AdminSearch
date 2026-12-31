[![AdminSearch](assets/logo/adminsearch-banner.svg)](https://search.admingod.ch)

<p align="center">
  <a href="https://search.admingod.ch">Try it</a> &nbsp;·&nbsp;
  <a href="docs/hosting.md">Self-hosting</a> &nbsp;·&nbsp;
  <a href="docs/search.md">API</a>
</p>

AdminSearch is a self-hosted search engine that combines results from Google,
DuckDuckGo, Brave, Startpage and Bing. In **Settings → Engines**, choose a
different mix for web, images, videos and news. When Google's AI has an answer,
it is shown above the results with its sources. So are the weather, prices of
shares and coins, currencies, the time in other places, translations, sports
results, flights, trains, routes, earthquakes, episodes, cinema times, events,
hotels and places nearby. What Google knows about a person, a place, a company
or a film stands next to them, also when it is open or where to watch it. News,
posts, images, videos, recipes, products, job offers, papers and questions that
others ask are between the results. A question gets its answer when you open it. The results
themselves have ratings, prices, pictures and links to other pages of the site,
if Google shows any. Searches such as "timer 5 minutes", "roll 2d6" or "snake game"
open a small tool or a game that runs in your browser.

<details>
<summary>Preview light and dark modes</summary>

<p>
  <a href="public/adminsearch-home-light.png"><img src="public/adminsearch-home-light.png" alt="AdminSearch in light mode" width="49%"></a>
  <a href="public/adminsearch-home-dark.png"><img src="public/adminsearch-home-dark.png" alt="AdminSearch in dark mode" width="49%"></a>
</p>
</details>

## Run with Docker

```sh
git clone https://github.com/AdminGodZ/AdminSearch.git
cd AdminSearch
cp .env.example .env
docker compose up -d --build
```

Open [localhost](http://localhost) and try `100 cm to m` or `time Berlin`.
AdminSearch handles both on your server. By default, the site is only
accessible from this computer. To search from the address bar with suggestions,
[make it your browser's search engine](docs/search.md#in-the-address-bar).

## Privacy

AdminSearch has no accounts or client-side analytics. Your server sends
queries to the engines you enable. By default, autocomplete also sends what
you type to Google. Change the provider or turn it off in **Settings → Search**.

Search URLs can appear in browser history and server logs. Your browser may
load thumbnails directly from other sites. [Privacy details](https://search.admingod.ch/privacy)

## Development

Use Node.js 26 and npm. Redis is optional.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). Check your changes with
`npm run lint`, `npm test` and `npm run build`.
