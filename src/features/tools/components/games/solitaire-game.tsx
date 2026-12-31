"use client";

import {
  Club,
  Diamond,
  Heart,
  MousePointerClick,
  RotateCcw,
  Spade,
  Timer,
  Trophy,
  Undo2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { Kestrel } from "@/components/site/brand";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import {
  GameBar,
  GameFact,
  GameNote,
} from "@/features/tools/components/games/game-parts";
import { useBest } from "@/features/tools/components/games/use-best";
import { useSeconds } from "@/features/tools/components/games/use-seconds";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { formatDuration } from "@/features/tools/lib/duration";
import {
  type Card,
  canFinish,
  cardsAt,
  dealSolitaire,
  drawCards,
  findTarget,
  finishStep,
  hasWonSolitaire,
  isRed,
  KING,
  moveCards,
  type Pile,
  rankOf,
  type Solitaire,
  type Source,
  SUITS,
  suitOf,
  type Target,
} from "@/features/tools/lib/games/solitaire";
import { isMotionReduced } from "@/features/tools/lib/motion";
import { cn } from "@/lib/utils";

/** All sizes are parts of the width of the table. */
const GAP = 1.6;
const CARD_WIDTH = (100 - 6 * GAP) / 7;
const CARD_HEIGHT = CARD_WIDTH * 1.4;
const PILES_TOP = CARD_HEIGHT + 3;
const FAN = 6;
/** What can be seen of a card below another one. */
const OPEN_STEP = "max(4.4cqw, 18px)";
const CLOSED_STEP = "max(1.8cqw, 6px)";
/** Room for piles that grow, so that the results below stay where they are. */
const ROOM = { closed: 6, open: 5 };

const FIRST_DONE = 3;
const FINISH_MS = 70;
const DEAL_MS = 18;
/** Below this it is a click, in pixels. */
const DRAG = 5;

const SUIT_ICONS = [Spade, Heart, Diamond, Club];

type Place = {
  left: string;
  top: string;
  order: number;
  isOpen: boolean;
  /** Many cards at the same place would add up to a dark edge. */
  isFlat?: boolean;
  source?: Source;
};

function columnLeft(column: number) {
  return `${(column * (CARD_WIDTH + GAP)).toFixed(3)}cqw`;
}

function pileTop(closed: number, open: number) {
  return `calc(${PILES_TOP.toFixed(3)}cqw + ${closed} * ${CLOSED_STEP} + ${open} * ${OPEN_STEP})`;
}

function placeInPile({ closed }: Pile, index: number) {
  return pileTop(Math.min(index, closed), Math.max(index - closed, 0));
}

/** Where every card lies. */
function layOut(game: Solitaire) {
  const places = new Map<Card, Place>();
  game.stock.forEach((card, order) => {
    places.set(card, {
      left: columnLeft(0),
      top: "0px",
      order,
      isOpen: false,
      isFlat: true,
    });
  });
  const firstShown = game.waste.length - game.drawCount;
  game.waste.forEach((card, order) => {
    const fan = Math.max(order - Math.max(firstShown, 0), 0);
    places.set(card, {
      left: `calc(${columnLeft(1)} + ${fan * FAN}cqw)`,
      top: "0px",
      order,
      isOpen: true,
      isFlat: order < firstShown,
      source: order === game.waste.length - 1 ? { from: "waste" } : undefined,
    });
  });
  game.done.forEach((count, suit) => {
    for (let rank = 0; rank < count; rank += 1)
      places.set(suit * KING + rank, {
        left: columnLeft(FIRST_DONE + suit),
        top: "0px",
        order: rank,
        isOpen: true,
        isFlat: rank < count - 1,
        source: rank === count - 1 ? { from: "done", suit } : undefined,
      });
  });
  game.piles.forEach((pile, column) => {
    pile.cards.forEach((card, index) => {
      const isOpen = index >= pile.closed;
      places.set(card, {
        left: columnLeft(column),
        top: placeInPile(pile, index),
        order: index,
        isOpen,
        source: isOpen ? { from: "pile", pile: column, index } : undefined,
      });
    });
  });
  return places;
}

/** The cards that lie somewhere else than before. */
function findMoved(before: Solitaire, after: Solitaire) {
  const places = layOut(before);
  return new Set(
    [...layOut(after)].flatMap(([card, { left, top }]) => {
      const old = places.get(card);
      return old?.left === left && old.top === top ? [] : [card];
    }),
  );
}

function CardFace({ card, rank }: { card: Card; rank: string }) {
  const Icon = SUIT_ICONS[suitOf(card)];

  return (
    <span
      className={cn(
        "absolute inset-0 rounded-[1.6cqw] bg-raised",
        isRed(card) ? "text-fall" : "text-foreground",
      )}
    >
      <span className="absolute inset-x-[8%] top-[0.7cqw] flex items-center justify-between text-[max(2.9cqw,14px)] leading-none font-semibold tracking-[-0.04em]">
        {rank}
        <Icon className="size-[max(2.2cqw,10px)] fill-current" />
      </span>
      <Icon
        className="absolute bottom-[8%] left-1/2 size-[52%] -translate-x-1/2 fill-current"
        strokeWidth={1.5}
      />
    </span>
  );
}

function CardBack() {
  return (
    <span className="absolute inset-0 flex items-center justify-center rounded-[1.6cqw] bg-primary text-primary-foreground/30 dark:bg-[color-mix(in_oklab,var(--primary)_42%,var(--background))] dark:text-foreground/30">
      <Kestrel className="size-[52%]" />
    </span>
  );
}

export default function SolitaireGame() {
  const t = useTranslations("Tools");
  const [drawCount, setDrawCount] = useState<1 | 3>(1);
  /** All positions so far, the current one last. Empty until there is a browser. */
  const [history, setHistory] = useState<Solitaire[]>([]);
  const [isDealing, setIsDealing] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [dragged, setDragged] = useState<{ cards: readonly Card[] }>();
  /** They fly above the others. */
  const [moved, setMoved] = useState<ReadonlySet<Card>>(new Set());
  const table = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    x: number;
    y: number;
    source: Source;
    isMoving: boolean;
  }>(undefined);
  /** The click after a drag means nothing. */
  const wasDragged = useRef(false);

  const game = history.at(-1);
  const moves = Math.max(history.length - 1, 0);
  const isWon = game !== undefined && hasWonSolitaire(game);
  const { resetSeconds, seconds } = useSeconds(moves > 0 && !isWon);
  const { best, report } = useBest(`solitaire.${drawCount}`, "least");
  const ranks = t("solitaire.ranks").split(" ");
  const rankNames = t("solitaire.rankNames").split(" ");

  const restart = (count = drawCount) => {
    setDrawCount(count);
    setHistory([dealSolitaire(count)]);
    setIsFinishing(false);
    setIsDealing(!isMotionReduced());
    resetSeconds();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: The first cards are dealt as soon as there is a browser.
  useEffect(() => restart(), []);

  useEffect(() => {
    if (!isDealing) return;
    // One picture with all cards on the stock, from where they fly.
    const timeout = window.setTimeout(() => setIsDealing(false), 60);
    return () => window.clearTimeout(timeout);
  }, [isDealing]);

  useEffect(() => {
    if (isWon) report(Math.max(seconds, 1));
  }, [isWon, report, seconds]);

  const play = (next: Solitaire | undefined) => {
    if (!game || !next) return;
    setMoved(findMoved(game, next));
    setHistory([...history, next]);
  };
  const undo = () => {
    const before = history.at(-2);
    if (!game || !before || isWon || isFinishing) return;
    setMoved(findMoved(game, before));
    setHistory(history.slice(0, -1));
  };

  useEffect(() => {
    if (!isFinishing || !game) return;
    if (isWon) {
      setIsFinishing(false);
      return;
    }
    const timeout = window.setTimeout(() => play(finishStep(game)), FINISH_MS);
    return () => window.clearTimeout(timeout);
  });

  const click = (source: Source | undefined) => {
    if (wasDragged.current || !game || !source || isFinishing) return;
    const target = findTarget(game, source);
    if (target) play(moveCards(game, source, target));
  };

  const grab = (event: PointerEvent, source: Source | undefined) => {
    wasDragged.current = false;
    if (!source || event.button !== 0 || isFinishing) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      source,
      isMoving: false,
    };
  };

  const pull = (event: PointerEvent) => {
    const current = drag.current;
    if (!current || !game) return;
    const x = event.clientX - current.x;
    const y = event.clientY - current.y;
    if (!current.isMoving) {
      if (Math.hypot(x, y) < DRAG) return;
      current.isMoving = true;
      wasDragged.current = true;
      setDragged({ cards: cardsAt(game, current.source) });
    }
    table.current?.style.setProperty("--x", `${x}px`);
    table.current?.style.setProperty("--y", `${y}px`);
  };

  const drop = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    drag.current = undefined;
    setDragged(undefined);
    if (!current?.isMoving || !game || !table.current) return;
    const area = table.current.getBoundingClientRect();
    const card = event.currentTarget.getBoundingClientRect();
    const column =
      (((card.left - area.left) / area.width) * 100) / (CARD_WIDTH + GAP);
    // Closer to the row at the top than to the piles.
    const isAbove =
      ((card.top - area.top) / area.width) * 100 < CARD_HEIGHT * 0.6;
    // Between two piles, the closer one comes first.
    const near = [Math.floor(column), Math.ceil(column)].sort(
      (a, b) => Math.abs(a - column) - Math.abs(b - column),
    );
    const targets: Target[] = [
      ...(isAbove && column > FIRST_DONE - 1 ? [{ to: "done" as const }] : []),
      ...near.flatMap((pile) =>
        pile >= 0 && pile < 7 ? [{ to: "pile" as const, pile }] : [],
      ),
    ];
    for (const target of targets) {
      const next = moveCards(game, current.source, target);
      if (next) {
        play(next);
        return;
      }
    }
  };

  const places = game && layOut(game);
  const highest = Math.max(
    ...(game?.piles ?? []).map(({ cards, closed }) =>
      Math.max(cards.length - closed - 1, 0),
    ),
    ROOM.open,
  );

  return (
    <>
      <ToolStage className="bg-selected p-2.5 max-sm:p-2 dark:bg-background">
        <div className="@container">
          <div
            ref={table}
            className="relative select-none"
            style={{
              height: `calc(${pileTop(ROOM.closed, highest)} + ${CARD_HEIGHT.toFixed(3)}cqw)`,
              // Cards are never above the rest of the page.
              isolation: "isolate",
            }}
          >
            <Slot column={0} className="z-60 bg-transparent">
              <button
                type="button"
                aria-label={
                  game?.stock.length
                    ? t("solitaire.draw", { count: game.stock.length })
                    : t("solitaire.turn")
                }
                onClick={() => {
                  if (!game || isFinishing) return;
                  if (game.stock.length || game.waste.length)
                    play(drawCards(game));
                }}
                className="flex size-full cursor-pointer items-center justify-center rounded-[1.6cqw] text-selected-foreground/60 transition-colors hover:bg-hover"
              >
                {game?.waste.length && !game.stock.length ? (
                  <RotateCcw className="size-[36%]" strokeWidth={1.75} />
                ) : null}
              </button>
            </Slot>
            <Slot column={0} />
            {SUIT_ICONS.map((Icon, suit) => (
              <Slot key={SUITS[suit]} column={FIRST_DONE + suit}>
                <Icon className="size-[46%] fill-current opacity-25" />
              </Slot>
            ))}
            {Array.from({ length: 7 }, (_, column) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: A pile is its place.
              <Slot key={column} column={column} isPile />
            ))}
            {places
              ? Array.from({ length: SUITS.length * KING }, (_, card) => {
                  const place = places.get(card);
                  if (!place) return null;
                  const { isFlat, isOpen, order, source } = place;
                  const position = dragged?.cards.indexOf(card) ?? -1;
                  const isDragged = position >= 0;
                  const suit = SUITS[suitOf(card)];
                  const style: CSSProperties = {
                    width: `${CARD_WIDTH.toFixed(3)}cqw`,
                    height: `${CARD_HEIGHT.toFixed(3)}cqw`,
                    left: isDealing ? columnLeft(0) : place.left,
                    top: isDealing ? "0px" : place.top,
                    zIndex: isDragged
                      ? 200 + position
                      : order + (moved.has(card) ? 100 : 1),
                    ...(isDragged ? { translate: "var(--x) var(--y)" } : {}),
                    ...(moves === 0 && !isDealing && source
                      ? {
                          transitionDelay: `${(source.from === "pile" ? source.pile : 0) * DEAL_MS}ms`,
                        }
                      : {}),
                  };
                  const className = cn(
                    "absolute rounded-[1.6cqw] duration-200 ease-out motion-reduce:transition-none",
                    // Thin edges keep the cards of a pile apart.
                    !isFlat &&
                      (isOpen
                        ? "shadow-raised dark:shadow-[0_-1px_0_rgb(255_255_255/0.14)]"
                        : "shadow-[0_-1px_0_rgb(255_255_255/0.3)]"),
                    isDragged
                      ? "shadow-pop transition-none"
                      : "transition-[left,top,translate]",
                  );
                  if (!isOpen || !source)
                    return (
                      <span
                        // biome-ignore lint/suspicious/noArrayIndexKey: The number is the card.
                        key={card}
                        className={cn(className, "pointer-events-none")}
                        style={style}
                      >
                        {isOpen ? (
                          <CardFace
                            card={card}
                            rank={ranks[rankOf(card) - 1]}
                          />
                        ) : (
                          <CardBack />
                        )}
                      </span>
                    );
                  return (
                    <button
                      // biome-ignore lint/suspicious/noArrayIndexKey: The number is the card.
                      key={card}
                      type="button"
                      aria-label={t("solitaire.card", {
                        rank: rankNames[rankOf(card) - 1],
                        suit: t(`solitaire.suits.${suit}`),
                      })}
                      onClick={() => click(source)}
                      onPointerDown={(event) => grab(event, source)}
                      onPointerMove={pull}
                      onPointerUp={drop}
                      onPointerCancel={() => {
                        drag.current = undefined;
                        setDragged(undefined);
                      }}
                      className={cn(
                        className,
                        "cursor-grab touch-none",
                        isDragged && "cursor-grabbing",
                      )}
                      style={style}
                    >
                      <CardFace card={card} rank={ranks[rankOf(card) - 1]} />
                    </button>
                  );
                })
              : null}
          </div>
        </div>
        {game && canFinish(game) && !isFinishing ? (
          <Button
            variant="solid"
            onClick={() => setIsFinishing(true)}
            className="appear absolute bottom-4 left-1/2 z-10 -translate-x-1/2"
          >
            {t("solitaire.finish")}
          </Button>
        ) : null}
        {isWon ? (
          <GameNote
            takesFocus
            title={t("games.won")}
            action={t("games.again")}
            onAction={() => restart()}
          >
            {t("memory.result", {
              moves,
              time: formatDuration(Math.max(seconds, 1)),
            })}
            {best === undefined ? null : (
              <> · {t("games.best", { result: formatDuration(best) })}</>
            )}
          </GameNote>
        ) : null}
      </ToolStage>
      <GameBar onRestart={() => restart()}>
        <Select
          value={String(drawCount)}
          onValueChange={(value) => restart(value === "3" ? 3 : 1)}
        >
          <SelectTrigger
            aria-label={t("solitaire.drawCount")}
            className="mr-2 h-9 shrink-0"
          >
            {t(drawCount === 1 ? "solitaire.drawOne" : "solitaire.drawThree")}
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="1">{t("solitaire.drawOne")}</SelectItem>
            <SelectItem value="3">{t("solitaire.drawThree")}</SelectItem>
          </SelectContent>
        </Select>
        <GameFact icon={<Timer />} label={t("games.time")}>
          {formatDuration(seconds)}
        </GameFact>
        <GameFact
          icon={<MousePointerClick />}
          label={t("memory.moves")}
          className="max-[23rem]:hidden"
        >
          {moves}
        </GameFact>
        {best === undefined ? null : (
          <GameFact
            icon={<Trophy />}
            label={t("games.bestLabel")}
            className="max-sm:hidden"
          >
            {formatDuration(best)}
          </GameFact>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("solitaire.undo")}
          title={t("solitaire.undo")}
          aria-disabled={!moves || isWon || isFinishing}
          onClick={undo}
          className="ml-auto size-9 aria-disabled:opacity-40 [&+button]:ml-0"
        >
          <Undo2 className="size-4.5" strokeWidth={1.75} />
        </Button>
      </GameBar>
    </>
  );
}

/** A place where cards can lie. */
function Slot({
  children,
  className,
  column,
  isPile = false,
}: {
  children?: ReactNode;
  className?: string;
  column: number;
  isPile?: boolean;
}) {
  return (
    <div
      className={cn(
        "absolute flex items-center justify-center rounded-[1.6cqw] bg-hover text-selected-foreground",
        className,
      )}
      style={{
        width: `${CARD_WIDTH.toFixed(3)}cqw`,
        height: `${CARD_HEIGHT.toFixed(3)}cqw`,
        left: columnLeft(column),
        top: isPile ? `${PILES_TOP.toFixed(3)}cqw` : 0,
      }}
    >
      {children}
    </div>
  );
}
