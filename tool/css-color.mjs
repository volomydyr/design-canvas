/**
 * design-canvas — one reader for every CSS color a browser reports, as sRGB `[r, g, b, a]` (r, g, b 0 to 255, a 0 to 1).
 *
 *   rgbaOf(text)   rgb() and rgba() (commas or spaces, numbers or percentages), #rgb, #rgba, #rrggbb, #rrggbbaa, hsl(), hsla(),
 *                  hwb(), lab(), lch(), oklab(), oklch(), color(<space> ...) for srgb, srgb-linear, display-p3, a98-rgb,
 *                  prophoto-rgb, rec2020, xyz, xyz-d50 and xyz-d65, color-mix(in <space>, ...), `transparent`, `black` and
 *                  `white`; the first color in the text is read, so a gradient's stop or a shadow's color reads too. Null for
 *                  anything else (`currentcolor`, a variable, an unknown space): a color that cannot be read is never guessed.
 *   colorsIn(text) every color in a text, in order (a gradient's stops), each as `rgbaOf` reads it.
 *
 * A color outside sRGB (a wide-gamut display-p3 or oklch value) is clipped to sRGB, as the contrast math reads sRGB. The
 * conversions are CSS Color 4's (D50 for lab and lch, Bradford to D65, OKLab by its own matrices).
 *
 * DELETE WITH: the design-canvas/ folder.
 */

const NUMBER = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
/** One color expression: a function call with up to one nested level of parentheses, a hex value, or a keyword. */
const COLOR = new RegExp(
  String.raw`\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*[^()]*\)|\bcolor-mix\((?:[^()]|\([^()]*\))*\)|#[0-9a-f]{3,8}\b|\b(?:transparent|black|white)\b`,
  "gi",
);

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const multiply = (m, [a, b, c]) => m.map((row) => row[0] * a + row[1] * b + row[2] * c);

/* ------------------------------------------------------------------ transfer functions and matrices (CSS Color 4) */

const srgbToLinear = (v) => {
  const abs = Math.abs(v);
  return abs <= 0.04045 ? v / 12.92 : Math.sign(v) * ((abs + 0.055) / 1.055) ** 2.4;
};
const linearToSrgb = (v) => {
  const abs = Math.abs(v);
  return abs > 0.0031308 ? Math.sign(v) * (1.055 * abs ** (1 / 2.4) - 0.055) : 12.92 * v;
};
const XYZ65_TO_LSRGB = [
  [12831 / 3959, -329 / 214, -1974 / 3959],
  [-851781 / 878810, 1648619 / 878810, 36519 / 878810],
  [705 / 12673, -2585 / 12673, 705 / 667],
];
const LSRGB_TO_XYZ65 = [
  [506752 / 1228815, 87881 / 245763, 12673 / 70218],
  [87098 / 409605, 175762 / 245763, 12673 / 175545],
  [7918 / 409605, 87881 / 737289, 1001167 / 1053270],
];
const D50_TO_D65 = [
  [0.955473421488075, -0.02309845494876471, 0.06325924320057072],
  [-0.0283697093338637, 1.0099953980813041, 0.021041441191917323],
  [0.012314014864481998, -0.020507649298898964, 1.330365926242124],
];
const D65_TO_D50 = [
  [1.0479297925449969, 0.022946870601609652, -0.05019226628920524],
  [0.02962780877005599, 0.9904344267538799, -0.017073799063418826],
  [-0.009243040646204504, 0.015055191490298152, 0.7518742814281371],
];
const D50_WHITE = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];
const P3_TO_XYZ65 = [
  [608311 / 1250200, 189793 / 714400, 198249 / 1000160],
  [35783 / 156275, 247089 / 357200, 198249 / 2500400],
  [0, 32229 / 714400, 5220557 / 5000800],
];
const REC2020_TO_XYZ65 = [
  [63426534 / 99577255, 20160776 / 139408157, 47086771 / 278816314],
  [26158966 / 99577255, 472592308 / 697040785, 8267143 / 139408157],
  [0, 19567812 / 697040785, 295819943 / 278816314],
];
const A98_TO_XYZ65 = [
  [573536 / 994567, 263643 / 1420810, 187206 / 994567],
  [591459 / 1989134, 6239551 / 9945670, 374412 / 4972835],
  [53769 / 1989134, 351524 / 4972835, 4929758 / 4972835],
];
const PROPHOTO_TO_XYZ50 = [
  [0.7977666449006423, 0.13518129740053308, 0.0313477341283922],
  [0.2880748288194013, 0.711835234241873, 0.00008993693872564],
  [0, 0, 0.8251046025104602],
];

/** Linear-light sRGB from each color space this reader knows, as `[r, g, b]` 0 to 1 (unclipped). */
const toLinearSrgb = {
  srgb: (c) => c.map(srgbToLinear),
  "srgb-linear": (c) => c,
  "display-p3": (c) => multiply(XYZ65_TO_LSRGB, multiply(P3_TO_XYZ65, c.map(srgbToLinear))),
  rec2020: (c) => {
    const [alpha, beta] = [1.09929682680944, 0.018053968510807];
    const lin = (v) => {
      const abs = Math.abs(v);
      return abs < beta * 4.5 ? v / 4.5 : Math.sign(v) * ((abs + alpha - 1) / alpha) ** (1 / 0.45);
    };
    return multiply(XYZ65_TO_LSRGB, multiply(REC2020_TO_XYZ65, c.map(lin)));
  },
  "a98-rgb": (c) => multiply(XYZ65_TO_LSRGB, multiply(A98_TO_XYZ65, c.map((v) => Math.sign(v) * Math.abs(v) ** (563 / 256)))),
  "prophoto-rgb": (c) => {
    const lin = (v) => (Math.abs(v) <= 16 / 512 ? v / 16 : Math.sign(v) * Math.abs(v) ** 1.8);
    return multiply(XYZ65_TO_LSRGB, multiply(D50_TO_D65, multiply(PROPHOTO_TO_XYZ50, c.map(lin))));
  },
  xyz: (c) => multiply(XYZ65_TO_LSRGB, c),
  "xyz-d65": (c) => multiply(XYZ65_TO_LSRGB, c),
  "xyz-d50": (c) => multiply(XYZ65_TO_LSRGB, multiply(D50_TO_D65, c)),
  lab: ([L, a, b]) => {
    const [kappa, epsilon] = [24389 / 27, 216 / 24389];
    const f1 = (L + 16) / 116;
    const f0 = a / 500 + f1;
    const f2 = f1 - b / 200;
    const xyz = [f0 ** 3 > epsilon ? f0 ** 3 : (116 * f0 - 16) / kappa, L > kappa * epsilon ? f1 ** 3 : L / kappa, f2 ** 3 > epsilon ? f2 ** 3 : (116 * f2 - 16) / kappa];
    return multiply(XYZ65_TO_LSRGB, multiply(D50_TO_D65, xyz.map((v, k) => v * D50_WHITE[k])));
  },
  oklab: ([L, a, b]) => {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  },
};
/** The way back, for mixing in a space: linear-light sRGB to each rectangular space color-mix() names. */
const fromLinearSrgb = {
  srgb: (c) => c.map(linearToSrgb),
  "srgb-linear": (c) => c,
  xyz: (c) => multiply(LSRGB_TO_XYZ65, c),
  "xyz-d65": (c) => multiply(LSRGB_TO_XYZ65, c),
  "xyz-d50": (c) => multiply(D65_TO_D50, multiply(LSRGB_TO_XYZ65, c)),
  lab: (c) => {
    const [kappa, epsilon] = [24389 / 27, 216 / 24389];
    const xyz = multiply(D65_TO_D50, multiply(LSRGB_TO_XYZ65, c)).map((v, k) => v / D50_WHITE[k]);
    const f = xyz.map((v) => (v > epsilon ? Math.cbrt(v) : (kappa * v + 16) / 116));
    return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])];
  },
  oklab: ([r, g, b]) => {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  },
};

/* ------------------------------------------------------------------ reading the text */

/** A hue in degrees from a number with an optional angle unit. */
const hueOf = (token) => {
  const hit = new RegExp(`^(${NUMBER})(deg|grad|rad|turn)?$`, "i").exec(token);
  if (!hit) return token.toLowerCase() === "none" ? 0 : NaN;
  const value = Number(hit[1]);
  const unit = (hit[2] ?? "deg").toLowerCase();
  return unit === "grad" ? value * 0.9 : unit === "rad" ? (value * 180) / Math.PI : unit === "turn" ? value * 360 : value;
};
/** A number, or a percentage scaled by `percent` (the value 100% stands for); `none` is 0. */
const numberOf = (token, percent = 1) => {
  if (token === undefined) return NaN;
  if (token.toLowerCase() === "none") return 0;
  const hit = new RegExp(`^(${NUMBER})(%)?$`, "i").exec(token);
  if (!hit) return NaN;
  return hit[2] ? (Number(hit[1]) / 100) * percent : Number(hit[1]);
};
/** An alpha value, 1 when absent. */
const alphaOf = (token) => (token === undefined ? 1 : clamp01(numberOf(token, 1)));

/** A function's arguments: `[channels, alpha]`, the commas and the slash of either syntax read alike; `legacy`: a fourth value is alpha. */
const argsOf = (inner, legacy) => {
  const [main, slash] = inner.split("/");
  const parts = main.split(/[\s,]+/).filter(Boolean);
  if (slash !== undefined) return [parts, slash.trim() || undefined];
  return legacy && parts.length === 4 ? [parts.slice(0, 3), parts[3]] : [parts, undefined];
};

/** sRGB `[r, g, b, a]` 0 to 255 from linear-light channels, clipped to sRGB, or null when a channel is not a number. */
const fromLinear = (linear, alpha) => toBytes(linear.map(linearToSrgb), alpha);
/** sRGB `[r, g, b, a]` 0 to 255 from gamma-encoded channels 0 to 1, clipped, at a millionth of a step. */
const toBytes = (channels, alpha) => {
  if (!channels.every(Number.isFinite) || !Number.isFinite(alpha)) return null;
  return [...channels.map((v) => Math.round(clamp01(v) * 255 * 1e6) / 1e6), alpha];
};

const hslToSrgb = (h, s, l) => {
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
};
const hwbToSrgb = (h, w, b) => {
  if (w + b >= 1) return [w / (w + b), w / (w + b), w / (w + b)];
  return hslToSrgb(h, 1, 0.5).map((v) => v * (1 - w - b) + w);
};
const polar = (L, C, H) => [L, C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180)];

/** One color function or hex value, as `{ space, channels, alpha }` in a space `toLinearSrgb` knows, or null. */
function readOne(text) {
  const source = text.trim();
  const lower = source.toLowerCase();
  if (lower === "transparent") return { space: "srgb", channels: [0, 0, 0], alpha: 0 };
  if (lower === "black") return { space: "srgb", channels: [0, 0, 0], alpha: 1 };
  if (lower === "white") return { space: "srgb", channels: [1, 1, 1], alpha: 1 };
  if (lower.startsWith("#")) {
    const hex = lower.slice(1);
    if (![3, 4, 6, 8].includes(hex.length) || /[^0-9a-f]/.test(hex)) return null;
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    const [r, g, b, a = 255] = full.match(/../g).map((pair) => parseInt(pair, 16));
    return { space: "srgb", channels: [r / 255, g / 255, b / 255], alpha: a / 255 };
  }
  const call = /^([a-z-]+)\(([\s\S]*)\)$/i.exec(source);
  if (!call) return null;
  const name = call[1].toLowerCase();
  if (name === "color-mix") return mixOf(call[2]);
  const [parts, alphaToken] = argsOf(call[2], /^(?:rgba?|hsla?)$/.test(name));
  const alpha = alphaOf(alphaToken);
  if (name === "color") {
    const space = String(parts[0] ?? "").toLowerCase();
    if (!toLinearSrgb[space] || ["lab", "oklab"].includes(space) || parts.length !== 4) return null;
    return { space, channels: parts.slice(1).map((one) => numberOf(one, 1)), alpha };
  }
  if (parts.length !== 3) return null;
  const [x, y, z] = parts;
  if (name === "rgb" || name === "rgba") return { space: "srgb", channels: [x, y, z].map((one) => numberOf(one, 255) / 255), alpha };
  if (name === "hsl" || name === "hsla") return { space: "srgb", channels: hslToSrgb(((hueOf(x) % 360) + 360) % 360, clamp01(numberOf(y, 100) / 100), clamp01(numberOf(z, 100) / 100)), alpha };
  if (name === "hwb") return { space: "srgb", channels: hwbToSrgb(((hueOf(x) % 360) + 360) % 360, clamp01(numberOf(y, 100) / 100), clamp01(numberOf(z, 100) / 100)), alpha };
  if (name === "lab") return { space: "lab", channels: [numberOf(x, 100), numberOf(y, 125), numberOf(z, 125)], alpha };
  if (name === "lch") return { space: "lab", channels: polar(numberOf(x, 100), Math.max(0, numberOf(y, 150)), hueOf(z)), alpha };
  if (name === "oklab") return { space: "oklab", channels: [numberOf(x, 1), numberOf(y, 0.4), numberOf(z, 0.4)], alpha };
  if (name === "oklch") return { space: "oklab", channels: polar(numberOf(x, 1), Math.max(0, numberOf(y, 0.4)), hueOf(z)), alpha };
  return null;
}

/** The rectangular space a color-mix() interpolation space is mixed in: a polar space by its rectangular form. */
const MIX_SPACES = { srgb: "srgb", "srgb-linear": "srgb-linear", xyz: "xyz", "xyz-d65": "xyz-d65", "xyz-d50": "xyz-d50", lab: "lab", oklab: "oklab", lch: "lab", oklch: "oklab", hsl: "srgb", hwb: "srgb" };

/** color-mix(in <space>, <color> [p%], <color> [p%]), mixed with premultiplied alpha as CSS Color 5 does. */
function mixOf(inner) {
  const pieces = [];
  let depth = 0;
  let start = 0;
  for (let k = 0; k < inner.length; k += 1) {
    if (inner[k] === "(") depth += 1;
    else if (inner[k] === ")") depth -= 1;
    else if (inner[k] === "," && depth === 0) {
      pieces.push(inner.slice(start, k).trim());
      start = k + 1;
    }
  }
  pieces.push(inner.slice(start).trim());
  if (pieces.length !== 3) return null;
  const space = MIX_SPACES[(/^in\s+([a-z0-9-]+)/i.exec(pieces[0])?.[1] ?? "").toLowerCase()];
  if (!space) return null;
  const sides = pieces.slice(1).map((piece) => {
    const share = new RegExp(`(?:^|\\s)(${NUMBER})%(?=\\s|$)`).exec(piece);
    const color = share ? piece.replace(share[0], " ").trim() : piece;
    return { color: readOne(color), share: share ? Number(share[1]) / 100 : null };
  });
  if (sides.some((side) => !side.color)) return null;
  let [p1, p2] = sides.map((side) => side.share);
  if (p1 === null && p2 === null) [p1, p2] = [0.5, 0.5];
  else if (p1 === null) p1 = 1 - p2;
  else if (p2 === null) p2 = 1 - p1;
  const total = p1 + p2;
  if (!(total > 0)) return null;
  const scale = Math.min(1, total);
  [p1, p2] = [p1 / total, p2 / total];
  const [a, b] = sides.map(({ color }) => ({ channels: fromLinearSrgb[space](toLinearSrgb[color.space](color.channels)), alpha: color.alpha }));
  const alpha = a.alpha * p1 + b.alpha * p2;
  const channels = [0, 1, 2].map((k) => (alpha > 0 ? (a.channels[k] * a.alpha * p1 + b.channels[k] * b.alpha * p2) / alpha : a.channels[k] * p1 + b.channels[k] * p2));
  return { space, channels, alpha: alpha * scale };
}

/** A CSS color as sRGB `[r, g, b, a]` (r, g, b 0 to 255, a 0 to 1), the first color in the text; null when none can be read. */
export function rgbaOf(text) {
  for (const hit of String(text ?? "").matchAll(COLOR)) {
    const read = readOne(hit[0]);
    if (!read) return null;
    return read.space === "srgb" ? toBytes(read.channels, read.alpha) : fromLinear(toLinearSrgb[read.space](read.channels), read.alpha);
  }
  return null;
}

/** Every color in a text (a gradient's stops), in order, as `rgbaOf` reads each; one that cannot be read is left out. */
export function colorsIn(text) {
  return [...String(text ?? "").matchAll(COLOR)].map((hit) => rgbaOf(hit[0])).filter(Boolean);
}
