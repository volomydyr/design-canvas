#!/usr/bin/env node
/**
 * design-canvas — a platform's own design guidelines as plain text, for the homework before an exploration is planned.
 *
 *   node platform-docs.mjs apple <topic> [<topic> ...]   Apple's Human Interface Guidelines, one topic per page
 *   node platform-docs.mjs apple --list                  every topic's name
 *
 * Apple's guideline pages are drawn by script, so a plain fetch of the page returns its title only; the same text is
 * served as data beside each page, which is what this reads. Network reads only; nothing is written.
 */
const BASE = "https://developer.apple.com/tutorials/data/design/human-interface-guidelines";

const textOf = (node, out = []) => {
  if (Array.isArray(node)) for (const one of node) textOf(one, out);
  else if (node && typeof node === "object") {
    if (node.type === "heading" && node.text) out.push(`\n## ${node.text}\n`);
    else if (node.type === "text" && node.text) out.push(node.text);
    else if (node.type === "codeVoice" && node.code) out.push(node.code);
    else if (node.type === "paragraph") {
      textOf(node.inlineContent, out);
      out.push("\n");
    } else for (const value of Object.values(node)) textOf(value, out);
  }
  return out;
};

async function page(name) {
  const answer = await fetch(`${BASE}${name ? `/${name}` : ""}.json`);
  if (!answer.ok) throw new Error(`"${name}" answered ${answer.status}: not a topic's name (see --list)`);
  return answer.json();
}

const [platform, ...topics] = process.argv.slice(2);
if (platform !== "apple" || topics.length === 0) {
  console.error("usage: platform-docs.mjs apple <topic> [<topic> ...] | apple --list");
  process.exit(2);
}
try {
  if (topics[0] === "--list") {
    const index = await page("");
    const names = Object.keys(index.references ?? {})
      .map((key) => /human-interface-guidelines\/([a-z0-9-]+)$/i.exec(key)?.[1])
      .filter(Boolean);
    console.log([...new Set(names)].sort().join("\n"));
  } else {
    for (const topic of topics) {
      const data = await page(topic);
      const words = textOf(data.primaryContentSections ?? []).join("").replace(/\n{3,}/g, "\n\n").trim();
      console.log(`# ${data.metadata?.title ?? topic} (Apple Human Interface Guidelines)\n\n${words}\n`);
    }
  }
} catch (error) {
  console.error(`platform-docs: ${error.message}`);
  process.exit(1);
}
