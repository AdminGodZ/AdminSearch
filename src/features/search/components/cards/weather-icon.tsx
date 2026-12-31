import { describeSky, type Sky } from "@/features/search/lib/weather";
import { cn } from "@/lib/utils";

const RAYS = [0, 45, 90, 135, 180, 225, 270, 315];
const CLOUD =
  "M8.6 21.5a5.3 5.3 0 0 1-.7-10.55 8 8 0 0 1 15.3-1.4 6 6 0 0 1 .3 11.95Z";

/** A picture of the weather; empty when nobody knows what it looks like. */
export function WeatherIcon({
  className,
  sky: name,
  style,
}: {
  className?: string;
  sky?: string;
  style?: React.CSSProperties;
}) {
  const sky = describeSky(name);

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 32"
      className={cn("size-8 shrink-0", className)}
      style={style}
    >
      {sky ? <Picture sky={sky} /> : null}
    </svg>
  );
}

function Picture({ sky }: { sky: Sky }) {
  const { cloud, falls, hasFog, hasLightning, hasWind, light } = sky;
  const isLow = Boolean(falls);

  return (
    <>
      {light ? (
        <Light
          light={light}
          transform={
            cloud === undefined
              ? undefined
              : cloud === "small"
                ? "translate(-3.5 -3) scale(0.95)"
                : `translate(6.4 ${isLow ? -3 : -0.6}) scale(0.72)`
          }
        />
      ) : null}
      {cloud ? (
        <path
          d={CLOUD}
          className="fill-cloud"
          transform={
            cloud === "small"
              ? "translate(9 9.2) scale(0.74)"
              : `translate(0 ${isLow ? -2.5 : 2.2})`
          }
        />
      ) : null}
      {falls ? <Falls falls={falls} hasLightning={hasLightning} /> : null}
      {hasFog || hasWind ? (
        <path
          d={
            hasFog
              ? "M6 10.5h20M8.5 16h15M6 21.5h20"
              : "M5 12.5h14.5a3 3 0 1 0-2.6-4.5M5 17.5h19.5a3.2 3.2 0 1 1-2.8 4.8"
          }
          className="fill-none stroke-cloud"
          strokeWidth={2.6}
          strokeLinecap="round"
        />
      ) : null}
    </>
  );
}

function Light({
  light,
  transform,
}: {
  light: "sun" | "moon";
  transform?: string;
}) {
  return (
    <g transform={transform} className="fill-foreground stroke-foreground">
      {light === "moon" ? (
        <path
          stroke="none"
          d="M13.6 6.2a10.2 10.2 0 1 0 12.3 13.2A8.8 8.8 0 0 1 13.6 6.2Z"
        />
      ) : (
        <>
          <circle cx={16} cy={16} r={6.4} stroke="none" />
          {RAYS.map((angle) => (
            <path
              key={angle}
              d="M16 6.2V4"
              strokeWidth={2.2}
              strokeLinecap="round"
              transform={`rotate(${angle} 16 16)`}
            />
          ))}
        </>
      )}
    </g>
  );
}

const PLACES = [10, 16, 22];

function Falls({
  falls,
  hasLightning,
}: {
  falls: NonNullable<Sky["falls"]>;
  hasLightning?: true;
}) {
  return PLACES.map((x, index) => {
    const isMiddle = index === 1;
    if (hasLightning && isMiddle) {
      return (
        <path
          key={x}
          d="M17.4 20.2 12.8 26h3l-1 4.6 5-6.2h-3.2l1.8-4.2Z"
          className="fill-foreground"
        />
      );
    }
    if (falls === "drizzle" && isMiddle) return null;

    const y = isMiddle ? 26.4 : 24.4;
    const isFlake = falls === "snow" || (falls === "mix" && !isMiddle);

    return (
      <g
        key={x}
        className="fill-none stroke-rain"
        strokeWidth={isFlake ? 1.3 : 2.2}
        strokeLinecap="round"
      >
        {isFlake ? (
          [0, 60, 120].map((angle) => (
            <path
              key={angle}
              d={`M${x} ${y - 2.3}v4.6`}
              transform={`rotate(${angle} ${x} ${y})`}
            />
          ))
        ) : (
          <path d={`M${x + 0.7} ${y - 1.8} ${x - 0.7} ${y + 1.8}`} />
        )}
      </g>
    );
  });
}
