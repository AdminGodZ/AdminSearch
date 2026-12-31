"use client";

import {
  ArrowLeftRight,
  Atom,
  Blocks,
  Bomb,
  Calculator,
  ChevronDown,
  Coins,
  Diamond,
  Dices,
  FerrisWheel,
  Grid2x2,
  Grid3x3,
  Guitar,
  Hourglass,
  type LucideIcon,
  Metronome,
  Palette,
  Shuffle,
  Spade,
  SquareStack,
  Timer,
  Wind,
  Worm,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  CardHeader,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import type { SuggestionNavigation } from "@/features/search/components/query-suggestions";
import type { Tool, ToolId } from "@/features/tools/lib/find-tool";

/** Keeps the results in place while the code of another tool loads. */
function Placeholder() {
  return <div className="-mx-2 mt-3 h-32 rounded-2xl bg-raised" />;
}

const BreathingTool = dynamic(
  () => import("@/features/tools/components/breathing-tool"),
  { loading: Placeholder },
);
const CalculatorTool = dynamic(
  () => import("@/features/tools/components/calculator-tool"),
  { loading: Placeholder },
);
const CoinTool = dynamic(
  () => import("@/features/tools/components/coin-tool"),
  { loading: Placeholder },
);
const ColorTool = dynamic(
  () => import("@/features/tools/components/color-tool"),
  { loading: Placeholder },
);
const ConverterTool = dynamic(
  () => import("@/features/tools/components/converter-tool"),
  { loading: Placeholder },
);
const DiceTool = dynamic(
  () => import("@/features/tools/components/dice-tool"),
  { loading: Placeholder },
);
const DreidelTool = dynamic(
  () => import("@/features/tools/components/dreidel-tool"),
  { loading: Placeholder },
);
const ElementsTool = dynamic(
  () => import("@/features/tools/components/elements-tool"),
  { loading: Placeholder },
);
const MetronomeTool = dynamic(
  () => import("@/features/tools/components/metronome-tool"),
  { loading: Placeholder },
);
const RandomTool = dynamic(
  () => import("@/features/tools/components/random-tool"),
  { loading: Placeholder },
);
const StopwatchTool = dynamic(
  () => import("@/features/tools/components/stopwatch-tool"),
  { loading: Placeholder },
);
const TimerTool = dynamic(
  () => import("@/features/tools/components/timer-tool"),
  { loading: Placeholder },
);
const TunerTool = dynamic(
  () => import("@/features/tools/components/tuner-tool"),
  { loading: Placeholder },
);
const WheelTool = dynamic(
  () => import("@/features/tools/components/wheel-tool"),
  { loading: Placeholder },
);

const TicTacToeGame = dynamic(
  () => import("@/features/tools/components/games/tic-tac-toe-game"),
  { loading: Placeholder },
);
const SnakeGame = dynamic(
  () => import("@/features/tools/components/games/snake-game"),
  { loading: Placeholder },
);
const MinesweeperGame = dynamic(
  () => import("@/features/tools/components/games/minesweeper-game"),
  { loading: Placeholder },
);
const MemoryGame = dynamic(
  () => import("@/features/tools/components/games/memory-game"),
  { loading: Placeholder },
);
const SolitaireGame = dynamic(
  () => import("@/features/tools/components/games/solitaire-game"),
  { loading: Placeholder },
);
const BlockBreakerGame = dynamic(
  () => import("@/features/tools/components/games/block-breaker-game"),
  { loading: Placeholder },
);
const ColorTilesGame = dynamic(
  () => import("@/features/tools/components/games/color-tiles-game"),
  { loading: Placeholder },
);

type ToolPanelProps = {
  tool: Tool;
  navigation: SuggestionNavigation;
};

const TOOL_ICONS = {
  calculator: Calculator,
  converter: ArrowLeftRight,
  timer: Hourglass,
  stopwatch: Timer,
  color: Palette,
  random: Shuffle,
  coin: Coins,
  dice: Dices,
  wheel: FerrisWheel,
  dreidel: Diamond,
  metronome: Metronome,
  tuner: Guitar,
  breathing: Wind,
  elements: Atom,
} satisfies Partial<Record<ToolId, LucideIcon>>;
const GAME_ICONS = {
  ticTacToe: Grid3x3,
  snake: Worm,
  minesweeper: Bomb,
  memory: SquareStack,
  solitaire: Spade,
  blockBreaker: Blocks,
  colorTiles: Grid2x2,
} satisfies Partial<Record<ToolId, LucideIcon>>;
/** The menu has either all tools or all games, as nobody mixes them up. */
const MENUS = [
  { label: "more", items: TOOL_ICONS },
  { label: "moreGames", items: GAME_ICONS },
] as const;

function Content({ navigation, tool }: ToolPanelProps) {
  switch (tool.id) {
    case "calculator":
      return <CalculatorTool calculation={tool.calculation} />;
    case "converter":
      return <ConverterTool start={tool} />;
    case "timer":
      return <TimerTool seconds={tool.seconds} />;
    case "stopwatch":
      return <StopwatchTool />;
    case "color":
      return <ColorTool color={tool.color} />;
    case "random":
      return <RandomTool from={tool.from} to={tool.to} />;
    case "coin":
      return <CoinTool />;
    case "dice":
      return <DiceTool dice={tool.dice} />;
    case "wheel":
      return <WheelTool isYesOrNo={tool.isYesOrNo} />;
    case "metronome":
      return <MetronomeTool bpm={tool.bpm} />;
    case "tuner":
      return <TunerTool instrument={tool.instrument} />;
    case "breathing":
      return <BreathingTool pattern={tool.pattern} />;
    case "dreidel":
      return <DreidelTool />;
    case "elements":
      return <ElementsTool navigation={navigation} />;
    case "ticTacToe":
      return <TicTacToeGame />;
    case "snake":
      return <SnakeGame />;
    case "minesweeper":
      return <MinesweeperGame />;
    case "memory":
      return <MemoryGame />;
    case "solitaire":
      return <SolitaireGame />;
    case "blockBreaker":
      return <BlockBreakerGame />;
    case "colorTiles":
      return <ColorTilesGame />;
  }
}

/** The tool a search asks for, with a menu to change to another one. */
export function ToolPanel({ navigation, tool }: ToolPanelProps) {
  const t = useTranslations("Tools");
  const id = useId();
  const [chosen, setChosen] = useState(tool);
  const menu = MENUS.find(({ items }) => chosen.id in items) ?? MENUS[0];
  const others = Object.entries(menu.items) as [ToolId, LucideIcon][];

  return (
    <CardShell labelledBy={`${id}-title`} className="pb-3">
      <CardHeader id={`${id}-title`} title={t(`names.${chosen.id}`)}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="-my-1 -mr-2 h-8 gap-1 pr-2 pl-3 text-[13px]"
            >
              {t(menu.label)}
              <ChevronDown className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {others.map(([other, Icon]) => (
              <DropdownMenuItem
                key={other}
                onSelect={() => setChosen({ id: other })}
                disabled={other === chosen.id}
                className="data-disabled:cursor-default data-disabled:bg-selected data-disabled:text-selected-foreground"
              >
                <Icon className="size-4.5" strokeWidth={1.75} />
                {t(`names.${other}`)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </CardHeader>
      <Content key={chosen.id} tool={chosen} navigation={navigation} />
    </CardShell>
  );
}
