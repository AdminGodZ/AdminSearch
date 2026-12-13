export class ResponseTooLargeError extends Error {
  constructor(limit: number) {
    super(`upstream response larger than ${limit} bytes`);
    this.name = "ResponseTooLargeError";
  }
}

export async function discardBody(body: ReadableStream<Uint8Array> | null) {
  try {
    await body?.cancel();
  } catch {
    // The connection is dropped either way.
  }
}

/** Reads a body up to `limit` bytes and cancels the stream beyond that. */
export async function readLimitedBody(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<Buffer<ArrayBuffer>> {
  if (!body) {
    return Buffer.alloc(0);
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    size += value.byteLength;

    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw new ResponseTooLargeError(limit);
    }

    chunks.push(value);
  }

  return Buffer.concat(chunks, size);
}
