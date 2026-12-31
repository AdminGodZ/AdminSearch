import { toPictureAddress } from "../../features/search/lib/picture-address.ts";
import type { InfoBoxPicture } from "../../features/search/types.ts";
import { readScriptString } from "./google-scripts.ts";
import { type Element, elementAttr } from "./html.ts";
import { readImageSize } from "./image-size.ts";

/** Far more than the 1 to 20 KB of Google's small pictures. */
const MAX_CHARS = 60_000;
/** Between the start of an address and the image that it is for. */
const MAX_ADDRESS = 400;

/**
 * The small picture for the image with this id, which the page itself
 * already has. A script sets it:
 * var s='data:image/webp;base64,…';var ii=['dimg_1'];_setImagesSrc(ii,s);
 */
export function readPagePicture(
  html: string,
  id: string | undefined,
): InfoBoxPicture | undefined {
  const used = id ? html.indexOf(`'${id}'`) : -1;
  const start = html.lastIndexOf("'data:image/", used) + 1;

  if (used < 0 || start < 1 || used - start > MAX_CHARS) return undefined;

  const [, type, content] =
    /^data:image\/(png|jpeg|webp);base64,([\w+/]+(?:=|\\x3d)*)';\s*var ii=\[[^\]]*$/u.exec(
      html.slice(start, used),
    ) ?? [];

  if (!type || !content) return undefined;

  const base64 = content.replaceAll("\\x3d", "=");
  const size = readImageSize(Buffer.from(base64, "base64"));
  return size && { data: `data:image/${type};base64,${base64}`, ...size };
}

/**
 * Where Google has the picture for an image that the page only gives an
 * address: google.ldi={"dimg_1":"https://ssl.gstatic.com/…"}, or the script
 * above with "https:" in place of "data:".
 */
export function readPictureAddress(
  html: string,
  image: Element | null,
  id = image?.attribs.id,
) {
  const source = elementAttr(image, "data-src");
  if (source || !id || !/^[\w-]{1,100}$/u.test(id)) return source;

  const entry = `"${id}":"`;
  const position = html.indexOf(entry);
  if (position >= 0) {
    return readScriptString(html, position + entry.length, '"');
  }

  const used = html.indexOf(`'${id}'`);
  const start = html.lastIndexOf("var s='", used) + 7;
  return used < 0 || start < 7 || used - start > MAX_ADDRESS
    ? undefined
    : readScriptString(html, start);
}

const WRITTEN_PICTURE = /^data:image\/(?:png|jpeg|webp);base64,[\w+/]+=*$/u;

/** The picture of an image: itself, or its address on this app. */
export function readPicture(html: string, image: Element | null) {
  const source = elementAttr(image, "src");
  if (source && source.length < MAX_CHARS && WRITTEN_PICTURE.test(source)) {
    return source;
  }

  // Some images are known to the scripts by another id.
  for (const id of [image?.attribs.id, image?.attribs["data-iid"]]) {
    const picture =
      readPagePicture(html, id)?.data ??
      toPictureAddress(readPictureAddress(html, image, id));
    if (picture) return picture;
  }

  return undefined;
}
