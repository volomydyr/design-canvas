/**
 * design-canvas — what a shell command writes, read from the command line before it runs.
 *
 * The hook refuses a shell write into an exploration option, its question map or the option registry, because only the edit
 * tools run the option check (`exploreShellGuard` in hook.mjs). The refusal has to judge the files a command writes and nothing
 * else: a note whose text names an option, a copy into a temp folder, an archive moved out of the project or a read whose output
 * goes elsewhere writes none of them. So this reads the command the way a shell would, enough to name its targets:
 *
 *   - a redirect outside quotes (`>`, `>>`, `>|`, `&>`, `N>`), never a duplication (`2>&1`, `>&2`);
 *   - tee's files, the file arguments of sed -i and perl -i (never their expression), the destination of cp, mv, install, ln
 *     and rsync, dd's of=;
 *   - in a node or python script given inline (-e, -c, or a heredoc the interpreter reads), the target of each write call:
 *     writeFileSync, appendFile, createWriteStream, open with w, a, x or +, write_text, and the destination of a copy or a
 *     rename. The script's literal assignments (`p = '...'`, `os.path.expanduser('...')`, `path.join(...)`, `Path(...) / '...'`,
 *     f-strings and templates of those) are worked out first;
 *   - bash -c, a heredoc fed to a shell, and `$(...)`, read the same way.
 *
 * Relative paths resolve against the event's working folder, then each `cd` in the chain; `NAME=value` assignments made in the
 * command and `~` are expanded, never the environment. A heredoc's body is the text written, never a target, unless an
 * interpreter runs it.
 *
 * `shellWrites(command, { cwd, home, tmp })` returns `{ path, text, plain, base }` for each target: `path` is absolute when the
 * target could be worked out from literals (and `plain` true), null when it could not (a substitution, a variable not assigned a
 * literal in the command, a glob or brace expansion outside quotes, files xargs or find hand over, a command whose words look like
 * a write this reading cannot tell). `text` is what names it, `base` the folder the command that writes it runs in (null when a
 * `cd` went somewhere unknown). The caller decides what a target that is not plain means.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { homedir, tmpdir } from "node:os";
import path from "node:path";

/* ------------------------------------------------------------------ reading a command line */

/** Where a `$(` or a backtick that starts at `at` ends: the index of its closing character, quotes and heredocs inside skipped. */
function substitutionEnd(text, at) {
  const backtick = text[at] === "`";
  let depth = 1;
  const heredocs = [];
  for (let pos = backtick ? at + 1 : at + 2; pos < text.length; pos += 1) {
    const ch = text[pos];
    if (ch === "\\") {
      pos += 1;
      continue;
    }
    if (backtick) {
      if (ch === "`") return pos;
      continue;
    }
    if (ch === "'") {
      const close = text.indexOf("'", pos + 1);
      pos = close < 0 ? text.length : close;
    } else if (ch === '"') {
      for (pos += 1; pos < text.length && text[pos] !== '"'; pos += 1) {
        if (text[pos] === "\\") pos += 1;
        else if (text[pos] === "$" && text[pos + 1] === "(") pos = substitutionEnd(text, pos);
      }
    } else if (ch === "<" && text[pos + 1] === "<" && text[pos + 2] !== "<") {
      const found = /^<<(-?)\s*(['"]?)([A-Za-z_][\w.-]*)\2/.exec(text.slice(pos));
      if (found) {
        heredocs.push({ strip: found[1] === "-", delim: found[3] });
        pos += found[0].length - 1;
      }
    } else if (ch === "\n" && heredocs.length > 0) {
      for (const one of heredocs.splice(0)) pos = heredocBody(text, pos + 1, one.delim, one.strip).next - 1;
    } else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return pos;
    }
  }
  return text.length;
}

/** The body of a heredoc that starts at `at` (the line after its operator), and where the text goes on after its last line. */
function heredocBody(text, at, delim, strip) {
  const lines = [];
  let pos = at;
  while (pos < text.length) {
    const newline = text.indexOf("\n", pos);
    const end = newline < 0 ? text.length : newline;
    const line = text.slice(pos, end);
    if ((strip ? line.replace(/^\t+/, "") : line).trimEnd() === delim) return { body: lines.join("\n"), next: newline < 0 ? text.length : newline + 1 };
    lines.push(line);
    pos = end + 1;
  }
  return { body: lines.join("\n"), next: text.length };
}

/* zsh's clobbering forms (`>!`, `>>!`, `>>|`, `&>!`, `&>|`, `&>>!`, `&>>|`) write as the plain ones do. */
const WRITE_OPS = new Set([">", ">>", ">|", "&>", "&>>", "<>", ">!", ">>!", ">>|", "&>!", "&>|", "&>>!", "&>>|"]);

/**
 * The simple commands of a command line: `{ words, redirects, heredocs, inner }`. A word is a list of parts, `{ text, literal }`
 * (literal for single quotes), and `subst` when it held a `$(...)` or a backtick. `redirects` are `{ op, word }`, `heredocs` the
 * bodies given to the command, `inner` the text of each substitution in it, read as a command line of its own.
 */
export function parseShell(command) {
  const text = String(command ?? "");
  const commands = [];
  /* `heredocLiteral[i]` says whether heredoc i had a quoted delimiter, so the shell expands nothing in its body. */
  const fresh = () => ({ words: [], redirects: [], heredocs: [], heredocLiteral: [], inner: [], piped: false });
  let current = fresh();
  let word = null;
  let redirect = null;
  let pending = [];
  /* `literal`: single-quoted or escaped, taken as is. `quoted`: double-quoted, expanded but never globbed. */
  const part = (piece, literal = false, quoted = false) => {
    word ??= { parts: [], subst: false };
    word.parts.push({ text: piece, literal, quoted });
  };
  const endWord = () => {
    if (word === null) return;
    if (redirect) current.redirects.push({ op: redirect, word });
    else current.words.push(word);
    redirect = null;
    word = null;
  };
  const endCommand = () => {
    endWord();
    redirect = null;
    if (current.words.length || current.redirects.length || current.heredocs.length || current.inner.length) commands.push(current);
    current = fresh();
  };
  for (let at = 0; at < text.length; at += 1) {
    const ch = text[at];
    if (ch === "'") {
      const close = text.indexOf("'", at + 1);
      const stop = close < 0 ? text.length : close;
      part(text.slice(at + 1, stop), true);
      at = stop;
    } else if (ch === '"') {
      let inner = "";
      for (at += 1; at < text.length && text[at] !== '"'; at += 1) {
        if (text[at] === "\\" && at + 1 < text.length) {
          at += 1;
          inner += /["\\$`\n]/.test(text[at]) ? text[at] : `\\${text[at]}`;
        } else if (text[at] === "$" && text[at + 1] === "(") {
          const end = substitutionEnd(text, at);
          current.inner.push(text.slice(at + 2, end));
          inner += text.slice(at, end + 1);
          word ??= { parts: [], subst: false };
          word.subst = true;
          at = end;
        } else inner += text[at];
      }
      part(inner, false, true);
    } else if (ch === "\\") {
      if (text[at + 1] !== "\n") part(text[at + 1] ?? "", true);
      at += 1;
    } else if ((ch === "$" && text[at + 1] === "(") || ch === "`") {
      const end = substitutionEnd(text, at);
      current.inner.push(text.slice(at + (ch === "`" ? 1 : 2), end));
      part(text.slice(at, end + 1));
      word.subst = true;
      at = end;
    } else if (ch === "#" && word === null) {
      const newline = text.indexOf("\n", at);
      at = (newline < 0 ? text.length : newline) - 1;
    } else if (ch === ">" || ch === "<" || (ch === "&" && text[at + 1] === ">")) {
      if (text[at + 1] === "(" && ch !== "&") {
        /* A process substitution: what it runs is a command line of its own. */
        const end = substitutionEnd(text, at);
        current.inner.push(text.slice(at + 2, end));
        at = end;
        continue;
      }
      /* A word of digits right before the operator is the descriptor it redirects, not a word of the command. */
      if (word && word.parts.length === 1 && !word.parts[0].literal && !word.parts[0].quoted && /^\d+$/.test(word.parts[0].text)) word = null;
      endWord();
      let op = /^(?:&>>[!|]?|&>[!|]?|<<<|<<-|<<|>>[!|]?|>&[!|]|>[!|]|>&|<&|<>|>|<)/.exec(text.slice(at))[0];
      at += op.length - 1;
      /* `>&!` and `>&|` (zsh) send both outputs to a file, as `&>` does. */
      if (op === ">&!" || op === ">&|") op = "&>";
      if (op === ">&" || op === "<&") {
        const dup = /^\s*(?:\d+|-)(?![^\s;&|()<>])/.exec(text.slice(at + 1));
        if (dup) {
          at += dup[0].length;
          continue;
        }
        redirect = op === ">&" ? ">" : "<";
      } else if (op === "<<" || op === "<<-") {
        const found = /^\s*(['"]?)([A-Za-z_][\w.-]*)\1/.exec(text.slice(at + 1));
        if (found) {
          pending.push({ strip: op === "<<-", delim: found[2], literal: found[1] !== "", command: current });
          at += found[0].length;
        }
      } else redirect = op;
    } else if (ch === "\n") {
      endCommand();
      for (const one of pending) {
        const read = heredocBody(text, at + 1, one.delim, one.strip);
        one.command.heredocs.push(read.body);
        one.command.heredocLiteral.push(one.literal);
        at = read.next - 1;
      }
      pending = [];
    } else if (ch === "{" && text[at + 1] === "}") {
      /* find's stand-in for each file it found. */
      part("{}");
      at += 1;
    } else if (";&|(){}".includes(ch)) {
      if ((ch === "{" || ch === "}") && word !== null) part(ch);
      else {
        endCommand();
        /* After a single `|` (or `|&`) the next command reads the one before it. */
        if (ch === "|" && text[at + 1] !== "|" && text[at - 1] !== "|") current.piped = true;
      }
    } else if (/\s/.test(ch)) endWord();
    else part(ch);
  }
  endCommand();
  for (const one of pending) {
    one.command.heredocs.push("");
    one.command.heredocLiteral.push(one.literal);
  }
  return commands.map((one) => ({ ...one, words: one.words.map(joinParts), redirects: one.redirects.map((r) => ({ op: r.op, word: joinParts(r.word) })) }));
}

/** Neighboring parts of the same kind joined, so a bare word is one part. */
function joinParts(word) {
  const parts = [];
  for (const one of word.parts) {
    const last = parts[parts.length - 1];
    if (last && last.literal === one.literal && last.quoted === one.quoted) last.text += one.text;
    else parts.push({ ...one });
  }
  return { parts, subst: word.subst };
}

/* ------------------------------------------------------------------ expanding words */

/**
 * A word's text with `~`, `$NAME` and `${NAME}` expanded, or null when something in it cannot be known before it runs: a
 * substitution, a variable with no known value, or, outside quotes, a glob (`*`, `?`, `[`) or a brace expansion, which name
 * files only the shell finds.
 */
function expand(word, scope) {
  if (word.subst) return null;
  let out = "";
  for (const [index, one] of word.parts.entries()) {
    if (one.literal) {
      out += one.text;
      continue;
    }
    let piece = one.text;
    if (!one.quoted && /\{[^{}]*(?:,|\.\.)[^{}]*\}/.test(piece.replace(/\$\{[^}]*\}/g, ""))) return null;
    if (index === 0 && !one.quoted) piece = piece.replace(/^~(?=\/|$)/, scope.home);
    let unknown = false;
    piece = piece.replace(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g, (_, braced, bare) => {
      const name = braced ?? bare;
      /* Only a variable assigned a literal earlier in the same command is known; the environment is not read. */
      const value = scope.vars.get(name) ?? null;
      if (value === null) unknown = true;
      return value ?? "";
    });
    if (unknown || /\$[^\s]/.test(piece) || (!one.quoted && /[*?[]/.test(piece))) return null;
    out += piece;
  }
  return out;
}

/** The text of a word as written, quotes taken off, for telling which command it is. */
const plain = (word) => word.parts.map((one) => one.text).join("");

const isAssignment = (word) => !word.parts[0]?.literal && /^[A-Za-z_]\w*=/.test(word.parts[0]?.text ?? "");

/** `NAME=value` into the scope, the value expanded now (null when it cannot be known). */
function assign(word, scope) {
  const [first, ...rest] = word.parts;
  const at = first.text.indexOf("=");
  const name = first.text.slice(0, at);
  const value = { parts: [{ text: first.text.slice(at + 1), literal: false, quoted: false }, ...rest], subst: word.subst };
  if (value.parts[0].text === "") value.parts.shift();
  scope.vars.set(name, expand(value, { ...scope, home: scope.home }) ?? null);
}

/**
 * One target in the scope: `{ path, text, plain, word }`, with `path` absolute and `plain` true when the word is a literal path or
 * a variable assigned one (nothing else is expanded), else `path` null and `text` the word as written. `word` says the target is a
 * word of the command line (a redirect's, a copy's), never a program's text.
 */
function target(word, scope) {
  const value = expand(word, scope);
  if (value !== null && value !== "" && (path.isAbsolute(value) || scope.base)) return { path: path.resolve(scope.base ?? "/", value), text: value, plain: true, word: true };
  return { path: null, text: value ?? plain(word), plain: false, word: true, subst: word.subst };
}

/* ------------------------------------------------------------------ the commands that write */

/*
 * Words that run the command after them, with the options of each that take a value (skipped with it). timeout's duration and
 * flock's lock file come after the options, before the command.
 */
const WRAPPERS = {
  "{": [], "}": [], "!": [], then: [], do: [], else: [], elif: [], if: [], while: [], until: [],
  time: [], nohup: [], command: [], exec: [], builtin: [], caffeinate: [],
  sudo: ["-u", "-g", "-C", "-D", "-h", "-p", "-T", "-r", "-t", "-U", "--user", "--group", "--chdir", "--host", "--prompt", "--close-from", "--role", "--type", "--command-timeout", "--other-user"],
  doas: ["-u", "-C"],
  env: ["-u", "--unset", "-C", "--chdir", "-S", "--split-string", "-P"],
  timeout: ["-s", "--signal", "-k", "--kill-after"],
  nice: ["-n", "--adjustment"],
  stdbuf: ["-i", "-o", "-e", "--input", "--output", "--error"],
  xargs: ["-n", "-I", "-L", "-P", "-d", "-E", "-s", "-a", "--max-args", "--replace", "--max-lines", "--max-procs", "--delimiter", "--eof", "--max-chars", "--arg-file", "--process-slot-var"],
  flock: ["-w", "--wait", "--timeout", "-E", "--conflict-exit-code"],
};
const WRAPPER_OPERANDS = { timeout: 1, flock: 1 };
/* Commands that write nothing through their own arguments (a redirect after them is read apart), so a `>` or a write word in
   their arguments (a grep pattern, a jq filter) is no write. */
const READ_ONLY = new Set(["grep", "egrep", "fgrep", "rg", "ag", "ack", "cat", "bat", "head", "tail", "less", "more", "ls", "tree", "wc", "diff", "cmp", "stat", "file", "du", "df", "echo", "printf", "test", "[", "[[", "true", "false", "which", "type", "whereis", "pwd", "date", "sleep", "basename", "dirname", "realpath", "readlink", "git", "gh", "jq", "yq", "cut", "tr", "column", "nl", "uniq", "open", "kill", "ps", "lsof", "mkdir", "rmdir", "rm", "chmod", "set", "unset", "shift", "return", "exit", "wait", "trap", "source", ".", "done", "fi", "esac", "break", "continue"]);
/* In the arguments of a command this reading does not know, words that say it may write a file. */
/* The words the text-only reading takes for a write. Never `open(`: in a program the call's mode says whether it writes
   (`scriptWrites`), and anywhere else (a grep pattern) it is text. */
const LEGACY_WRITE = /\b(?:sed|perl)\b[^|;&]*\s-i|(?:^|\s)(?:cp|mv|install|dd|ln|tee)\s|\bwriteFile(?:Sync)?\(|\.write_text\(/;
const WRITE_WORDS = /[<>]|(?:^|\s)(?:-i\S*|--in-place\S*)(?=\s|$)|\b(?:cp|mv|install|dd|ln|tee|rsync|sed|perl)\b|\b(?:writeFile|appendFile|createWriteStream|write_text|write_bytes|copyFile|renameSync)\b|\bopen\s*\(/;
const COPIES = new Set(["cp", "mv", "install", "ln", "rsync", "gcp", "gmv"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
const NODES = new Set(["node", "bun", "deno", "tsx", "ts-node"]);
const isPython = (name) => /^python(?:\d+(?:\.\d+)?)?$/.test(name);

/** sed's file arguments when it edits in place (never its expression), or none. */
function sedFiles(args) {
  let inPlace = false;
  let script = false;
  const files = [];
  for (let at = 0; at < args.length; at += 1) {
    const one = plain(args[at]);
    if (one === "--") {
      files.push(...args.slice(at + 1).slice(script ? 0 : 1));
      break;
    }
    if (one === "-i" || one === "--in-place") {
      inPlace = true;
      /* BSD sed takes a suffix after -i, often '' ; a backup suffix looks like ".bak". */
      const next = args[at + 1];
      if (next && one === "-i" && (plain(next) === "" || /^\.[\w.~-]*$/.test(plain(next)))) at += 1;
    } else if (/^--in-place=/.test(one) || /^-i\S/.test(one)) inPlace = true;
    else if (one === "-e" || one === "-f" || one === "--expression" || one === "--file") {
      script = true;
      at += 1;
    } else if (/^--(?:expression|file)=/.test(one)) script = true;
    else if (/^-[a-zA-Z]+$/.test(one)) {
      if (one.includes("i")) inPlace = true;
      const next = args[at + 1];
      if (one.endsWith("i") && next && (plain(next) === "" || /^\.[\w.~-]*$/.test(plain(next)))) at += 1;
      else if (/[ef]$/.test(one)) {
        script = true;
        at += 1;
      }
    } else if (!script) script = true;
    else files.push(args[at]);
  }
  return inPlace ? files : [];
}

/** perl's file arguments when -i is among its switches (never its -e program), or none. */
function perlFiles(args) {
  let inPlace = false;
  let program = false;
  const files = [];
  for (let at = 0; at < args.length; at += 1) {
    const one = plain(args[at]);
    if (one === "--") {
      files.push(...args.slice(at + 1).slice(program ? 0 : 1));
      break;
    }
    if (/^-[A-Za-z]/.test(one)) {
      for (let pos = 1; pos < one.length; pos += 1) {
        if (one[pos] === "i") {
          inPlace = true;
          break;
        }
        if (one[pos] === "e" || one[pos] === "E") {
          program = true;
          if (pos === one.length - 1) at += 1;
          break;
        }
      }
    } else if (!program) program = true;
    else files.push(args[at]);
  }
  return inPlace ? files : [];
}

/** Where cp, mv, install, ln and rsync write: the destination, or each source's name inside it when it is a folder. */
function copyTargets(args, scope) {
  let into = null;
  const operands = [];
  for (let at = 0; at < args.length; at += 1) {
    const one = plain(args[at]);
    if (one === "--") {
      operands.push(...args.slice(at + 1));
      break;
    }
    if (one === "-t" || one === "--target-directory") {
      into = args[at + 1] ?? null;
      at += 1;
    } else if (one.startsWith("--target-directory=")) into = { parts: [{ text: one.slice(19), literal: true, quoted: false }], subst: false };
    else if (one === "-S" || one === "-m" || one === "-o" || one === "-g" || one === "--suffix") at += 1;
    else if (!one.startsWith("-") || one === "-") operands.push(args[at]);
  }
  if (into === null && operands.length < 2) return [];
  const sources = into === null ? operands.slice(0, -1) : operands;
  const dest = target(into ?? operands[operands.length - 1], scope);
  const folder = into !== null || sources.length > 1 || /\/$/.test(dest.text) || (dest.path !== null && scope.isDir(dest.path));
  if (!folder) return [dest];
  return sources.map((source) => {
    const known = expand(source, scope);
    const name = path.basename(known ?? plain(source));
    return dest.path !== null ? { path: path.join(dest.path, name), text: path.join(dest.text, name), plain: dest.plain && known !== null } : { path: null, text: `${dest.text}/${name}`, plain: false };
  });
}

/**
 * What a find -exec or -execdir command writes: the command after it is read like any other, and `{}`, each file found, stands
 * for the folders and name patterns find was given, since which files they match is known only when it runs.
 */
function findWrites(args, scope) {
  const out = [];
  const first = args.findIndex((one) => /^[-(!]/.test(plain(one)));
  const looked = args.slice(0, first < 0 ? args.length : first).map(plain);
  for (let at = 0; at < args.length; at += 1) {
    const one = plain(args[at]);
    if (/^-(?:i?name|i?path|i?wholename|i?regex)$/.test(one) && args[at + 1]) looked.push(plain(args[at + 1]));
    if (one !== "-exec" && one !== "-execdir" && one !== "-ok" && one !== "-okdir") continue;
    let end = at + 1;
    while (end < args.length && plain(args[end]) !== ";" && plain(args[end]) !== "+") end += 1;
    const inner = { words: args.slice(at + 1, end), redirects: [], heredocs: [], inner: [] };
    for (const write of writesOf([inner], { ...scope, vars: new Map(scope.vars) }, []))
      out.push(write.text.includes("{}") ? { path: null, text: looked.join(" ") || write.text, plain: false } : write);
    at = end;
  }
  return out;
}

/**
 * The inline program an interpreter runs, from -e, -c or the heredoc it reads, or null when it runs a file: `{ program, rest }`,
 * where `rest` holds the words given after it, which a python program reads as `sys.argv[1]` on.
 */
function inlineProgram(name, args, heredocs) {
  const valued = isPython(name) ? new Set(["-W", "-X", "-Q"]) : new Set(["-r", "--require", "--import", "--loader", "--experimental-loader", "-C", "--conditions"]);
  const inline = isPython(name) ? new Set(["-c"]) : new Set(["-e", "--eval", "-p", "--print"]);
  for (let at = 0; at < args.length; at += 1) {
    const one = plain(args[at]);
    if (inline.has(one)) return args[at + 1] ? { program: plain(args[at + 1]), rest: args.slice(at + 2) } : null;
    if (isPython(name) && one === "-m") return null;
    if (valued.has(one)) {
      at += 1;
      continue;
    }
    if (one === "-") return heredocs.length > 0 ? { program: heredocs.join("\n"), rest: args.slice(at + 1) } : null;
    if (!one.startsWith("-")) return null;
  }
  return heredocs.length > 0 ? { program: heredocs.join("\n"), rest: [] } : null;
}

/**
 * Is a python program plain enough that `sys.argv[n]` is still the word it was given when it is used? Only then are its arguments
 * read; otherwise the target stays unknown. Plain means, with its strings set aside:
 *   - no dunder, no getattr, setattr, delattr, vars, globals, locals, exec, eval, compile or `modules`, no `del`, no f-string,
 *     no `from sys import`, no `import sys as`, no augmented assignment and no `:=`;
 *   - every `=` assigns one bare name that starts a statement (or is a keyword argument), never a subscript, an attribute, a
 *     tuple, a parenthesized target or an annotated name (`x: str = ...`), and every `for` and `as` binds plain names only;
 *   - every `sys` is `import sys` or `sys.<attribute>`, and every `argv` is exactly `sys.argv[<digits>]` used as a value, with
 *     no `.`, `[` or `(` after it.
 */
const PY_STRING = /(\b[rRbBuUfF]{1,2})?('''[\s\S]*?'''|"""[\s\S]*?"""|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*")/g;
function argvReadOnly(program) {
  let fString = false;
  const code = program
    .replace(PY_STRING, (_, prefix = "") => {
      if (/f/i.test(prefix)) fString = true;
      return "0";
    })
    .replace(/#[^\n]*/g, "");
  if (fString || /__|\b(?:getattr|setattr|delattr|vars|globals|locals|exec|eval|compile|modules|del)\b|\bfrom\s+sys\b|\bimport\s+sys\s+as\b/.test(code)) return false;
  if (/:=|(?:\*\*|\/\/|<<|>>|[-+*/%&|^@])=/.test(code)) return false;
  for (const found of code.matchAll(/(?<![=!<>])=(?!=)/g)) {
    const before = code.slice(0, found.index);
    const name = /([A-Za-z_]\w*)\s*$/.exec(before);
    if (!name) return false;
    const prev = before.slice(0, name.index);
    /* Inside brackets a `name=` is a keyword argument, right after `(` or `,`. */
    const depth = (prev.match(/[([{]/g)?.length ?? 0) - (prev.match(/[)\]}]/g)?.length ?? 0);
    if (depth > 0) {
      if (/[(,]\s*$/.test(prev)) continue;
      return false;
    }
    /* Outside them the name starts a statement: at the start of a line, after `;`, or after the one colon of a compound
       statement's header (`if x: y = 1`). Anything else before it (an annotation `x: str =`, a tuple, an attribute) gives up. */
    const line = prev.slice(prev.lastIndexOf("\n") + 1);
    if (/^[ \t]*$/.test(line) || /;[ \t]*$/.test(line)) continue;
    if (/:[ \t]*$/.test(line) && line.indexOf(":") === line.lastIndexOf(":") && /^[ \t]*(?:if|elif|else|for|while|with|try|except|finally)\b/.test(line)) continue;
    return false;
  }
  for (const found of code.matchAll(/\bfor\s+([\s\S]+?)\s+in\b/g)) if (!/^[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*$/.test(found[1].trim())) return false;
  for (const found of code.matchAll(/\bas\s+([^\s:,)]+)/g)) if (!/^[A-Za-z_]\w*$/.test(found[1])) return false;
  const sysUses = code.match(/\bsys\b/g)?.length ?? 0;
  const plainUses = code.match(/\bimport\s+(?:[\w.]+\s*,\s*)*sys\b|\bsys\.[A-Za-z_]/g)?.length ?? 0;
  if (sysUses !== plainUses) return false;
  const argvUses = code.match(/\bargv\b/g)?.length ?? 0;
  const reads = code.match(/\bsys\.argv\[\d+\](?!\s*[.[(])/g)?.length ?? 0;
  return argvUses === reads;
}

/**
 * The command a simple command really runs, past the wrappers in front of it (env, sudo, timeout, nice, stdbuf, xargs, flock and
 * the shell's own keywords) and their options: `{ at, base, stdin, programs }`, where `at` is the index of the command's name,
 * `base` the folder it runs in (env -C, sudo -D), `stdin` whether xargs gives it its arguments, and `programs` the command lines a
 * wrapper runs itself (env -S, flock -c).
 */
function unwrap(words, scope) {
  let at = 0;
  let base = scope.base;
  let stdin = false;
  const programs = [];
  const moveTo = (word) => {
    const value = word ? expand(word, scope) : null;
    base = value === null ? null : path.isAbsolute(value) ? value : base ? path.resolve(base, value) : null;
  };
  for (;;) {
    while (at < words.length && isAssignment(words[at])) at += 1;
    const name = at < words.length ? path.posix.basename(plain(words[at])) : "";
    if (!Object.hasOwn(WRAPPERS, name)) break;
    at += 1;
    while (at < words.length && /^-./.test(plain(words[at]))) {
      const option = plain(words[at]);
      at += 1;
      if (option === "--") break;
      const [flag, attached] = option.startsWith("--") ? [option.split("=")[0], option.includes("=") ? option.slice(option.indexOf("=") + 1) : null] : [option, null];
      const valued = WRAPPERS[name].includes(flag) && attached === null;
      const value = valued ? words[at] : attached === null ? null : { parts: [{ text: attached, literal: true, quoted: false }], subst: false };
      if (/^(?:-C|--chdir|-D)$/.test(flag) && (name === "env" || name === "sudo" || name === "doas")) moveTo(value);
      if ((flag === "-S" || flag === "--split-string") && name === "env" && value) programs.push(plain(value));
      if ((flag === "-c" || flag === "--command") && name === "flock" && words[at]) {
        programs.push(plain(words[at]));
        at = words.length;
      }
      if (valued) at += 1;
    }
    for (let left = WRAPPER_OPERANDS[name] ?? 0; left > 0 && at < words.length; left -= 1) at += 1;
    if (name === "flock" && /^(?:-c|--command)$/.test(plain(words[at] ?? { parts: [] })) && words[at + 1]) {
      programs.push(plain(words[at + 1]));
      at = words.length;
    }
    if (name === "xargs") stdin = true;
  }
  return { at, base, stdin, programs };
}

/** Every file a list of simple commands writes, in the scope they run in (the scope changes as `cd` and assignments run). */
function writesOf(commands, scope, out) {
  for (const command of commands) {
    const from = out.length;
    /* One command; its targets are marked below whatever way it ends. */
    const readCommand = () => {
      for (const inner of command.inner) writesOf(parseShell(inner), { ...scope, vars: new Map(scope.vars) }, out);
      for (const one of command.redirects) if (WRITE_OPS.has(one.op)) out.push(target(one.word, scope));
      const words = command.words;
      if (words.every(isAssignment)) {
        for (const one of words) assign(one, scope);
        return;
      }
      const wrapped = unwrap(words, scope);
      for (const program of wrapped.programs) writesOf(parseShell(program), { ...scope, vars: new Map(scope.vars), base: wrapped.base }, out);
      if (wrapped.at >= words.length) return;
      const name = path.posix.basename(plain(words[wrapped.at]));
      const args = words.slice(wrapped.at + 1);
      const segment = [name, ...args.map(plain), ...command.heredocs].join(" ");
      const known = out.length;
      if (name === "for" || name === "case" || name === "select") return;
      /* A wrapper that moves the folder (env -C) is read in that folder for this command only. */
      const here = wrapped.base === scope.base ? scope : { ...scope, base: wrapped.base };
      if (here !== scope) {
        writesOf([{ ...command, inner: [], redirects: [], words: args.length ? [words[wrapped.at], ...args] : [words[wrapped.at]] }], here, out);
        return;
      }
      if (name === "ln" || (COPIES.has(name) && args.some((one) => /^(?:-[a-zA-Z]*[sl][a-zA-Z]*|--link|--symbolic-link)$/.test(plain(one))))) scope.flags.links = true;
      if (name === "cd" || name === "pushd") {
        const where = args.find((one) => !/^-[LPe@]+$/.test(plain(one)));
        const value = where === undefined ? scope.home : plain(where) === "-" ? null : expand(where, scope);
        scope.base = value === null ? null : path.isAbsolute(value) ? path.resolve(value) : scope.base ? path.resolve(scope.base, value) : null;
      } else if (name === "popd") scope.base = null;
      else if (name === "export" || name === "declare" || name === "local" || name === "readonly" || name === "typeset") {
        for (const one of args) if (isAssignment(one)) assign(one, scope);
      } else if (name === "tee") {
        for (const one of args) if (!plain(one).startsWith("-")) out.push(target(one, scope));
      } else if (name === "sed" || name === "gsed") {
        for (const one of sedFiles(args)) out.push(target(one, scope));
      } else if (name === "perl") {
        for (const one of perlFiles(args)) out.push(target(one, scope));
      } else if (COPIES.has(name)) {
        out.push(...copyTargets(args, scope));
      } else if (name === "dd") {
        for (const one of args) if (plain(one).startsWith("of=")) out.push(target({ parts: [{ text: plain(one).slice(3), literal: false }], subst: one.subst }, scope));
      } else if (name === "find") {
        out.push(...findWrites(args, scope));
      } else if (SHELLS.has(name)) {
        const flag = args.findIndex((one) => plain(one) === "-c");
        const program = flag >= 0 ? (args[flag + 1] ? plain(args[flag + 1]) : "") : args.every((one) => plain(one).startsWith("-")) ? command.heredocs.join("\n") : "";
        if (program) writesOf(parseShell(program), { ...scope, vars: new Map(scope.vars) }, out);
      } else if (NODES.has(name) || isPython(name)) {
        const inline = inlineProgram(name, args, command.heredocs);
        /* A python program's own arguments, each known only when it expands from literals (`sys.argv[1]`, `sys.argv[2]`, ...),
           and only while the program never changes them (`argvReadOnly`). */
        const argv = isPython(name) && inline && argvReadOnly(inline.program) ? [null, ...inline.rest.map((word) => expand(word, scope))] : [];
        if (inline) out.push(...scriptWrites(inline.program, { ...scope, argv }));
      } else if (!READ_ONLY.has(name) && WRITE_WORDS.test(segment)) {
        /* A command this reading does not know, whose words say it may write: its target is not known. */
        out.push({ path: null, text: segment, plain: false });
      }
      /* Under xargs a writer's files come from its input, so which it writes is not known. */
      if (wrapped.stdin && (out.length > known || /^(?:sed|gsed|perl|tee|cp|mv|install|ln|rsync|dd)$/.test(name))) out.push({ path: null, text: segment, plain: false });
      /* A command that wrote nothing this reading could tell, though its words look like a write: its target is not known. A
         command that writes nothing through its own arguments (grep, cat, git) is not one: its words are patterns and paths. */
      if (out.length === known && !READ_ONLY.has(name) && LEGACY_WRITE.test(segment)) out.push({ path: null, text: segment, plain: false });
    };
    readCommand();
    /* What a command fed by a pipe writes depends on what it was fed: never plain. */
    if (command.piped) for (let at = from; at < out.length; at += 1) out[at] = { ...out[at], plain: false };
    /* The folder each target was written from, kept from a nested reading (env -C, a substitution) when it set one. */
    for (let at = from; at < out.length; at += 1) if (!Object.hasOwn(out[at], "base")) out[at] = { ...out[at], base: scope.base };
  }
  return out;
}

/* ------------------------------------------------------------------ inside a node or python program */

/** The index of the bracket that closes the one at `open`, strings skipped, or -1. */
function closing(text, open) {
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const stack = [pairs[text[open]]];
  for (let at = open + 1; at < text.length; at += 1) {
    const ch = text[at];
    if (ch === "'" || ch === '"' || ch === "`") {
      at = stringEnd(text, at);
      if (at < 0) return -1;
    } else if (pairs[ch]) stack.push(pairs[ch]);
    else if (ch === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return at;
    }
  }
  return -1;
}

/** The index of the last character of the string literal that starts at `at` (triple quotes included), or -1. */
function stringEnd(text, at) {
  const quote = text[at];
  const triple = quote !== "`" && text.startsWith(quote.repeat(3), at);
  const close = triple ? quote.repeat(3) : quote;
  for (let pos = at + close.length; pos < text.length; pos += 1) {
    if (text[pos] === "\\") pos += 1;
    else if (text.startsWith(close, pos)) return pos + close.length - 1;
    else if (!triple && quote !== "`" && text[pos] === "\n") return -1;
  }
  return -1;
}

/** An expression split at a top-level operator character (outside strings and brackets). */
function splitTop(text, op) {
  const pieces = [];
  let from = 0;
  for (let at = 0; at < text.length; at += 1) {
    const ch = text[at];
    if (ch === "'" || ch === '"' || ch === "`") {
      const end = stringEnd(text, at);
      if (end < 0) return [text];
      at = end;
    } else if (ch === "(" || ch === "[" || ch === "{") {
      const end = closing(text, at);
      if (end < 0) return [text];
      at = end;
    } else if (ch === op && !(op === "/" && (text[at + 1] === "/" || text[at - 1] === "/"))) {
      pieces.push(text.slice(from, at));
      from = at + 1;
    }
  }
  pieces.push(text.slice(from));
  return pieces;
}

/** The value of a string literal that is the whole expression: quotes, Python prefixes, f-strings and templates of known names. */
function literalValue(text, lookup) {
  const found = /^([rRbBuUfF]{0,2})(['"`])/.exec(text);
  if (!found) return undefined;
  const start = found[1].length;
  const end = stringEnd(text, start);
  if (end !== text.length - 1) return undefined;
  const quote = found[2];
  const triple = quote !== "`" && text.startsWith(quote.repeat(3), start);
  let body = text.slice(start + (triple ? 3 : 1), end - (triple ? 2 : 0));
  const raw = /[rR]/.test(found[1]);
  if (!raw) body = body.replace(/\\(.)/g, "$1");
  const formatted = /[fF]/.test(found[1]) ? /\{([^{}]*)\}/g : quote === "`" ? /\$\{([^}]*)\}/g : null;
  if (!formatted) return body;
  let unknown = false;
  const value = body.replace(formatted, (_, name) => {
    const known = /^[A-Za-z_$][\w$]*$/.test(name.trim()) ? lookup(name.trim()) : null;
    if (known === null) unknown = true;
    return known ?? "";
  });
  return unknown ? null : value;
}

/** Path joining the way os.path.join and pathlib do: an absolute part starts over. */
const joinReset = (parts) => parts.reduce((all, one) => (path.isAbsolute(one) ? one : all === "" ? one : path.join(all, one)), "");

const FUNCTION_OWNERS = /^(?:path|os\.path|posixpath|node:path|pathlib|os|process|tempfile|Path|)$/;

/** The text a path expression comes to, or null when it cannot be known before the program runs. */
function evaluate(expression, lookup, scope, depth = 0) {
  if (depth > 12) return null;
  let text = expression.trim().replace(/^(?:await|new)\s+/, "");
  if (!text) return null;
  if (text.startsWith("(") && closing(text, 0) === text.length - 1) return evaluate(text.slice(1, -1), lookup, scope, depth + 1);
  const literal = literalValue(text, lookup);
  if (literal !== undefined) return literal;
  const argvAt = /^sys\.argv\[(\d+)\]$/.exec(text);
  if (argvAt) return Number(argvAt[1]) > 0 ? (scope.argv?.[Number(argvAt[1])] ?? null) : null;
  for (const op of ["+", "/"]) {
    const pieces = splitTop(text, op);
    if (pieces.length < 2) continue;
    const values = pieces.map((one) => evaluate(one, lookup, scope, depth + 1));
    if (values.some((one) => one === null)) return null;
    return op === "+" ? values.join("") : joinReset(values);
  }
  if (/^[A-Za-z_$][\w$]*$/.test(text)) return lookup(text);
  if (!text.endsWith(")")) return null;
  let open = -1;
  for (let at = text.length - 1; at >= 0; at -= 1) if (text[at] === "(" && closing(text, at) === text.length - 1) open = at;
  if (open <= 0) return null;
  const callee = text.slice(0, open).trim();
  const args = splitTop(text.slice(open + 1, -1), ",").map((one) => one.trim()).filter(Boolean);
  const dot = callee.lastIndexOf(".");
  const name = callee.slice(dot + 1);
  /* `require("path").join` is path.join. */
  const owner = (dot < 0 ? "" : callee.slice(0, dot)).replace(/^require\(\s*(['"])(?:node:)?(path|os|fs)\1\s*\)$/, "$2");
  const values = () => {
    const all = args.filter((one) => !/^[A-Za-z_]\w*\s*=(?!=)/.test(one)).map((one) => evaluate(one, lookup, scope, depth + 1));
    return all.some((one) => one === null) ? null : all;
  };
  const tilde = (value) => (value === null ? null : value.replace(/^~(?=\/|$)/, scope.home));
  const fromBase = (value) => (value === null ? null : path.isAbsolute(value) ? value : scope.base ? path.resolve(scope.base, value) : null);
  if (FUNCTION_OWNERS.test(owner)) {
    const all = values();
    if ((name === "home" && owner === "Path") || name === "homedir") return scope.home;
    if (name === "tmpdir" || name === "gettempdir") return scope.tmp;
    if (name === "cwd" || name === "getcwd") return scope.base;
    if (all === null) return null;
    if (name === "join") return owner === "path" || owner === "node:path" ? path.join(...all) : joinReset(all);
    if (name === "resolve" && owner !== "") return fromBase(all.length ? joinReset(all) : ".");
    if (name === "expanduser") return tilde(all[0] ?? null);
    if (name === "abspath" || name === "realpath") return fromBase(all[0] ?? null);
    if (name === "normpath" || name === "normalize") return all[0] === undefined ? null : path.normalize(all[0]);
    if (name === "Path" || name === "PurePath" || name === "PosixPath") return all.length ? joinReset(all) : ".";
    if (name === "str" || name === "String" || name === "fspath") return all[0] ?? null;
    return null;
  }
  /* A method on a path value. */
  const on = () => evaluate(owner, lookup, scope, depth + 1);
  if (name === "expanduser" && args.length === 0) return tilde(on());
  if ((name === "resolve" || name === "absolute") && args.length === 0) return fromBase(on());
  if (name === "as_posix" || name === "toString" || name === "__str__") return on();
  if (name === "joinpath") {
    const all = values();
    const base = on();
    return all === null || base === null ? null : joinReset([base, ...all]);
  }
  if (name === "with_suffix" || name === "with_name") {
    const all = values();
    const base = on();
    if (all === null || base === null || all.length !== 1) return null;
    return name === "with_suffix" ? base.replace(/\.[^./]*$/, "") + all[0] : path.join(path.dirname(base), all[0]);
  }
  return null;
}

/** The expression a method is called on: the text right before `dot`, through names, dots and whole bracket pairs. */
function receiverBefore(text, dot) {
  let at = dot - 1;
  while (at >= 0) {
    const ch = text[at];
    if (ch === ")" || ch === "]") {
      let depth = 0;
      let pos = at;
      for (; pos >= 0; pos -= 1) {
        if (text[pos] === ")" || text[pos] === "]") depth += 1;
        else if (text[pos] === "(" || text[pos] === "[") {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      at = pos - 1;
    } else if (/[\w$.]/.test(ch)) at -= 1;
    else break;
  }
  return text.slice(at + 1, dot).trim();
}

const FIRST_ARG = new Set(["writeFileSync", "writeFile", "appendFileSync", "appendFile", "createWriteStream", "outputFileSync", "outputFile"]);
const SECOND_ARG = new Set(["copyFileSync", "copyFile", "cpSync", "renameSync", "rename"]);
const SHUTIL = new Set(["copy", "copy2", "copyfile", "copytree", "move"]);
const CALLS = /(?<![\w$])((?:[\w$]+\.)*)(writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|outputFileSync|outputFile|copyFileSync|copyFile|cpSync|renameSync|rename|replace|copy2|copyfile|copytree|copy|move|openSync|open|write_text|write_bytes)\s*\(/g;
const isWriteMode = (mode) => mode === null || /[wax+]/.test(mode);

/** Does a line hold a comment (`#`, `//`, or a block comment's start or end) outside its strings? An unclosed string counts. */
function hasComment(text) {
  for (let at = 0; at < text.length; at += 1) {
    const ch = text[at];
    if (ch === "'" || ch === '"' || ch === "`") {
      const end = stringEnd(text, at);
      if (end < 0) return true;
      at = end;
    } else if (ch === "#" || (ch === "/" && (text[at + 1] === "/" || text[at + 1] === "*")) || (ch === "*" && text[at + 1] === "/")) return true;
  }
  return false;
}

/** An expression nothing resolves: what a line inside a multi-line string or comment seems to assign. */
const UNKNOWN = "\u0001";

/**
 * The stretches of a program that are a string or a block comment running over more than one line, as [start, end) offsets. A
 * line comment with no quote after it is skipped to its line's end; with one, everything from it to the end of the program is
 * a stretch. A string or comment that never closes runs to the end of the program.
 */
function multilineRanges(source) {
  const ranges = [];
  for (let at = 0; at < source.length; at += 1) {
    const ch = source[at];
    if (ch === "#" || (ch === "/" && source[at + 1] === "/")) {
      const end = source.indexOf("\n", at);
      /* A `#` or `//` is a comment in one language and code in the other (a private field, a floor division). With a quote
         after it on its line, skipping to the line's end could hide a string that opens there, so the rest is unknown. */
      if (/["'`]/.test(source.slice(at, end < 0 ? source.length : end))) {
        ranges.push([at, source.length]);
        break;
      }
      if (end < 0) break;
      at = end;
    } else if (ch === "/" && source[at + 1] === "*") {
      const close = source.indexOf("*/", at + 2);
      const end = close < 0 ? source.length : close + 2;
      if (source.slice(at, end).includes("\n")) ranges.push([at, end]);
      at = end - 1;
    } else if (ch === "'" || ch === '"' || ch === "`") {
      const close = stringEnd(source, at);
      const end = close < 0 ? source.length : close + 1;
      if (source.slice(at, end).includes("\n")) ranges.push([at, end]);
      at = end - 1;
    }
  }
  return ranges;
}

/** The files a node or python program writes, with its literal assignments worked out first. */
export function scriptWrites(source, scope) {
  const assignments = [];
  /* One assignment per statement, not per line: `p="notes.md"; s=open(p).read()` holds two, and reading the line whole made
     `p` the rest of the line, a target no one could resolve. Statements split at a top-level `;` (outside strings and
     brackets); a line whose quotes or brackets do not close stays whole, and so does a line with a comment outside its
     strings, so a comment can never hold an assignment that seems to come later (`x = "a.tsx"  # ; x = "notes.md"`). */
  const statement = /^[ \t]*(?:(?:const|let|var)\s+)?([A-Za-z_$][\w$]*)\s*(?::\s*[\w[\], .|]+)?=(?!=)\s*(.+?)\s*;?[ \t]*$/;
  /* A line inside a string or a block comment that spans lines (a docstring, a template, a comment) is not code, but it can look
     like an assignment. Whatever such a line seems to assign is recorded as unknown, never as a value, so the write it names
     falls to the text reading instead of to a path the line made up. */
  const opaque = multilineRanges(source);
  const inOpaque = (from, to) => opaque.some(([start, end]) => start < to && from < end);
  let lineAt = 0;
  for (const text of source.split("\n")) {
    let at = lineAt;
    const unknown = inOpaque(lineAt, lineAt + text.length + 1);
    for (const piece of hasComment(text) ? [text] : splitTop(text, ";")) {
      const found = statement.exec(piece);
      if (found) assignments.push({ name: found[1], at, expression: unknown ? UNKNOWN : found[2] });
      at += piece.length + 1;
    }
    lineAt += text.length + 1;
  }
  const lookupBefore = (at, depth = 0) => (name) => {
    if (depth > 12) return null;
    const last = assignments.filter((one) => one.name === name && one.at < at).pop();
    return last ? evaluate(last.expression, lookupBefore(last.at, depth + 1), scope) : null;
  };
  const out = [];
  if (/\b(?:symlink(?:Sync)?|linkSync|symlink_to|hardlink_to|link_to)\s*\(|\b(?:os|fs|fsp|promises)\.link\s*\(/.test(source)) scope.flags.links = true;
  const push = (expression, at) => {
    const value = evaluate(expression, lookupBefore(at), scope);
    const resolved = value === null ? null : path.isAbsolute(value) ? value : scope.base ? path.resolve(scope.base, value) : null;
    out.push(resolved === null ? { path: null, text: expression.trim(), plain: false } : { path: resolved, text: value, plain: true });
  };
  for (const found of source.matchAll(CALLS)) {
    const owner = found[1].replace(/\.$/, "");
    const name = found[2];
    const open = found.index + found[0].length - 1;
    const close = closing(source, open);
    if (close < 0) {
      /* An open whose arguments this reading cannot close (a quote in a comment between them) may be given a mode that writes. */
      if (name === "open" || name === "openSync") out.push({ path: null, text: source.slice(found.index, found.index + 200).trim(), plain: false });
      continue;
    }
    const args = splitTop(source.slice(open + 1, close), ",").map((one) => one.trim()).filter(Boolean);
    const positional = args.filter((one) => !/^[A-Za-z_]\w*\s*=(?!=)/.test(one));
    const keyword = (key) => args.find((one) => new RegExp(`^${key}\\s*=(?!=)`).test(one))?.replace(/^\w+\s*=\s*/, "");
    const lookup = lookupBefore(found.index);
    const mode = (expression) => (expression === undefined ? undefined : evaluate(expression, lookup, scope));
    if (FIRST_ARG.has(name)) {
      if (positional[0]) push(positional[0], found.index);
    } else if (SECOND_ARG.has(name)) {
      if (positional.length >= 2) push(positional[1], found.index);
      else if (positional[0] && owner !== "" && !/^(?:fs|fsp|promises|os)$/.test(owner.split(".").pop())) push(positional[0], found.index);
    } else if (name === "replace") {
      if (owner === "os" && positional[1]) push(positional[1], found.index);
    } else if (SHUTIL.has(name)) {
      if (owner === "shutil" && positional[1]) push(positional[1], found.index);
    } else if (name === "write_text" || name === "write_bytes") {
      const receiver = receiverBefore(source, found.index + found[1].length - 1);
      if (receiver) push(receiver, found.index);
    } else if (name === "open" || name === "openSync") {
      const method = owner !== "" && !/^(?:os|io|codecs|fs|fsp|promises|builtins|gzip|bz2)$/.test(owner.split(".").pop());
      if (method) {
        /* Path(p).open("w"): the mode comes first, and only a mode string makes it a file's open. */
        const given = mode(keyword("mode") ?? positional[0]);
        if (given !== undefined && (given === null || /^[rwxabtU+]{1,4}$/.test(given)) && isWriteMode(given)) push(receiverBefore(source, found.index + found[1].length - 1), found.index);
      } else {
        const given = mode(keyword("mode") ?? keyword("flags") ?? positional[1]);
        if (given !== undefined && isWriteMode(given) && positional[0]) push(positional[0], found.index);
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ the whole command */

/**
 * Every file a shell command line writes: `{ writes, links }`, where `writes` holds `{ path, text, plain }` per target and `links` says
 * the command also makes a link (ln, cp -s or -l, a program's symlink or link call), after which a path outside the project may
 * lead into it. `cwd` is where it runs (the event's working folder); `home` and `tmp` default to this process's.
 * `isDir(abs)` tells a destination folder from a file (cp into a folder).
 */
export function shellWrites(command, { cwd = null, home = homedir(), tmp = tmpdir(), isDir = () => false } = {}) {
  const scope = { base: cwd ? path.resolve(cwd) : null, vars: new Map(), home, tmp, isDir, flags: { links: false } };
  const writes = writesOf(parseShell(command), scope, []);
  return { writes, links: scope.flags.links };
}
