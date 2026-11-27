/**
 * design-canvas core: every glyph the canvas draws, as paths.
 *
 * No icon library: a library icon takes its size from CSS classes, which a host project's cascade can break.
 * Each one sets `width` and `height` attributes, `shrink-0` and a fixed default, so no flex parent can squash it.
 *
 * Rules for adding one: 24x24 viewBox, `currentColor`, stroke 1.75 and no fill unless the glyph is solid,
 * round caps and joins.
 */

import type { CanvasDevice } from "./types";

type IconProps = {
  /** Both dimensions, in screen pixels. 16 is the toolbar's size; the frame chrome uses its own. */
  size?: number;
  className?: string;
};

function Svg({
  size = 16,
  className = "",
  children,
  fill = "none",
}: IconProps & { children: React.ReactNode; fill?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke={fill === "none" ? "currentColor" : "none"}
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

/** The press-highlights toggle: a cursor mid-click, because it marks where on a frame the press lands. */
export function IconCursorClick(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9.04 9.69a.5.5 0 0 1 .65-.65l11 4.5a.5.5 0 0 1-.07.95l-4.35 1.04a1 1 0 0 0-.74.74l-1.04 4.35a.5.5 0 0 1-.95.07z" />
      <path d="M13.8 4.1 12.4 6" />
      <path d="m5.1 8-2.7-.7" />
      <path d="m6.4 12.5-1.9 1.9" />
      <path d="M7.4 2.4l.7 2.7" />
    </Svg>
  );
}

export function IconMinus(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5 12h14" />
    </Svg>
  );
}

export function IconPlus(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

/** Open an evidence screenshot large: four corners pulled outward. */
export function IconExpand(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </Svg>
  );
}

/** Find on this tab: a magnifier. */
export function IconSearch(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </Svg>
  );
}

export function IconClose(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  );
}

export function IconLeft(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M15 5l-7 7 7 7" />
    </Svg>
  );
}

export function IconRight(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9 5l7 7-7 7" />
    </Svg>
  );
}

export function IconCheck(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 12.5l5 5L20 6.5" />
    </Svg>
  );
}

/** Shows or hides a side panel: a window with its left column marked. */
export function IconSidePanel(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M9.5 4.5v15" />
    </Svg>
  );
}

export function IconCopy(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="9" y="9" width="11" height="11" rx="2.5" />
      <path d="M15 5.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 5.5 15" />
    </Svg>
  );
}

/** Send to Agent: a paper plane leaving, the action of sending. */
/** Claude's mark, in its own color: the buttons that send to Claude. */
export function IconClaude({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path d="M5.06165 15.6692L9.27384 13.2178L9.35043 13.0029L9.27384 12.8835H9.06706L8.36248 12.8357C6.18861 12.7866 4.01578 12.6964 1.84507 12.5651L1.33195 12.4537L0.857117 11.8011L0.903068 11.4747L1.33195 11.1723L1.94463 11.228C4.30346 11.3872 6.65463 11.5464 8.99814 11.8011H9.35043L9.39638 11.6498L9.27384 11.5702L9.18194 11.4747L7.0835 9.99432C5.52116 8.95963 4.36472 8.06024 2.96321 7.06534L2.6339 6.63555L2.49604 5.69636L3.07809 5.02779L3.86692 5.0835L4.06604 5.13922C5.62072 6.41269 7.20604 7.6384 8.79136 8.8482L9.12067 9.13473L9.25087 9.03922L9.26618 8.96759L9.11301 8.71289C8.01784 6.6435 7.16009 5.03575 6.0496 3.1733L5.89643 2.60024C5.83516 2.36146 5.79687 2.16248 5.79687 1.92371L6.46316 0.984525L6.83843 0.857178L7.72682 0.984525L8.10209 1.31881C9.17428 3.9533 10.2158 6.03861 11.3416 8.34677L11.5637 9.11881L11.6403 9.35759H11.7858V9.22228C12.2836 6.50024 11.7858 3.9931 12.7202 1.63718L13.3865 1.1835L13.9073 1.44616L14.3361 2.08289L14.2749 2.48881C13.9915 4.57412 13.5703 6.6435 13.2027 8.71289H13.3865L13.6086 8.48208C14.7763 6.83458 16.0317 5.25621 17.3689 3.75432L17.8591 3.35636H18.7781L19.4597 4.40697L19.1533 5.48942C17.8421 7.11131 16.6492 8.83262 15.5845 10.639L15.6534 10.7425L15.8219 10.7266C17.6599 10.2729 19.5286 9.93861 21.3896 9.61228L22.1325 9.97044L22.2091 10.3366L21.9257 11.0847C19.6282 11.6578 17.3306 12.1513 15.0331 12.7164L14.9948 12.7482L15.0407 12.8039C17.1085 13.0109 19.3448 13.0427 21.1599 13.178L21.8645 13.6635L22.2857 14.2604L22.2091 14.7062L21.1369 15.2872C18.893 14.73 17.1621 14.3162 15.079 13.7749H14.9105V13.8784C16.5801 15.5658 18.4334 17.277 19.9192 18.7096L20.0341 19.2509L19.7431 19.6727L19.4367 19.6249C17.8744 18.4868 16.4499 17.1655 14.9948 15.8841H14.8799V16.0433L15.2781 16.6482C16.1512 18.0729 17.3 19.2349 17.4761 20.9223L17.323 21.2486L16.7869 21.4476L16.1895 21.3362C14.9178 19.5399 13.7467 17.6691 12.6819 15.7329L12.5517 15.8045L11.9543 22.538L11.671 22.8802L11.02 23.1429L10.4762 22.7131L10.1852 22.0206C10.6481 19.9213 11.0389 17.8055 11.357 15.6772L11.5101 15.0962L11.5025 15.0564L11.3799 15.0723C9.92257 17.2686 8.32876 19.3637 6.60867 21.3441L6.24106 21.5033L5.59775 21.1531L5.65902 20.5402L6.01897 19.9911C7.60428 17.9455 8.73009 16.2821 10.2618 14.4196V14.2684H10.2082L4.54087 18.0888L3.5376 18.2241L3.10107 17.8023L3.15468 17.1098L3.36146 16.887L5.06931 15.6692H5.06165Z" fill="#D97757" />
    </svg>
  );
}

/** Component (Lucide "component"): the Design System canvas, a project's shared parts. */
export function IconComponent(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M15.536 11.293a1 1 0 0 0 0 1.414l2.376 2.377a1 1 0 0 0 1.414 0l2.377-2.377a1 1 0 0 0 0-1.414l-2.377-2.377a1 1 0 0 0-1.414 0z" />
      <path d="M2.297 11.293a1 1 0 0 0 0 1.414l2.377 2.377a1 1 0 0 0 1.414 0l2.377-2.377a1 1 0 0 0 0-1.414L6.088 8.916a1 1 0 0 0-1.414 0z" />
      <path d="M8.916 17.912a1 1 0 0 0 0 1.415l2.377 2.376a1 1 0 0 0 1.414 0l2.377-2.376a1 1 0 0 0 0-1.415l-2.377-2.376a1 1 0 0 0-1.414 0z" />
      <path d="M8.916 4.674a1 1 0 0 0 0 1.414l2.377 2.376a1 1 0 0 0 1.414 0l2.377-2.376a1 1 0 0 0 0-1.414l-2.377-2.377a1 1 0 0 0-1.414 0z" />
    </Svg>
  );
}

export function IconSend(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M20.5 3.5 3.5 10.2l7 2.8 2.8 7z" />
      <path d="M20.5 3.5 10.5 13" />
    </Svg>
  );
}

export function IconTrash(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 7h16M9.5 7V5.5A1.5 1.5 0 0 1 11 4h2a1.5 1.5 0 0 1 1.5 1.5V7M6 7l1 12a1.5 1.5 0 0 0 1.5 1.5h7A1.5 1.5 0 0 0 17 19l1-12" />
    </Svg>
  );
}

/** The comment mode: a dashed rectangle, because dragging one is exactly what the mode does. */
export function IconComment(props: IconProps) {
  return (
    <Svg {...props}>
      <rect
        x="3.5"
        y="3.5"
        width="17"
        height="17"
        rx="3"
        strokeDasharray="4.5 3.2"
      />
    </Svg>
  );
}

/**
 * A comment, drawn as a bubble with a tail, for the switch to the waiting comments. The dashed rectangle is the
 * comment tool in the toolbar, a different thing.
 */
export function IconCommentBubble(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M20.5 12.25c0 4.15-3.8 7.25-8.5 7.25a9.6 9.6 0 01-2.4-.3L5 20.5l1.35-3.4A6.85 6.85 0 013.5 12.25C3.5 8.1 7.3 5 12 5s8.5 3.1 8.5 7.25z" />
    </Svg>
  );
}

/**
 * New screens, on the switch from the comments to the designs not yet looked at: four frames in a grid, the
 * canvas in miniature. Not `IconDesktop`, which the nearby device switch uses.
 */
export function IconFrames(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="3.5" width="7.5" height="7.5" rx="1.5" />
      <rect x="13.5" y="3.5" width="7.5" height="7.5" rx="1.5" />
      <rect x="3" y="14" width="7.5" height="7.5" rx="1.5" />
      <rect x="13.5" y="14" width="7.5" height="7.5" rx="1.5" />
    </Svg>
  );
}

/** Changed screens, on the switch to the frames whose picture changed since they were seen: a square with a pen. */
export function IconEdited(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
    </Svg>
  );
}

/** The disclosure mark on the canvas switcher: this control opens something. Rotates when it is open. */
export function IconChevron(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 9.5l6 5.5 6-5.5" />
    </Svg>
  );
}

/** On the Open button under every frame: out of the picture, back to the running page. */
export function IconOpenExternal(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 16L16 8M9.5 8H16v6.5" />
    </Svg>
  );
}

/** The three devices, for the switch above the tabs and the jumps under a frame. */
export function IconDesktop(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.5" y="4" width="19" height="12.5" rx="1.75" />
      <path d="M8.5 20.5h7M12 16.5v4" />
    </Svg>
  );
}

export function IconPhone(props: IconProps) {
  return (
    <Svg {...props}>
      {/* A speaker slit at the top and a button at the bottom: either alone does not read as a phone. */}
      <rect x="6.5" y="2" width="11" height="20" rx="2.5" />
      <path d="M10.5 5h3" />
      <circle cx="12" cy="18.75" r="1.15" />
    </Svg>
  );
}

export function IconTablet(props: IconProps) {
  return (
    <Svg {...props}>
      {/* Upright like the phone but nearly square, with only the button: the proportion is what tells it from the phone. */}
      <rect x="3.75" y="2.5" width="16.5" height="19" rx="2.25" />
      <circle cx="12" cy="18.25" r="1.15" />
    </Svg>
  );
}

/**
 * A device's glyph at the monitor's `size`. The tablet and phone glyphs are taller and narrower, so they are drawn one and two
 * pixels bigger to read the same size as the monitor beside them.
 */
export function IconDevice({ device, size = 16, className }: IconProps & { device: CanvasDevice }) {
  if (device === "phone") return <IconPhone size={size + 2} className={className} />;
  if (device === "tablet") return <IconTablet size={size + 1} className={className} />;
  return <IconDesktop size={size} className={className} />;
}

/**
 * Today's screen, under an exploration frame: flips an option to the screen it redesigns and back. A clock face,
 * because the frame it flips to is the one already shipped.
 */
export function IconToday(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="8.75" />
      <path d="M12 7.5V12l3 2" />
    </Svg>
  );
}

/**
 * Hold to see before, under a changed frame or Design System card: a picture split down the middle, one half plain and the other
 * hatched, the same picture before and after. Framed as the file's other square glyphs are (inset 3.5, corners 2.5).
 */
export function IconBefore(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
      <path d="M12 3.5v17" />
      <path d="M12 8l4.5-4.5" />
      <path d="M12 13l8.2-8.2" />
      <path d="M12 18l8.5-8.5" />
      <path d="M14.5 20.5l6-6" />
    </Svg>
  );
}

/** Refresh, on the notice that the canvas changed: two arrows chasing round a circle, the common reload glyph. */
export function IconRefresh(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M20 11.5A8 8 0 0 0 6.1 6.6L4 8.75" />
      <path d="M4 4.25v4.5h4.5" />
      <path d="M4 12.5a8 8 0 0 0 13.9 4.9L20 15.25" />
      <path d="M20 19.75v-4.5h-4.5" />
    </Svg>
  );
}

/** Liked, on an exploration option: a thumb up. */
export function IconLike(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M7 11v8H4.5A1.5 1.5 0 0 1 3 17.5v-5A1.5 1.5 0 0 1 4.5 11H7Z" />
      <path d="M7 11.5 11 4a2.5 2.5 0 0 1 2.4 3.2L12.8 10h4.9a2 2 0 0 1 1.95 2.45l-1.1 5A2 2 0 0 1 16.6 19H7" />
    </Svg>
  );
}

/** Disliked. The same glyph turned over, so the pair reads as one control rather than two ideas. */
export function IconDislike(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M7 13V5H4.5A1.5 1.5 0 0 0 3 6.5v5A1.5 1.5 0 0 0 4.5 13H7Z" />
      <path d="M7 12.5 11 20a2.5 2.5 0 0 0 2.4-3.2L12.8 14h4.9a2 2 0 0 0 1.95-2.45l-1.1-5A2 2 0 0 0 16.6 5H7" />
    </Svg>
  );
}

/** The hover-explanation mark. */
/** Something went wrong and needs the reviewer: a triangle with its mark. */
export function IconWarning(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M10.3 4.2 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9.5v4" />
      <path d="M12 16.75h.01" />
    </Svg>
  );
}

export function IconInfo(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 7.75h.01" />
    </Svg>
  );
}

/**
 * Work in progress, for a button that waits on a write. Three-quarters of a ring so the rotation is visible; the
 * caller spins it with `animate-spin`, because motion belongs to the place that owns the wait.
 */
export function IconSpinner(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3a9 9 0 1 0 9 9" />
    </Svg>
  );
}

/** An eye: what a control shows again, such as a note's highlight. */
export function IconEye(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.75" />
    </Svg>
  );
}

/** The eye struck through: what a control hides, such as a note's highlight. */
export function IconEyeOff(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M10.6 5.6A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a15.4 15.4 0 0 1-2.1 2.9" />
      <path d="M6.6 6.6C3.9 8.4 2.5 12 2.5 12s3.5 6.5 9.5 6.5a9.2 9.2 0 0 0 5.4-1.6" />
      <path d="M10.05 10.05a2.75 2.75 0 0 0 3.9 3.9" />
      <path d="M3 3l18 18" />
    </Svg>
  );
}

/** Settings, at the foot of the canvas switcher's menu: a gear. */
/** Home (Lucide "house"): the way back to the list of every canvas. */
export function IconHome(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
      <path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </Svg>
  );
}

export function IconSettings(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </Svg>
  );
}
