"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  GameBar,
  LevelSelect,
} from "@/features/tools/components/games/game-parts";
import { ToolStage } from "@/features/tools/components/tool-stage";
import {
  type Board,
  chooseCell,
  EMPTY_BOARD,
  freeCells,
  type Mark,
  nextMark,
  OPPONENTS,
  type Opponent,
  otherMark,
  placeMark,
  winningLine,
} from "@/features/tools/lib/games/tic-tac-toe";
import { draw } from "@/features/tools/lib/random";
import { cn } from "@/lib/utils";

/** An answer in no time looks as if nothing had happened. */
const THINKING_MS = 450;

function MarkShape({ mark, className }: { mark: Mark; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      strokeWidth="3.5"
      strokeLinecap="round"
      className={cn(
        mark === "x" ? "stroke-primary" : "stroke-brand",
        className,
      )}
    >
      {mark === "x" ? (
        <path d="M5 5 19 19M19 5 5 19" />
      ) : (
        <circle cx="12" cy="12" r="7.5" />
      )}
    </svg>
  );
}

export default function TicTacToeGame() {
  const t = useTranslations("Tools");
  const [opponent, setOpponent] = useState<Opponent>("medium");
  const [board, setBoard] = useState<Board>(EMPTY_BOARD);
  /** The mark of the reader. The computer has the other one. */
  const [own, setOwn] = useState<Mark>("x");
  const [wins, setWins] = useState({ x: 0, o: 0 });

  const line = winningLine(board);
  const winner = line && board[line[0]];
  const isOver = Boolean(line) || !freeCells(board).length;
  const turn = nextMark(board);
  const isComputersTurn = opponent !== "friend" && !isOver && turn !== own;

  const place = (cell: number) => {
    const next = placeMark(board, cell);
    setBoard(next);
    if (winningLine(next)) setWins({ ...wins, [turn]: wins[turn] + 1 });
  };

  useEffect(() => {
    if (!isComputersTurn) return;
    const timeout = window.setTimeout(
      () => place(chooseCell(board, opponent, draw)),
      THINKING_MS,
    );
    return () => window.clearTimeout(timeout);
  });

  const restart = (part: { opponent?: Opponent; own?: Mark } = {}) => {
    setBoard(EMPTY_BOARD);
    if (part.opponent) setOpponent(part.opponent);
    if (part.own) setOwn(part.own);
    // The score is one of another match.
    if (part.opponent || part.own) setWins({ x: 0, o: 0 });
  };

  const nameOf = (mark: Mark) =>
    opponent === "friend"
      ? mark.toUpperCase()
      : mark === own
        ? t("ticTacToe.you")
        : t("ticTacToe.computer");
  let status = t("ticTacToe.turn", { mark: turn.toUpperCase() });
  if (winner)
    status =
      opponent === "friend"
        ? t("ticTacToe.wins", { mark: winner.toUpperCase() })
        : winner === own
          ? t("games.won")
          : t("games.lost");
  else if (isOver) status = t("ticTacToe.draw");
  else if (opponent !== "friend")
    status = isComputersTurn
      ? t("ticTacToe.computersTurn")
      : t("ticTacToe.yourTurn");

  return (
    <>
      <ToolStage className="flex items-center gap-x-8 gap-y-3 p-4 max-sm:flex-col">
        <div className="grid w-full max-w-60 shrink-0 grid-cols-3 gap-1.5">
          {board.map((mark, cell) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: A cell is its place.
              key={cell}
              type="button"
              aria-label={t("ticTacToe.cell", {
                column: (cell % 3) + 1,
                mark: mark?.toUpperCase() ?? t("ticTacToe.empty"),
                row: Math.floor(cell / 3) + 1,
              })}
              aria-disabled={Boolean(mark) || isOver || isComputersTurn}
              onClick={() => {
                if (!mark && !isOver && !isComputersTurn) place(cell);
              }}
              className={cn(
                "flex aspect-square items-center justify-center rounded-xl bg-muted transition-[background-color,opacity] duration-200",
                line?.includes(cell) && "bg-selected",
                isOver && !line?.includes(cell) && "opacity-50",
                !mark &&
                  !isOver &&
                  !isComputersTurn &&
                  "cursor-pointer hover:bg-accent",
              )}
            >
              {mark ? (
                <MarkShape
                  mark={mark}
                  className="size-[62%] animate-in duration-200 ease-out zoom-in-50"
                />
              ) : null}
            </button>
          ))}
        </div>
        <div className="flex w-full min-w-0 flex-1 flex-col gap-4">
          <p
            role="status"
            className="text-[26px] leading-8 tracking-[-0.03em] text-balance max-sm:text-center"
          >
            {status}
          </p>
          <div className="flex gap-1.5 *:flex-auto sm:*:flex-1">
            {(["x", "o"] as const).map((mark) => (
              <div
                key={mark}
                className={cn(
                  "flex items-center gap-2 rounded-xl bg-muted px-2.5 py-2.5 transition-colors sm:gap-2.5 sm:px-3",
                  !isOver && turn === mark && "bg-selected",
                )}
              >
                <MarkShape mark={mark} className="size-5 shrink-0 sm:size-6" />
                <span className="min-w-0 flex-1 truncate text-[13px] sm:text-sm">
                  {opponent === "friend" ? null : nameOf(mark)}
                </span>
                <span className="text-lg leading-6 tabular-nums">
                  <span className="sr-only">
                    {t("ticTacToe.winsOf", { name: nameOf(mark) })}{" "}
                  </span>
                  {wins[mark]}
                </span>
              </div>
            ))}
          </div>
          {/* Always there, so that nothing moves when a game ends. */}
          <Button
            variant="solid"
            onClick={() => restart()}
            className={cn(
              "max-sm:w-full sm:self-start",
              !isOver && "invisible",
            )}
          >
            {t("games.again")}
          </Button>
        </div>
      </ToolStage>
      <GameBar onRestart={() => restart()}>
        <LevelSelect
          levels={OPPONENTS}
          value={opponent}
          onChange={(next) => restart({ opponent: next })}
        />
        {opponent === "friend" ? null : (
          <Button
            variant="ghost"
            onClick={() => restart({ own: otherMark(own) })}
            className="h-9 px-3 text-[13px]"
          >
            {own === "x" ? t("ticTacToe.playO") : t("ticTacToe.playX")}
          </Button>
        )}
      </GameBar>
    </>
  );
}
