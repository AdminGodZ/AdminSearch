"use client";

import {
  ArrowLeftRight,
  Calculator,
  ChevronDown,
  Coins,
  Dices,
  FerrisWheel,
  Guitar,
  Hourglass,
  type LucideIcon,
  Metronome,
  Palette,
  Shuffle,
  Timer,
  Wind,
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

const ICONS: Record<ToolId, LucideIcon> = {
  calculator: Calculator,
  converter: ArrowLeftRight,
  timer: Hourglass,
  stopwatch: Timer,
  color: Palette,
  random: Shuffle,
  coin: Coins,
  dice: Dices,
  wheel: FerrisWheel,
  metronome: Metronome,
  tuner: Guitar,
  breathing: Wind,
};

function Content({ tool }: { tool: Tool }) {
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
  }
}

/** The tool a search asks for, with a menu to change to another one. */
export function ToolPanel({ tool }: { tool: Tool }) {
  const t = useTranslations("Tools");
  const id = useId();
  const [chosen, setChosen] = useState(tool);

  return (
    <CardShell labelledBy={`${id}-title`} className="pb-3">
      <CardHeader id={`${id}-title`} title={t(`names.${chosen.id}`)}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="-my-1 -mr-2 h-8 gap-1 pr-2 pl-3 text-[13px]"
            >
              {t("more")}
              <ChevronDown className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(Object.keys(ICONS) as ToolId[]).map((other) => {
              const Icon = ICONS[other];
              return (
                <DropdownMenuItem
                  key={other}
                  onSelect={() => setChosen({ id: other })}
                  disabled={other === chosen.id}
                  className="data-disabled:cursor-default data-disabled:bg-selected data-disabled:text-selected-foreground"
                >
                  <Icon className="size-4.5" strokeWidth={1.75} />
                  {t(`names.${other}`)}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </CardHeader>
      <Content key={chosen.id} tool={chosen} />
    </CardShell>
  );
}
