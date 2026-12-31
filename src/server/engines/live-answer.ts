// The answer of an engine's AI, from the moment the engine is asked until it
// is complete. That takes longer than a search does, so it lives on its own:
// the search returns what is there, and whoever shows it follows the rest.
// It also holds the info box of the same page, which can miss the search too.

import { randomUUID } from "node:crypto";

import type { AiAnswer } from "../../features/search/types.ts";
import { identifyHiddenResults, identifyInfoBox } from "./hidden-links.ts";
import type { EngineAnswer, EngineInfoBox, EngineResult } from "./types.ts";

type AnswerState = AiAnswer["state"];

export class LiveAnswer {
  /** Not guessable: it tells what somebody searched for. */
  readonly id: string = randomUUID();
  #state: AnswerState = "waiting";
  #answer: EngineAnswer = { blocks: [], sources: [] };
  #infoBox?: EngineInfoBox;
  readonly #known = new Map<string, EngineResult>();
  #change = Promise.withResolvers<void>();

  get state() {
    return this.#state;
  }

  /** True when nothing will be added any more. */
  get isFinal() {
    return this.#state !== "waiting" && this.#state !== "writing";
  }

  /** What there is so far, with the addresses of sources that are known. */
  read(): EngineAnswer {
    return {
      blocks: this.#answer.blocks,
      sources: identifyHiddenResults(this.#answer.sources, [
        ...this.#known.values(),
      ]),
    };
  }

  /** The info box of the engine's page, once that is there. */
  readInfoBox(): EngineInfoBox | undefined {
    return identifyInfoBox(this.#infoBox, [...this.#known.values()]);
  }

  /** Resolves with the next change, at once after the last one. */
  changed(): Promise<void> {
    return this.isFinal ? Promise.resolve() : this.#change.promise;
  }

  /** Adds results of the same search, which can hold a source's address. */
  know(results: readonly EngineResult[]) {
    for (const result of results) {
      if (!result.hidden) this.#known.set(result.url, result);
    }
  }

  /** Has to come before the answer: nobody follows it after its end. */
  addInfoBox(infoBox: EngineInfoBox | undefined) {
    this.#infoBox = infoBox;
  }

  /** Takes over the versions of an answer until the last one. */
  async follow(versions: AsyncIterable<EngineAnswer>) {
    this.#update("writing");

    try {
      for await (const version of versions) {
        this.#answer = version;
        this.#update("writing");
      }

      this.finish("done");
    } catch {
      this.finish("incomplete");
    }
  }

  /** Ends the answer; without any text there is none. */
  finish(state: "done" | "incomplete" | "none") {
    if (this.isFinal) return;
    this.#update(this.#answer.blocks.length ? state : "none");
  }

  #update(state: AnswerState) {
    const { resolve } = this.#change;
    this.#state = state;
    this.#change = Promise.withResolvers();
    resolve();
  }
}
