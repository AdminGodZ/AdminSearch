import assert from "node:assert/strict";
import test from "node:test";

import { getSiteLabel } from "../src/features/search/lib/site-label.ts";

test("a site is labeled by its registered name, not by a subdomain", () => {
  for (const [host, label] of [
    ["about.gitlab.com", "Gitlab"],
    ["about.me", "About"],
    ["m.heise.de", "Heise"],
    ["news.bbc.co.uk", "Bbc"],
    ["bbc.co.uk", "Bbc"],
    ["abc.net.au", "Abc"],
    ["health.govt.nz", "Health"],
    ["www.canada.gc.ca", "Canada"],
    ["city.osaka.lg.jp", "Osaka"],
    ["shop.lg.de", "Lg"],
    ["gov.uk", "Gov"],
    ["t.co", "T"],
    ["x.com", "X"],
    ["tages-anzeiger.ch", "Tages Anzeiger"],
    ["localhost", "Localhost"],
  ]) {
    assert.equal(getSiteLabel(host), label, host);
  }
});

test("known sites keep their own spelling on every subdomain", () => {
  for (const [host, label] of [
    ["gist.github.com", "GitHub"],
    ["m.youtube.com", "YouTube"],
    ["math.stackexchange.com", "Stack Exchange"],
    ["de.wikipedia.org", "Wikipedia"],
    ["www.google.co.uk", "Google"],
    ["about.google", "Google"],
  ]) {
    assert.equal(getSiteLabel(host), label, host);
  }
});

test("a subdomain cannot borrow the name of a known site", () => {
  assert.equal(getSiteLabel("github.login.evil.com"), "Evil");
  assert.equal(getSiteLabel("google.evil.co.uk"), "Evil");
});

test("addresses and punycode names are shown as they are", () => {
  for (const host of ["192.168.1.10", "[::1]", "xn--mnchen-3ya.de"]) {
    assert.equal(getSiteLabel(host), host);
  }
});
