// Google has the badge of a team, the logo of a streaming service or a
// preview picture in the page itself, or only its address. The browser of the
// reader never asks Google, so /api/picture gets those.

import { createFileAddresses, type FileSource } from "./file-address.ts";

const HOST = /^(?:ssl|www|t\d|encrypted-tbn\d)\.gstatic\.com$/u;

const SOURCES: Record<string, FileSource> = {
  badge: {
    path: "/onebox/media/sports/logos/",
    name: /^(?:\w+\/)?([\w-]{22})_\d+x\d+\.png$/u,
    valid: /^[\w-]{22}$/u,
    locate: (id) =>
      `https://ssl.gstatic.com/onebox/media/sports/logos/optimized/${id}_96x96.png`,
  },
  /** Where to watch, listen or read, for example "watch/hulu_40x40". */
  service: {
    path: "/kpui/",
    name: /^([a-z]{1,10}\/\w{1,60})\.png$/u,
    valid: /^[a-z]{1,10}\/\w{1,60}$/u,
    locate: (name) => `https://ssl.gstatic.com/kpui/${name}.png`,
  },
  /** Who has a list of places, for example "google". */
  partner: {
    path: "/local/vss/partner_logos/52px/",
    name: /^([\w-]{1,40})\.png$/u,
    valid: /^[\w-]{1,40}$/u,
    locate: (name) =>
      `https://www.gstatic.com/local/vss/partner_logos/52px/${name}.png`,
  },
  /** Who has a list of hotels, for example "icon_184". */
  travel: {
    path: "/travel-hotels/branding/",
    name: /^([\w-]{1,40})\.png$/u,
    valid: /^[\w-]{1,40}$/u,
    locate: (name) =>
      `https://www.gstatic.com/travel-hotels/branding/${name}.png`,
  },
  preview: {
    path: "/images",
    name: /^\?q=tbn(?::|%3A)([\w-]{20,200})(?:&|$)/u,
    valid: /^[\w-]{20,200}$/u,
    locate: (id) => `https://encrypted-tbn0.gstatic.com/images?q=tbn:${id}`,
  },
  /** Something that a shop sells. */
  product: {
    path: "/shopping",
    name: /^\?q=tbn(?::|%3A)([\w-]{20,200})(?:&|$)/u,
    valid: /^[\w-]{20,200}$/u,
    locate: (id) => `https://encrypted-tbn0.gstatic.com/shopping?q=tbn:${id}`,
  },
  licensed: {
    path: "/licensed-image",
    name: /^\?q=tbn(?::|%3A)([\w-]{20,120})(?:&|$)/u,
    valid: /^[\w-]{20,120}$/u,
    locate: (id) =>
      `https://encrypted-tbn0.gstatic.com/licensed-image?q=tbn:${id}&s=19`,
  },
  /**
   * Somebody's photo of a place, for example "grass-cs/AB…cd=w114-h114-n", or
   * the logo of a site, for example "AB…cd=w52-h52". Those in "p/" are only
   * for people who are signed in.
   */
  photo: {
    host: /^lh\d\.googleusercontent\.com$/u,
    path: "/",
    name: /^((?!p\/)(?:[a-z\d-]{1,16}\/)?[\w-]{20,400}=[a-z\d-]{2,40})$/u,
    valid: /^(?:[a-z\d-]{1,16}\/)?[\w-]{20,400}=[a-z\d-]{2,40}$/u,
    locate: (name) => `https://lh3.googleusercontent.com/${name}`,
  },
  /** An animal whose sound can be played. */
  animal: {
    host: /^www\.google\.com$/u,
    path: "/logos/fnbx/animal_sounds/",
    name: /^([a-z\d-]{1,40})\.png$/u,
    valid: /^[a-z\d-]{1,40}$/u,
    locate: (name) =>
      `https://www.google.com/logos/fnbx/animal_sounds/${name}.png`,
  },
  /** A map with places on it. */
  map: {
    host: /^www\.google\.com$/u,
    path: "/maps/vt/data=",
    name: /^([\w-]{100,6000})$/u,
    valid: /^[\w-]{100,6000}$/u,
    locate: (id) => `https://www.google.com/maps/vt/data=${id}`,
  },
};

const pictures = createFileAddresses("/api/picture", SOURCES, HOST);

/**
 * The address on this app for a picture of Google, for example
 * "https://www.gstatic.com/kpui/watch/hulu_40x40.png".
 */
export const toPictureAddress = pictures.toAddress;
/** Where Google has the picture; nothing but a valid name gets through. */
export const getPictureSource = pictures.getSource;
export const isPictureAddress = pictures.isAddress;
