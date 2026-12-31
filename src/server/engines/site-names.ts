// Google names many sites without showing their address.

/** By the first part of a name such as "Reddit · r/rust" or "X (Twitter)". */
const NAMED_SITES: Record<string, string> = {
  dailymotion: "www.dailymotion.com",
  facebook: "www.facebook.com",
  github: "github.com",
  instagram: "www.instagram.com",
  linkedin: "www.linkedin.com",
  medium: "medium.com",
  pinterest: "www.pinterest.com",
  quora: "www.quora.com",
  reddit: "www.reddit.com",
  soundcloud: "soundcloud.com",
  "stack overflow": "stackoverflow.com",
  "super user": "superuser.com",
  substack: "substack.com",
  threads: "www.threads.com",
  tiktok: "www.tiktok.com",
  tripadvisor: "www.tripadvisor.com",
  tumblr: "www.tumblr.com",
  twitch: "www.twitch.tv",
  vimeo: "vimeo.com",
  wikipedia: "www.wikipedia.org",
  x: "x.com",
  youtube: "www.youtube.com",

  // Films and series.
  "amazon prime video": "www.primevideo.com",
  "amc+": "www.amcplus.com",
  "apple tv": "tv.apple.com",
  "apple tv+": "tv.apple.com",
  "arte.tv": "www.arte.tv",
  "bbc iplayer": "www.bbc.co.uk",
  britbox: "www.britbox.com",
  "canal+": "www.canalplus.com",
  "channel 4": "www.channel4.com",
  crunchyroll: "www.crunchyroll.com",
  directv: "www.directv.com",
  "disney plus": "www.disneyplus.com",
  "disney+": "www.disneyplus.com",
  fandango: "www.fandango.com",
  "fandango at home": "athome.fandango.com",
  fubo: "www.fubo.tv",
  "google play": "play.google.com",
  "google play filme": "play.google.com",
  "google play filme & serien": "play.google.com",
  "google play movies": "play.google.com",
  "google play movies & tv": "play.google.com",
  hbo: "www.hbo.com",
  "hbo max": "www.hbomax.com",
  hulu: "www.hulu.com",
  itvx: "www.itv.com",
  joyn: "www.joyn.de",
  magentatv: "www.magenta.tv",
  max: "www.hbomax.com",
  mubi: "mubi.com",
  mytf1: "www.tf1.fr",
  netflix: "www.netflix.com",
  now: "www.nowtv.com",
  "prime video": "www.primevideo.com",
  "paramount+": "www.paramountplus.com",
  peacock: "www.peacocktv.com",
  philo: "www.philo.com",
  "pluto tv": "pluto.tv",
  "rakuten tv": "www.rakuten.tv",
  "rtl+": "plus.rtl.de",
  sky: "www.sky.com",
  "sky store": "www.skystore.com",
  "sling tv": "www.sling.com",
  starz: "www.starz.com",
  tbs: "www.tbs.com",
  tf1: "www.tf1.fr",
  "the roku channel": "therokuchannel.roku.com",
  tubi: "tubitv.com",
  wow: "www.wowtv.de",
  "youtube tv": "tv.youtube.com",
  zattoo: "zattoo.com",

  // Tickets.
  "atom tickets": "www.atomtickets.com",
  bandsintown: "www.bandsintown.com",
  eventbrite: "www.eventbrite.com",
  eventim: "www.eventim.de",
  fever: "feverup.com",
  jambase: "www.jambase.com",
  "live nation": "www.livenation.com",
  "resident advisor": "ra.co",
  seatgeek: "seatgeek.com",
  songkick: "www.songkick.com",
  stubhub: "www.stubhub.com",
  ticketcorner: "www.ticketcorner.ch",
  ticketmaster: "www.ticketmaster.com",
  viagogo: "www.viagogo.com",
  "vivid seats": "www.vividseats.com",

  // Music, books and games.
  "amazon music": "music.amazon.com",
  "apple books": "books.apple.com",
  "apple music": "music.apple.com",
  audible: "www.audible.com",
  "barnes & noble": "www.barnesandnoble.com",
  deezer: "www.deezer.com",
  "epic games store": "store.epicgames.com",
  "google play books": "play.google.com",
  iheartradio: "www.iheart.com",
  "kindle store": "www.amazon.com",
  kobo: "www.kobo.com",
  nintendo: "www.nintendo.com",
  pandora: "www.pandora.com",
  playstation: "store.playstation.com",
  qobuz: "www.qobuz.com",
  spotify: "open.spotify.com",
  steam: "store.steampowered.com",
  tidal: "tidal.com",
  xbox: "www.xbox.com",
  "youtube music": "music.youtube.com",

  // What others think of films, books and cars.
  "car and driver": "www.caranddriver.com",
  edmunds: "www.edmunds.com",
  goodreads: "www.goodreads.com",
  thriftbooks: "www.thriftbooks.com",
  cineman: "www.cineman.ch",
  filmstarts: "www.filmstarts.de",
  imdb: "www.imdb.com",
  justwatch: "www.justwatch.com",
  "kino.de": "www.kino.de",
  letterboxd: "letterboxd.com",
  metacritic: "www.metacritic.com",
  moviepilot: "www.moviepilot.de",
  "rotten tomatoes": "www.rottentomatoes.com",
  "vudu - fandango": "athome.fandango.com",
  "wer streamt es?": "www.werstreamt.es",

  // Jobs.
  adzuna: "www.adzuna.com",
  bebee: "bebee.com",
  "bundesagentur für arbeit": "www.arbeitsagentur.de",
  careerbuilder: "www.careerbuilder.com",
  craigslist: "www.craigslist.org",
  glassdoor: "www.glassdoor.com",
  heyjobs: "www.heyjobs.co",
  indeed: "www.indeed.com",
  "indeed ch": "ch.indeed.com",
  "job today": "jobtoday.com",
  jobleads: "www.jobleads.com",
  jobrapido: "www.jobrapido.com",
  jooble: "jooble.org",
  kununu: "www.kununu.com",
  simplyhired: "www.simplyhired.com",
  stepstone: "www.stepstone.de",
  "the muse": "www.themuse.com",
  totaljobs: "www.totaljobs.com",
  xing: "www.xing.com",
  ziprecruiter: "www.ziprecruiter.com",

  // Who to call.
  angi: "www.angi.com",
  checkatrade: "www.checkatrade.com",
  doctify: "www.doctify.com",
  healthgrades: "www.healthgrades.com",
  mybuilder: "www.mybuilder.com",
  thumbtack: "www.thumbtack.com",
  "time out": "www.timeout.com",
  trustatrader: "www.trustatrader.com",
  whatclinic: "www.whatclinic.com",
  yell: "www.yell.com",
  yelp: "www.yelp.com",
  zocdoc: "www.zocdoc.com",
};

/** The address of a site that Google only names. */
export function readSiteName(siteName: string | undefined): URL | undefined {
  const name = siteName?.split(/[·(]/u)[0]?.trim().toLowerCase() ?? "";
  return Object.hasOwn(NAMED_SITES, name)
    ? new URL(`https://${NAMED_SITES[name]}/`)
    : undefined;
}

/** The longest name of a site in a sentence, as "HBO MAX" in "Watch on HBO MAX". */
export function findSiteName(sentence: string): string | undefined {
  const text = sentence.toLowerCase();
  let found: { start: number; length: number } | undefined;

  for (const name of Object.keys(NAMED_SITES)) {
    const start = text.lastIndexOf(name);
    const end = start + name.length;
    if (
      start >= 0 &&
      name.length > (found?.length ?? 0) &&
      !/[\p{L}\p{N}]/u.test(`${text[start - 1] ?? ""}${text[end] ?? ""}`)
    ) {
      found = { start, length: name.length };
    }
  }

  return found && sentence.slice(found.start, found.start + found.length);
}
