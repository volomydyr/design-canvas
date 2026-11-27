"use client";

/**
 * design-canvas core: the canvas's Settings, the second level of the canvas switcher's menu. One list, so a new setting is one more
 * entry in `SETTINGS`: the theme, the sound when the agent finishes, and the way to share feedback.
 *
 * Every color here is solid: what the menu's white at an opacity drew on its surface, hsl(180 15% 5.5%).
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { MOTION_STYLE, PANEL_MOTION, PANEL_SURFACE, useDismissOnOutside, useOpenState } from "./canvas-motion";
import { cn } from "./cn";
import { type ThemeChoice, useCanvasTheme } from "./canvas-theme";
import { previewSound, soundSupported, useSoundSetting } from "./finish-sound";
import { EvidenceLarge } from "./canvas-frame";
import { IconCheck, IconLeft, IconOpenExternal, IconRight, IconSettings } from "./icons";

/** The menu's row, in solid colors: the quiet words, lighter on hover and focus. */
export const MENU_ROW =
  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[0.8125rem] font-medium text-[rgb(182_183_183)] outline-none transition-colors hover:bg-[rgb(27_31_31)] hover:text-white focus-visible:bg-[rgb(27_31_31)] focus-visible:text-white focus-visible:ring-1 focus-visible:ring-[rgb(109_112_112)]";
/** A line under a row's words. */
const LINE = "mt-0.5 block text-[0.75rem] font-normal leading-snug text-[rgb(121_124_124)]";
/** A group's small label. */
const LABEL = "px-3 pb-1 pt-3 text-[0.75rem] font-semibold text-[rgb(121_124_124)]";
/** The icon box at a row's end, the same width for a check, a switch or a link mark. */
const END = "ml-auto grid shrink-0 place-items-center";

export const FEEDBACK_URL = "https://t.me/+RzzmoFVG5awzYjIy";
export const LIGHT_COMING = "Coming with light mode";
export const NO_SOUND = "This browser cannot play sounds";

const THEMES: Array<{ choice: ThemeChoice; label: string }> = [
  { choice: "dark", label: "Dark" },
  { choice: "light", label: "Light" },
  { choice: "system", label: "Match My Computer" },
];

function ThemeSetting() {
  const { choice, lightReady, setChoice } = useCanvasTheme();
  /* Until a light theme is registered, the canvas is dark whatever is stored, and the light choices say they are coming. */
  const shown: ThemeChoice = lightReady ? choice : "dark";
  return (
    <div role="group" aria-label="Theme" data-canvas-setting="theme">
      <div className={LABEL}>Theme</div>
      {THEMES.map((one) => {
        const coming = one.choice !== "dark" && !lightReady;
        const on = shown === one.choice;
        return (
          <button
            key={one.choice}
            type="button"
            role="menuitemradio"
            aria-checked={on}
            className={cn(MENU_ROW, on && "text-white")}
            data-canvas-menu-item=""
            data-canvas-theme-choice={one.choice}
            onClick={() => {
              if (!coming) setChoice(one.choice);
            }}
          >
            <span className="min-w-0">
              <span className="block">{one.label}</span>
              {coming ? <span className={LINE}>{LIGHT_COMING}</span> : null}
            </span>
            <span className={cn(END, "h-4 w-4")}>{on ? <IconCheck size={16} className="text-white" /> : null}</span>
          </button>
        );
      })}
    </div>
  );
}

/* The row sits under the "Sound" label, so its visible words leave that word out; the switch's name keeps the full phrase. */
const SOUND_NAME = "Sound when Claude finishes";

function SoundSetting() {
  const [on, setOn] = useSoundSetting();
  const supported = soundSupported();
  const shownOn = on && supported;
  return (
    <div data-canvas-setting="sound">
      <div className={LABEL}>Sound</div>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={shownOn}
        aria-label={supported ? SOUND_NAME : `${SOUND_NAME}. ${NO_SOUND}`}
        className={MENU_ROW}
        data-canvas-menu-item=""
        data-canvas-sound-switch=""
        onClick={() => {
          if (!supported) return;
          const next = !on;
          setOn(next);
          /* The press is the gesture a browser asks for: the preview also unlocks the sound for later. */
          if (next) previewSound();
        }}
      >
        <span className="min-w-0">
          <span className="block">When Claude finishes</span>
          {supported ? null : <span className={LINE}>{NO_SOUND}</span>}
        </span>
        <span
          className={cn(END, "relative h-[18px] w-8 rounded-full transition-colors", shownOn ? "bg-white" : "bg-[rgb(46_50_50)]")}
          aria-hidden
        >
          <span
            className={cn(
              "absolute top-[3px] h-3 w-3 rounded-full transition-[left,background-color]",
              shownOn ? "left-[17px] bg-[hsl(180_15%_5.5%)]" : "left-[3px] bg-[rgb(182_183_183)]",
            )}
          />
        </span>
      </button>
    </div>
  );
}

function FeedbackSetting() {
  return (
    <div data-canvas-setting="feedback">
      <span className="mx-3 my-1.5 block h-px bg-[rgb(32_36_36)]" />
      <a
        href={FEEDBACK_URL}
        target="_blank"
        rel="noreferrer"
        role="menuitem"
        className={MENU_ROW}
        data-canvas-menu-item=""
        data-canvas-feedback=""
      >
        <span className="min-w-0">
          <span className="block">Share Feedback</span>
          <span className={LINE}>Join our Telegram community and tell us what you like, miss or dislike</span>
        </span>
        <span className={cn(END, "h-4 w-4")}>
          <IconOpenExternal size={16} />
        </span>
      </a>
    </div>
  );
}

/* A small surprise: one row that opens the canvas's picture viewer on five photos of a dog, then folds away for good in this
   browser once the viewer closes. The photos are bundled with the page (tool/app/easter/, copied into dist/). */
const PAMMY_KEY = "design-canvas:pammy-seen";
const PAMMY = [1, 2, 3, 4, 5].map((n) => ({ file: `pammy-${n}.webp`, w: 480, h: 640, name: "Pammy", src: `/_canvas/pammy-${n}.webp` }));
/* After the viewer closes: a short pause, the row says the dog is reviewed, then it folds away slowly. */
const REVIEWED_AFTER_MS = 500;
const REVIEWED_HOLD_MS = 1500;
const FOLD_MS = 600;

function PammySetting() {
  /* shown: the row as it first appears. reviewed: the viewer has closed and the row says so for a moment. folding: it folds
     away. gone: never shown again in this browser. */
  const [phase, setPhase] = useState<"shown" | "reviewed" | "folding" | "gone">(() => {
    try {
      return window.localStorage.getItem(PAMMY_KEY) === "1" ? "gone" : "shown";
    } catch {
      return "shown";
    }
  });
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((one) => window.clearTimeout(one)), []);
  if (phase === "gone") return null;
  const later = (ms: number, then: () => void) => timers.current.push(window.setTimeout(then, ms));
  const done = () => {
    setOpen(false);
    try {
      window.localStorage.setItem(PAMMY_KEY, "1");
    } catch {
      /* Without storage it goes away for this visit only. */
    }
    later(REVIEWED_AFTER_MS, () => setPhase("reviewed"));
    later(REVIEWED_AFTER_MS + REVIEWED_HOLD_MS, () => setPhase("folding"));
    later(REVIEWED_AFTER_MS + REVIEWED_HOLD_MS + FOLD_MS + 50, () => setPhase("gone"));
  };
  /* Next on the last photo closes the viewer rather than starting over. */
  const step = (index: number) => {
    if (at === PAMMY.length - 1 && index === 0) done();
    else setAt(index);
  };
  const reviewed = phase !== "shown";
  const folding = phase === "folding";
  return (
    <div
      data-canvas-setting="pammy"
      data-canvas-pammy-phase={phase}
      className="grid transition-[grid-template-rows,opacity] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
      style={{ transitionDuration: `${FOLD_MS}ms`, gridTemplateRows: folding ? "0fr" : "1fr", opacity: folding ? 0 : 1 }}
    >
      <div className="min-h-0 overflow-hidden">
        <span className="mx-3 my-1.5 block h-px bg-[rgb(32_36_36)]" />
        <button
          type="button"
          role="menuitem"
          className={MENU_ROW}
          data-canvas-menu-item=""
          data-canvas-pammy=""
          onClick={() => {
            if (reviewed) return;
            setAt(0);
            setOpen(true);
          }}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={PAMMY[0].src} alt="" className="h-6 w-6 shrink-0 rounded-full object-cover" draggable={false} />
            {/* The count changes in place: the old words fade out as the new ones fade in. */}
            <span className="relative grid">
              <span className="col-start-1 row-start-1 transition-opacity motion-reduce:transition-none" style={{ ...MOTION_STYLE, opacity: reviewed ? 0 : 1 }}>
                1 unreviewed dog
              </span>
              <span className="col-start-1 row-start-1 transition-opacity motion-reduce:transition-none" style={{ ...MOTION_STYLE, opacity: reviewed ? 1 : 0 }} aria-hidden={!reviewed}>
                0 unreviewed dogs
              </span>
            </span>
          </span>
          <span className={cn(END, "relative h-4 w-4")}>
            <span className="absolute inset-0 transition-opacity motion-reduce:transition-none" style={{ ...MOTION_STYLE, opacity: reviewed ? 0 : 1 }}>
              <IconRight size={16} />
            </span>
            <span className="absolute inset-0 transition-opacity motion-reduce:transition-none" style={{ ...MOTION_STYLE, opacity: reviewed ? 1 : 0 }}>
              <IconCheck size={16} />
            </span>
          </span>
        </button>
      </div>
      {open ? <EvidenceLarge canvas="" items={PAMMY} at={at} onAt={step} onClose={done} counted="Pammy" /> : null}
    </div>
  );
}

/** The settings, in order. One more setting is one more entry. */
export const SETTINGS: Array<{ id: string; Setting: () => React.ReactElement }> = [
  { id: "theme", Setting: ThemeSetting },
  { id: "sound", Setting: SoundSetting },
  { id: "feedback", Setting: FeedbackSetting },
  { id: "pammy", Setting: PammySetting },
];

/** The second level: the way back with its title, then every setting. Without `onBack`, the title alone heads the list. */
export function SettingsLevel({ onBack, backRef }: { onBack?: () => void; backRef?: React.Ref<HTMLButtonElement> }) {
  return (
    <div data-canvas-settings="">
      {onBack ? <button
        ref={backRef}
        type="button"
        aria-label="Back to canvases"
        className={cn(MENU_ROW, "text-white")}
        data-canvas-menu-item=""
        data-canvas-settings-back=""
        onClick={onBack}
      >
        <span className="grid h-4 w-4 shrink-0 place-items-center">
          <IconLeft size={16} />
        </span>
        <span className="font-semibold">Settings</span>
      </button> : <div className="px-3 py-2.5 text-[0.8125rem] font-semibold text-white">Settings</div>}
      {SETTINGS.map(({ id, Setting }) => (
        <Setting key={id} />
      ))}
    </div>
  );
}

/** The menu's items, in order, as the arrow keys move through them. */
export const menuItemsIn = (panel: HTMLElement | null) => (panel ? [...panel.querySelectorAll<HTMLElement>("[data-canvas-menu-item]")] : []);

/**
 * The settings on a page with no canvas switcher (the list of all canvases): a round gear button opening the same list in a panel
 * under it. Escape or a press outside closes it; the arrows move through the items; opened from the keyboard, the first item takes
 * the focus.
 */
export function SettingsButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [present, shown] = useOpenState(open);
  const ref = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const focusFirst = useRef(false);
  const close = useCallback(() => setOpen(false), []);
  useDismissOnOutside(open, ref, close);
  useEffect(() => {
    if (!shown || !focusFirst.current) return;
    focusFirst.current = false;
    menuItemsIn(panel.current)[0]?.focus();
  }, [shown]);
  return (
    <div ref={ref} className={cn("relative", className)} data-canvas-settings-button="">
      <button
        type="button"
        aria-label="Settings"
        aria-expanded={open}
        aria-haspopup="menu"
        className="grid h-9 w-9 place-items-center rounded-full bg-[rgb(32_38_38)] text-[rgb(182_183_183)] outline-none transition-colors hover:bg-[rgb(44_50_50)] hover:text-white focus-visible:ring-1 focus-visible:ring-[rgb(109_112_112)]"
        onClick={(event) => {
          if (!open && event.detail === 0) focusFirst.current = true;
          setOpen((was) => !was);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" || open) return;
          event.preventDefault();
          focusFirst.current = true;
          setOpen(true);
        }}
      >
        <IconSettings size={16} />
      </button>
      {present ? (
        <div
          ref={panel}
          role="menu"
          data-open={shown}
          style={MOTION_STYLE}
          className={cn("absolute right-0 top-[calc(100%+12px)] z-10 w-[min(320px,calc(100vw-40px))] origin-top-right p-2", PANEL_SURFACE, PANEL_MOTION)}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            const items = menuItemsIn(panel.current);
            const at = items.indexOf(document.activeElement as HTMLElement);
            items[(at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
          }}
        >
          <SettingsLevel />
        </div>
      ) : null}
    </div>
  );
}
