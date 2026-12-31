// Reads the size of a picture from its first bytes, so that a page can leave
// room for it before a browser has decoded it.

type Size = { width: number; height: number };

function readJpegSize(bytes: Buffer): Size | undefined {
  // A chain of segments: ff, kind, length of the rest. The size is in the
  // start of a frame, c0 to cf without the three that are something else.
  for (let at = 2; at + 9 <= bytes.length; ) {
    if (bytes[at] !== 0xff) return undefined;
    const kind = bytes[at + 1] ?? 0;

    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
      return {
        width: bytes.readUInt16BE(at + 7),
        height: bytes.readUInt16BE(at + 5),
      };
    }

    at += 2 + bytes.readUInt16BE(at + 2);
  }

  return undefined;
}

function readWebpSize(bytes: Buffer): Size | undefined {
  if (bytes.length < 30) return undefined;

  switch (bytes.toString("latin1", 12, 16)) {
    case "VP8 ":
      return {
        width: bytes.readUInt16LE(26) & 0x3fff,
        height: bytes.readUInt16LE(28) & 0x3fff,
      };
    case "VP8L": {
      const bits = bytes.readUInt32LE(21);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
      };
    }
    case "VP8X":
      return {
        width: bytes.readUIntLE(24, 3) + 1,
        height: bytes.readUIntLE(27, 3) + 1,
      };
    default:
      return undefined;
  }
}

/** The size of a PNG, JPEG or WebP picture; undefined for anything else. */
export function readImageSize(bytes: Buffer): Size | undefined {
  let size: Size | undefined;

  if (bytes.length >= 24 && bytes.toString("latin1", 1, 4) === "PNG") {
    size = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    size = readJpegSize(bytes);
  } else if (bytes.toString("latin1", 8, 12) === "WEBP") {
    size = readWebpSize(bytes);
  }

  return size?.width && size.height ? size : undefined;
}
