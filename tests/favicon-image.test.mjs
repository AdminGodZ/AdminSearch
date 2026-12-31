import assert from "node:assert/strict";
import test from "node:test";

import imageModule from "next/image.js";

const { getImageProps } = imageModule;

test("unoptimized favicon images keep the address that a CDN knows them by", () => {
  const src = "/api/favicon/google/example.com.ico";
  const { props } = getImageProps({
    src,
    alt: "example.com favicon",
    width: 23,
    height: 23,
    unoptimized: true,
  });

  assert.equal(props.src, src);
  assert.equal(props.srcSet, undefined);
});
