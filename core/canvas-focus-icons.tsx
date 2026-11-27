/**
 * design-canvas core: the two glyphs of review mode, drawn to the rules of `icons.tsx` (24x24, `currentColor`, stroke 1.75,
 * round caps and joins). In a file of their own so the review row can import them without importing the mode itself.
 */

type IconProps = { size?: number; className?: string };

function Svg({ size = 16, className = "", children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {children}
    </svg>
  );
}

/** Open review mode: four corners pointing out, as a video player's full-screen control. */
export function IconFullScreen(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />
    </Svg>
  );
}

/** Close review mode: the same four corners pointing in, as a video player's exit from full screen. */
export function IconExitFullScreen(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9 4v4a1 1 0 0 1-1 1H4M20 9h-4a1 1 0 0 1-1-1V4M15 20v-4a1 1 0 0 1 1-1h4M4 15h4a1 1 0 0 1 1 1v4" />
    </Svg>
  );
}

/** Show on Canvas: one ring and four short marks reaching out from it, the item found on the canvas. */
export function IconLocate(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="7" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </Svg>
  );
}
