/**
 * design-canvas: the pictures the agent shows with a question or an answer in a note's box, so an option about a look carries
 * something to look at.
 *
 *   --ask-picture <file>          a picture under the words of the question (or of the answer) this run writes; repeatable
 *   --option-picture <n>:<file>   a picture on option n of its --options-file (1 is the first); repeatable, any number per option
 *
 * Each file is checked here first, as the page checks a reviewer's picture: what it is from its own bytes (a PNG, JPEG, WebP or
 * GIF), 50 MB at most, any number of them, and a plain file name kept as its name. A refusal says why and writes nothing. Once every
 * other check of the run has passed, the pictures are copied into the canvas's waiting folder (`comments/<slug>/.pending/`) under a
 * token each, and the request names the tokens; the route checks each again and moves it beside the comment, numbered with the
 * reviewer's. They stay on this machine like the rest of the comment, and go with it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { MAX_ATTACHMENT_BYTES, nameProblem, PENDING_FOLDER, pictureOf } from "../core/attachment-files.mjs";

/** Every value a repeatable flag was given, in order; a flag with nothing after it gives null. */
const valuesOf = (argv, name) => argv.flatMap((one, at) => (one === `--${name}` ? [argv[at + 1] === undefined || argv[at + 1].startsWith("--") ? null : argv[at + 1]] : []));

/** One file checked as a picture: its bytes, its kind and the name it keeps, or why not. */
function checked(file, flag) {
  if (file === null) return { error: `--${flag} needs a file after it` };
  let size;
  try {
    const stat = statSync(file);
    if (!stat.isFile()) return { error: `--${flag}: ${file} is not a file` };
    size = stat.size;
  } catch (error) {
    return { error: `--${flag}: ${file} cannot be read (${error.code ?? error.message})` };
  }
  if (size > MAX_ATTACHMENT_BYTES) return { error: `--${flag}: ${file} is over 50 MB, the most a picture may be` };
  const bytes = readFileSync(file);
  const picture = pictureOf(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length));
  if (!picture) return { error: `--${flag}: ${file} is not a picture: a PNG, JPEG, WebP or GIF, read from the file's own bytes` };
  const name = path.basename(file);
  const problem = nameProblem(name);
  if (problem) return { error: `--${flag}: ${file}: ${problem}` };
  return { bytes, ext: picture.ext, name };
}

/**
 * The pictures this run's flags name, all checked: `{ words, options, any }` (`options` holds one list per option), or `{ error }`.
 * `options` are the run's options, or null when it offers none.
 */
export function agentPictureFlags(argv, options) {
  const words = [];
  for (const file of valuesOf(argv, "ask-picture")) {
    const one = checked(file, "ask-picture");
    if (one.error) return one;
    words.push(one);
  }
  const given = valuesOf(argv, "option-picture");
  const each = (options ?? []).map(() => []);
  if (given.length > 0 && options === null) return { error: "--option-picture goes with the options it shows (--options-file)" };
  for (const value of given) {
    const found = value === null ? null : /^(\d+):(.+)$/.exec(value);
    if (!found) return { error: `--option-picture takes <option number>:<file>, such as 2:sketch.png (got ${value === null ? "nothing" : `"${value}"`})` };
    const n = Number(found[1]);
    if (n < 1 || n > each.length)
      return { error: `--option-picture ${value}: there is no option ${n}; the options file holds ${each.length} (1 to ${each.length})` };
    const one = checked(found[2], "option-picture");
    if (one.error) return one;
    each[n - 1].push(one);
  }
  return { words, options: each, any: words.length > 0 || each.some((list) => list.length > 0) };
}

/** Copies the checked pictures into the canvas's waiting folder: what the request names, `{ pictures?, optionPictures? }`. */
export function stageAgentPictures(canvasDir, slug, shown) {
  if (!shown.any) return {};
  const folder = path.join(canvasDir, "comments", slug, PENDING_FOLDER);
  mkdirSync(folder, { recursive: true });
  const stage = (one) => {
    const token = randomBytes(16).toString("hex");
    writeFileSync(path.join(folder, `${token}.${one.ext}`), one.bytes);
    return { token, name: one.name };
  };
  return {
    ...(shown.words.length > 0 ? { pictures: shown.words.map(stage) } : {}),
    ...(shown.options.some((list) => list.length > 0) ? { optionPictures: shown.options.map((list) => list.map(stage)) } : {}),
  };
}
