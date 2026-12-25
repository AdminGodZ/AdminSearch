// SHA-256 over four messages at once, as a small WebAssembly module that is
// assembled here instead of shipped as a binary. One thread hashes about
// four times as fast with it as in plain JavaScript, and far faster than
// through node:crypto, whose cost per call is higher than that of a hash.
//
// The module exports its `memory` and `compress(state, block, out)`. The
// arguments are byte addresses of vectors that hold the same 32-bit word of
// each of the four messages: 8 for a state, 16 for a block. `out` may be
// `state`.

// The round constants of FIPS 180-4.
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/** An unsigned number as WebAssembly writes it (LEB128). */
function uleb(value: number): number[] {
  return value < 128 ? [value] : [(value & 127) | 128, ...uleb(value >>> 7)];
}

function compressBody() {
  const code: number[] = [];
  const get = (local: number) => code.push(0x20, local);
  const set = (local: number) => code.push(0x21, local);
  const vector = (...opcode: number[]) => code.push(0xfd, ...opcode);
  const add = () => vector(0xae, 0x01);
  const xor = () => vector(0x51);
  /** Bits of the second value where the top one is 0, else of the first. */
  const select = () => vector(0x52);
  const load = (address: number, index: number) => {
    get(address);
    vector(0x00, 4, ...uleb(index * 16));
  };
  const shiftRight = (local: number, bits: number) => {
    get(local);
    code.push(0x41, bits);
    vector(0xad, 0x01);
  };
  const rotateRight = (local: number, bits: number) => {
    shiftRight(local, bits);
    get(local);
    code.push(0x41, 32 - bits);
    vector(0xab, 0x01);
    vector(0x50);
  };
  /** Three rotations combined, or two and a shift. */
  const sigma = (
    local: number,
    a: number,
    b: number,
    c: number,
    shift = false,
  ) => {
    rotateRight(local, a);
    rotateRight(local, b);
    xor();
    (shift ? shiftRight : rotateRight)(local, c);
    xor();
  };

  // Locals 0 to 2 are the arguments, then come the last 16 words of the
  // message schedule, the working variables a to h and a temporary.
  const [state, block, out] = [0, 1, 2];
  const w = (index: number) => 3 + (index % 16);
  let variables = [19, 20, 21, 22, 23, 24, 25, 26];
  const temporary = 27;

  for (let i = 0; i < 16; i++) {
    load(block, i);
    set(w(i));
  }
  variables.forEach((variable, i) => {
    load(state, i);
    set(variable);
  });

  K.forEach((constant, i) => {
    const [a, b, c, d, e, f, g, h] = variables;

    if (i >= 16) {
      get(w(i));
      sigma(w(i - 15), 7, 18, 3, true);
      add();
      get(w(i - 7));
      add();
      sigma(w(i - 2), 17, 19, 10, true);
      add();
      set(w(i));
    }

    // temporary = h + Sigma1(e) + choose(e, f, g) + constant + w
    get(h);
    sigma(e, 6, 11, 25);
    add();
    get(f);
    get(g);
    get(e);
    select();
    add();
    const bytes = [0, 8, 16, 24].map((shift) => (constant >>> shift) & 255);
    vector(0x0c, ...bytes, ...bytes, ...bytes, ...bytes);
    add();
    get(w(i));
    add();
    set(temporary);
    // d += temporary
    get(d);
    get(temporary);
    add();
    set(d);
    // h = temporary + Sigma0(a) + majority(a, b, c)
    get(temporary);
    sigma(a, 2, 13, 22);
    add();
    get(b);
    get(c);
    get(a);
    get(c);
    xor();
    select();
    add();
    set(h);
    variables = [h, a, b, c, d, e, f, g];
  });

  variables.forEach((variable, i) => {
    get(out);
    load(state, i);
    get(variable);
    add();
    vector(0x0b, 4, ...uleb(i * 16));
  });
  code.push(0x0b);

  // One group of 25 vector locals, then the code.
  return [1, 25, 0x7b, ...code];
}

function assemble() {
  const name = (text: string) => [text.length, ...Buffer.from(text)];
  const section = (id: number, content: number[]) => [
    id,
    ...uleb(content.length),
    ...content,
  ];
  const body = compressBody();

  return new Uint8Array([
    ...[0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
    // One function type with three i32 arguments, one function, one page.
    ...section(1, [1, 0x60, 3, 0x7f, 0x7f, 0x7f, 0]),
    ...section(3, [1, 0]),
    ...section(5, [1, 0, 1]),
    ...section(7, [2, ...name("memory"), 2, 0, ...name("compress"), 0, 0]),
    ...section(10, [1, ...uleb(body.length), ...body]),
  ]);
}

let compiled: WebAssembly.Module | undefined;

export function sha256Kernel() {
  compiled ??= new WebAssembly.Module(assemble());
  return compiled;
}

export type Sha256Kernel = {
  memory: WebAssembly.Memory;
  compress(state: number, block: number, out: number): void;
};
