// design-canvas:bespoke the shared parts of the look exploration, which exist nowhere in the product yet
/*
 * The pattern of a round whose every option passed the check while drawing over the real screen: the real region is read,
 * hidden, and drawn again as the direction's own markup and stylesheet.
 */
const esc = (text) => String(text ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function readBudget(el) {
  const hero = el?.querySelector?.(".hero");
  return {
    left: hero?.querySelector(".num")?.textContent ?? "$1,212",
    rows: [...(el?.querySelectorAll?.(".row") ?? [])].map((row) => ({ name: row.querySelector(".name")?.textContent, amt: row.querySelector(".amt")?.textContent })),
  };
}

export function look(el, dir) {
  const node = document.createElement("div");
  node.className = `lk lk-${dir.id}`;
  const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href: `/fonts/${dir.id}.css` });
  document.head.appendChild(link);
  const data = readBudget(el);
  node.innerHTML = `<style>${dir.css}</style><section class="s-hero"><b class="s-big">${esc(data.left)}</b><span class="s-k">Left this month</span></section><div class="s-list">${data.rows
    .map((row) => `<button class="s-row" type="button"><b class="s-nm">${esc(row.name)}</b><span class="s-amt" style="color:${dir.ink}">${esc(row.amt)}</span></button>`)
    .join("")}</div>`;
  if (el?.style) el.style.setProperty("display", "none", "important");
  return node;
}
