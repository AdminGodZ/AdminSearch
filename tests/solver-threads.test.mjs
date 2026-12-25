import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { sha256Kernel } from "../src/server/engines/sha256-simd.ts";
import { solveOnThreads } from "../src/server/engines/solver-threads.ts";

test("each unit of work goes to one thread, and all answers arrive", async () => {
  const answers = await solveOnThreads(
    ({ units }, { claim, found }) => {
      for (let unit = claim(); unit < units; unit = claim()) found(unit);
    },
    { units: 500 },
    500,
  );

  assert.deepEqual(
    answers.sort((a, b) => a - b),
    Array.from({ length: 500 }, (_, unit) => unit),
  );
});

test("the threads stop once there are enough answers", async () => {
  const endless = (_input, { claim, found }) => {
    for (;;) found(claim());
  };
  assert.equal((await solveOnThreads(endless, null, 3)).length, 3);
});

test("a search that runs out of work or time ends without an answer", async () => {
  assert.deepEqual(await solveOnThreads(() => {}, null), []);

  const started = performance.now();
  const stuck = () => {
    for (;;);
  };
  assert.deepEqual(await solveOnThreads(stuck, null, 1, 50), []);
  assert.ok(performance.now() - started < 1_000);
});

test("a thread that cannot start leaves no unhandled rejection", async () => {
  const unhandled = [];
  const listener = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", listener);
  let reads = 0;
  const input = {
    // Copied for each thread; the second copy fails.
    get value() {
      reads += 1;
      if (reads === 1) return 1;
      // By now the first thread has failed.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
      throw new Error("cannot start");
    },
  };
  await assert.rejects(
    solveOnThreads(() => {
      throw new Error("broken");
    }, input),
    // With one thread there is no second copy.
    /cannot start|broken/u,
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  process.off("unhandledRejection", listener);
  assert.deepEqual(unhandled, []);
});

test("an error on a thread is passed on", async () => {
  await assert.rejects(
    solveOnThreads(() => {
      throw new RangeError("broken");
    }, null),
    { name: "RangeError", message: "broken" },
  );
});

test("the kernel hashes four different messages like node:crypto", () => {
  const { memory, compress } = new WebAssembly.Instance(sha256Kernel()).exports;
  const words = new Int32Array(memory.buffer);
  const start = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ];
  // Two blocks each, so that a state is used in place as well.
  const messages = ["a", "b", "c", "d"].map((letter) =>
    Buffer.from(letter.repeat(100)),
  );

  start.forEach((word, i) => {
    words.fill(word, i * 4, i * 4 + 4);
  });
  for (const offset of [0, 64]) {
    messages.forEach((message, lane) => {
      const padded = Buffer.alloc(128);
      message.copy(padded);
      padded[message.length] = 0x80;
      padded.writeUInt32BE(message.length * 8, 124);
      for (let i = 0; i < 16; i++) {
        words[32 + i * 4 + lane] = padded.readInt32BE(offset + i * 4);
      }
    });
    compress(0, 128, 0);
  }

  messages.forEach((message, lane) => {
    const hash = Buffer.alloc(32);
    for (let i = 0; i < 8; i++) hash.writeInt32BE(words[i * 4 + lane], i * 4);
    assert.equal(
      hash.toString("hex"),
      createHash("sha256").update(message).digest("hex"),
    );
  });
});
