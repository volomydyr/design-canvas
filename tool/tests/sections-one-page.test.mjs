/**
 * A one-page app's canvas grouped and named the way a designer reads the app (`page-canvases.mjs`, from what `explore.mjs`
 * records of each state):
 *   - one canvas named after the app, at the address its page had;
 *   - its tabs are its pages: one section per tab, named as the tab bar names it, holding the tab at rest and its versions; then
 *     each sheet or dialog shown two or more times, by its title; then the tab's other ones as a set ("Budget dialogs"); a door in
 *     the app's frame beside the tabs (Settings, Spend) is a page of its own, the first run one section, and a phone-only app's
 *     desktop page stands alone; no catch-all of unrelated dialogs across tabs;
 *   - frames named in the app's words: the tab's or the surface's title, then what differs, never a typed digit, a picture alone
 *     or a generic word, and never twice in one section;
 *   - a run that is no one-page app keeps today's sections and names.
 * The states are the explorer's own output on the demo budget app (judge round 1), with the fields the explorer now records.
 *
 *   node --test tool/tests/sections-one-page.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { pageCanvases } from "../page-canvases.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

/* ------------------------------------------------------------------ the explorer's output on the demo budget app */

const STATES = [
    {"id":"home","label":"Ledger","note":"The page at /","route":"/","kind":"Ledger","stateKind":"page","steps":[],"expect":["Ledger is made for phones","Open this page on your phone to start"],"appName":"Ledger","tab":"Budget"},
    {"id":"home--phone","label":"Ledger","note":"The page at /","route":"/","kind":"Ledger","stateKind":"page","steps":[],"expect":["Ledger","Friday, 13 November, 18 days left"],"device":"phone","twin":"home","appName":"Ledger","tab":"Budget"},
    {"id":"home-9-over-the-plan--phone","label":"$9 over the plan","note":"After pressing $9 over the plan ›","route":"/","kind":"Ledger","stateKind":"dialog","surface":"$9 over the plan","steps":[{"click":"css=#main > section:nth-of-type(1) > div:nth-of-type(3) > button"}],"expect":["Done"],"device":"phone","tab":"Budget"},
    {"id":"home-extra-income--phone","label":"Extra income","note":"After pressing Income","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Extra income","steps":[{"click":"Income","role":"button"}],"expect":["Extra income","Add to Savings"],"device":"phone","tab":"Budget"},
    {"id":"home-eating-out--phone","label":"Eating out","note":"After pressing ☕ Eating out −$9 over this month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Eating out","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(2)"}],"expect":["Settings","Over by $9"],"device":"phone","tab":"Budget","group":"Everyday spending"},
    {"id":"home-groceries--phone","label":"Groceries","note":"After pressing 🛒 Groceries $129 $9 left this week of $260 this month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Groceries","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"}],"expect":["Settings","$9 left this week · $129 left this month"],"device":"phone","tab":"Budget","group":"Everyday spending"},
    {"id":"home-health--phone","label":"Health","note":"After pressing ❤️ Health $27 of $40 this month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Health","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(6)"}],"expect":["Settings","$27 left this month of $40"],"device":"phone","tab":"Budget","group":"Everyday spending"},
    {"id":"home-shopping--phone","label":"Shopping","note":"After pressing 🛍️ Shopping $33 of $55 this month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Shopping","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(5)"}],"expect":["Settings","$33 left this month of $55"],"device":"phone","tab":"Budget","group":"Everyday spending"},
    {"id":"home-rent--phone","label":"Rent","note":"After pressing 🔑 Rent Paid $780 a month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Rent","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(1)"}],"expect":["Settings","$780"],"device":"phone","tab":"Budget","group":"Once a month"},
    {"id":"home-edit--phone","label":"Edit","note":"After pressing Settings","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Edit","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(2)"},{"click":"css=#sheet-r > button"}],"expect":["Edit","Remove"],"device":"phone","tab":"Budget"},
    {"id":"home-1--phone","label":"1","note":"After pressing 1","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Health","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(6)"},{"click":"1","role":"button"}],"expect":["$1","= ₴41.621 $ = 41.62 ₴"],"device":"phone","tab":"Budget"},
    {"id":"home-history--phone","label":"History","note":"After pressing History","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(5)"},{"click":"History","role":"button"}],"expect":["This week","This month"],"device":"phone","tab":"History"},
    {"id":"home-history-2--phone","label":"History","note":"After pressing History","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"}],"expect":["This week","This month"],"device":"phone","tab":"History"},
    {"id":"home-add-to-savings--phone","label":"Add to Savings","note":"After pressing Add to Savings","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Extra income","steps":[{"click":"Income","role":"button"},{"click":"Add to Savings","role":"button"}],"expect":["Enter your income."],"device":"phone","tab":"Budget"},
    {"id":"home-history-3--phone","label":"History","note":"After pressing History","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"}],"expect":["This week","This month"],"device":"phone","tab":"History"},
    {"id":"home-item--phone","label":"☕","note":"After pressing Remove","route":"/","kind":"Ledger","stateKind":"dialog","surface":"☕","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(2)"},{"click":"css=#sheet-r > button"},{"click":"Remove","role":"button"}],"expect":["Remove Eating out?","Remove category"],"device":"phone","tab":"Budget"},
    {"id":"home-clear-search--phone","label":"Clear search","note":"After pressing Clear search","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"History","role":"tab"}],"expect":["24 entries","$1,330.90 spent"],"device":"phone","tab":"History","frame":true},
    {"id":"home-this-week--phone","label":"This week","note":"After pressing This week","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"},{"click":"This week","role":"button"}],"expect":["No results for “Rent”","Check the spelling or try another word."],"device":"phone","tab":"History"},
    {"id":"home-entry-2--phone","label":"Entry","note":"After pressing ☕ Eating out Pizza −$19.02 Undo","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Entry","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"},{"click":"Clear search","role":"button"},{"click":"css=#main > div:nth-of-type(3) > div:nth-of-type(5) > div:nth-of-type(2)"}],"expect":["Entry","Amount, $"],"device":"phone","tab":"History"},
    {"id":"home-entry-4--phone","label":"Entry","note":"After pressing 🔁 Subscriptions −$25.00 Undo","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Entry","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"},{"click":"Clear search","role":"button"},{"click":"css=#main > div:nth-of-type(3) > div:nth-of-type(9) > div"}],"expect":["Entry","Amount, $"],"device":"phone","tab":"History"},
    {"id":"home-subscriptions-2--phone","label":"🔁 Subscriptions","note":"After pressing 🔁 Subscriptions","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Entry","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"},{"click":"Clear search","role":"button"},{"click":"css=#main > div:nth-of-type(3) > div:nth-of-type(9) > div"},{"click":"css=#entry-cat > button"}],"expect":["🛒","Groceries"],"device":"phone","tab":"History"},
    {"id":"home-settings--phone","label":"Settings","note":"After pressing Settings","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Settings","steps":[{"click":"Settings","role":"button"}],"expect":["Settings","Done"],"device":"phone","tab":"Budget","frame":true},
    {"id":"home-trends--phone","label":"Trends","note":"After pressing Trends","route":"/","kind":"Ledger","stateKind":"tab","steps":[{"click":"Trends","role":"tab"}],"expect":["All your money","$235"],"device":"phone","tab":"Trends","frame":true},
    {"id":"home-add-spending--phone","label":"Add spending","note":"After pressing Spend","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Add spending","steps":[{"click":"Spend","role":"button"}],"expect":["Add spending","You use most"],"device":"phone","tab":"Budget","frame":true},
    {"id":"home-half-year--phone","label":"Half-year","note":"After pressing Half-year","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"Trends","role":"tab"},{"click":"Half-year","role":"button"}],"expect":["Jul – Dec","Jul"],"device":"phone","tab":"Trends"},
    {"id":"home-review--phone","label":"Review","note":"After pressing July wrapped","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Review","steps":[{"click":"Trends","role":"tab"},{"click":"Half-year","role":"button"},{"click":"July wrapped","role":"button"}],"expect":["July stayed on budget","$72"],"device":"phone","fleeting":true,"tab":"Trends"},
    {"id":"home-1-3--phone","label":"1","note":"After pressing 1","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Groceries","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"1","role":"button"}],"expect":["$1","= ₴41.621 $ = 41.62 ₴"],"device":"phone","tab":"Budget"},
    {"id":"home-review-2--phone","label":"Review","note":"After pressing August wrapped","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Review","steps":[{"click":"Trends","role":"tab"},{"click":"Half-year","role":"button"},{"click":"August wrapped","role":"button"}],"expect":["August went over the plan","$18"],"device":"phone","fleeting":true,"tab":"Trends"},
    {"id":"home-all-time--phone","label":"All time","note":"After pressing All time","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(5)"},{"click":"History","role":"button"},{"click":"All time","role":"button"}],"expect":["11 entries","$236.69 spent"],"device":"phone","tab":"History"},
    {"id":"home-select-entries-2--phone","label":"Select entries","note":"After pressing Select entries","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"},{"click":"Select entries","role":"button"}],"expect":["Select entries","Cancel"],"device":"phone","tab":"History"},
    {"id":"home-1-selected-2--phone","label":"1 selected","note":"After pressing Select all on Sun 1 Nov","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"},{"click":"Select entries","role":"button"},{"click":"Select all on Sun 1 Nov","role":"button"}],"expect":["1 selected"],"device":"phone","tab":"History"},
    {"id":"home-password--phone","label":"Password","note":"After pressing 🔒 Password Off","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Password","steps":[{"click":"Settings","role":"button"},{"click":"css=#sheet-body > div > button:nth-of-type(4)"}],"expect":["Ask for a password"],"device":"phone","tab":"Budget"},
    {"id":"home-hryvnia-rate--phone","label":"Hryvnia rate","note":"After pressing 💱 Hryvnia rate 41.62","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Hryvnia rate","steps":[{"click":"Settings","role":"button"},{"click":"css=#sheet-body > div > button:nth-of-type(5)"}],"expect":["Update now","Or set it yourself, hryvnias for one dollar"],"device":"phone","tab":"Budget"},
    {"id":"home-item-4--phone","label":"🗑️","note":"After pressing Erase everything on this device","route":"/","kind":"Ledger","stateKind":"dialog","surface":"🗑️","steps":[{"click":"Settings","role":"button"},{"click":"Erase everything on this device","role":"button"}],"expect":["🗑️","Erase everything?"],"device":"phone","tab":"Budget"},
    {"id":"home-erase-everything--phone","label":"Erase everything","note":"After pressing Erase everything","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"Settings","role":"button"},{"click":"Erase everything on this device","role":"button"},{"click":"Erase everything","role":"button"}],"expect":["Ledger","Every dollar gets a category."],"device":"phone","fleeting":true,"tab":"Budget","firstRun":true},
    {"id":"home-update-now--phone","label":"Update now","note":"After pressing Update now","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Hryvnia rate","steps":[{"click":"Settings","role":"button"},{"click":"css=#sheet-body > div > button:nth-of-type(5)"},{"click":"Update now","role":"button"}],"expect":["Updated."],"device":"phone","tab":"Budget"},
    {"id":"home-load-my-budget--phone","label":"Load my budget","note":"After pressing Load my budget","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"Settings","role":"button"},{"click":"Erase everything on this device","role":"button"},{"click":"Erase everything","role":"button"},{"click":"Load my budget","role":"button"}],"expect":["That does not look like a Ledger budget or backup."],"device":"phone","tab":"Budget"},
    {"id":"home-you-saved-903-for-savings--phone","label":"You saved $903 for Savings","note":"After pressing Review","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Review","steps":[{"click":"Trends","role":"tab"},{"click":"Half-year","role":"button"},{"click":"July wrapped","role":"button"},{"click":"Review","role":"dialog"}],"expect":["You saved $903 for Savings","+$903"],"device":"phone","fleeting":true,"tab":"Trends"},
    {"id":"home-all-categories--phone","label":"All categories","note":"After pressing All categories","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Add spending","steps":[{"click":"Spend","role":"button"},{"click":"All categories","role":"button"}],"expect":["Back","Everyday spending"],"device":"phone","tab":"Budget"},
    {"id":"home-a-few-things-about-july--phone","label":"A few things about July","note":"After pressing Review","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Review","steps":[{"click":"Trends","role":"tab"},{"click":"Half-year","role":"button"},{"click":"July wrapped","role":"button"},{"click":"Review","role":"dialog"},{"click":"Review","role":"dialog"}],"expect":["A few things about July","7"],"device":"phone","fleeting":true,"tab":"Trends"},
    {"id":"home-got-back-4--phone","label":"Got back","note":"After pressing Got back","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(6)"},{"click":"1","role":"button"},{"click":"Got back","role":"button"}],"expect":["Ledger","Friday, 13 November, 18 days left"],"device":"phone","fleeting":true,"tab":"Budget"},
    {"id":"home-export-history--phone","label":"Export history","note":"After pressing Export history","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Export history","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(5)"},{"click":"History","role":"button"},{"click":"Export history","role":"button"}],"expect":["Export history","Done"],"device":"phone","tab":"History"},
    {"id":"home-copy--phone","label":"Copy","note":"After pressing Copy","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Export history","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(5)"},{"click":"History","role":"button"},{"click":"Export history","role":"button"},{"click":"Copy","role":"button"}],"expect":["Copied. Paste it into a message."],"device":"phone","tab":"History"},
    {"id":"home-split-in-half-4--phone","label":"Split in half","note":"After pressing Split in half","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Groceries","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"1","role":"button"},{"click":"Split in half","role":"button"}],"expect":["$1 ÷ 2","= $0.50 = ₴20.811 $ = 41.62 ₴"],"device":"phone","tab":"Budget"},
    {"id":"home-spent-2--phone","label":"Spent","note":"After pressing Spent","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"1","role":"button"},{"click":"Spent","role":"button"}],"expect":["Ledger","Friday, 13 November, 18 days left"],"device":"phone","fleeting":true,"tab":"Budget"},
    {"id":"home-create-a-password--phone","label":"Create a password","note":"After pressing Ask for a password Ledger asks for it when you open the app a","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Create a password","steps":[{"click":"Settings","role":"button"},{"click":"css=#sheet-body > div > button:nth-of-type(4)"},{"click":"css=#sheet-body > div > button"}],"expect":["Create a password","1"],"device":"phone","tab":"Budget"},
    {"id":"home-1-5--phone","label":"1","note":"After pressing 1","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Create a password","steps":[{"click":"Settings","role":"button"},{"click":"css=#sheet-body > div > button:nth-of-type(4)"},{"click":"css=#sheet-body > div > button"},{"click":"1","role":"button"}],"expect":["Create a password","1"],"device":"phone","tab":"Budget"},
    {"id":"home-1-6--phone","label":"1","note":"After pressing 1","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Create a password","steps":[{"click":"Settings","role":"button"},{"click":"css=#sheet-body > div > button:nth-of-type(4)"},{"click":"css=#sheet-body > div > button"},{"click":"1","role":"button"},{"click":"1","role":"button"}],"expect":["Create a password","1"],"device":"phone","tab":"Budget"},
    {"id":"home-history-5--phone","label":"History","note":"After pressing History","route":"/","kind":"Ledger","stateKind":"tab","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(6)"},{"click":"1","role":"button"},{"click":"Got back","role":"button"},{"click":"History","role":"tab"}],"expect":["This week","This month"],"device":"phone","tab":"History","frame":true},
];
const EDGES = [
    {"from":"home--phone","to":"home-9-over-the-plan--phone","label":"Presses $9 over the plan ›"},
    {"from":"home--phone","to":"home-extra-income--phone","label":"Presses Income"},
    {"from":"home--phone","to":"home-eating-out--phone","label":"Presses ☕ Eating out −$9 over this month"},
    {"from":"home--phone","to":"home-groceries--phone","label":"Presses 🛒 Groceries $129 $9 left this week of $260 this month"},
    {"from":"home--phone","to":"home-health--phone","label":"Presses ❤️ Health $27 of $40 this month"},
    {"from":"home--phone","to":"home-shopping--phone","label":"Presses 🛍️ Shopping $33 of $55 this month"},
    {"from":"home--phone","to":"home-rent--phone","label":"Presses 🔑 Rent Paid $780 a month"},
    {"from":"home-eating-out--phone","to":"home-edit--phone","label":"Presses Settings"},
    {"from":"home-health--phone","to":"home-1--phone","label":"Presses 1"},
    {"from":"home-shopping--phone","to":"home-history--phone","label":"Presses History"},
    {"from":"home-groceries--phone","to":"home-history-2--phone","label":"Presses History"},
    {"from":"home-extra-income--phone","to":"home-add-to-savings--phone","label":"Presses Add to Savings"},
    {"from":"home-rent--phone","to":"home-history-3--phone","label":"Presses History"},
    {"from":"home-edit--phone","to":"home-item--phone","label":"Presses Remove"},
    {"from":"home-history-3--phone","to":"home-this-week--phone","label":"Presses This week"},
    {"from":"home-clear-search--phone","to":"home-entry-2--phone","label":"Presses ☕ Eating out Pizza −$19.02 Undo"},
    {"from":"home-clear-search--phone","to":"home-entry-4--phone","label":"Presses 🔁 Subscriptions −$25.00 Undo"},
    {"from":"home-entry-4--phone","to":"home-subscriptions-2--phone","label":"Presses 🔁 Subscriptions"},
    {"from":"home--phone","to":"home-settings--phone","label":"Presses Settings"},
    {"from":"home--phone","to":"home-clear-search--phone","label":"Opens History"},
    {"from":"home--phone","to":"home-trends--phone","label":"Opens Trends"},
    {"from":"home--phone","to":"home-add-spending--phone","label":"Presses Spend"},
    {"from":"home-trends--phone","to":"home-half-year--phone","label":"Presses Half-year"},
    {"from":"home-half-year--phone","to":"home-review--phone","label":"Presses July wrapped"},
    {"from":"home-groceries--phone","to":"home-1-3--phone","label":"Presses 1"},
    {"from":"home-half-year--phone","to":"home-review-2--phone","label":"Presses August wrapped"},
    {"from":"home-history--phone","to":"home-all-time--phone","label":"Presses All time"},
    {"from":"home-history-3--phone","to":"home-select-entries-2--phone","label":"Presses Select entries"},
    {"from":"home-select-entries-2--phone","to":"home-1-selected-2--phone","label":"Presses Select all on Sun 1 Nov"},
    {"from":"home-settings--phone","to":"home-password--phone","label":"Presses 🔒 Password Off"},
    {"from":"home-settings--phone","to":"home-hryvnia-rate--phone","label":"Presses 💱 Hryvnia rate 41.62"},
    {"from":"home-settings--phone","to":"home-item-4--phone","label":"Presses Erase everything on this device"},
    {"from":"home-item-4--phone","to":"home-erase-everything--phone","label":"Presses Erase everything"},
    {"from":"home-hryvnia-rate--phone","to":"home-update-now--phone","label":"Presses Update now"},
    {"from":"home-erase-everything--phone","to":"home-load-my-budget--phone","label":"Presses Load my budget"},
    {"from":"home-review--phone","to":"home-you-saved-903-for-savings--phone","label":"Presses Review"},
    {"from":"home-add-spending--phone","to":"home-all-categories--phone","label":"Presses All categories"},
    {"from":"home-you-saved-903-for-savings--phone","to":"home-a-few-things-about-july--phone","label":"Presses Review"},
    {"from":"home-1--phone","to":"home-got-back-4--phone","label":"Presses Got back"},
    {"from":"home-history--phone","to":"home-export-history--phone","label":"Presses Export history"},
    {"from":"home-history-2--phone","to":"home-export-history--phone","label":"Presses Export history"},
    {"from":"home-export-history--phone","to":"home-copy--phone","label":"Presses Copy"},
    {"from":"home-1-3--phone","to":"home-split-in-half-4--phone","label":"Presses Split in half"},
    {"from":"home-1-3--phone","to":"home-spent-2--phone","label":"Presses Spent"},
    {"from":"home-password--phone","to":"home-create-a-password--phone","label":"Presses Ask for a password Ledger asks for it when you open the app a"},
    {"from":"home-create-a-password--phone","to":"home-1-5--phone","label":"Presses 1"},
    {"from":"home-1-5--phone","to":"home-1-6--phone","label":"Presses 1"},
    {"from":"home-got-back-4--phone","to":"home-history-5--phone","label":"Opens History"},
];

const run = (states = STATES) => ({
  generatedAt: "2026-11-14T04:40:49.055Z",
  appUrl: "http://127.0.0.1:8811",
  pages: ["/"],
  devices: { phone: { w: 402, h: 874 } },
  kinds: [{ id: "Ledger", whatBelongs: "The states of Ledger" }],
  flows: [{ id: "page-home", title: "Ledger", note: "What / shows and what pressing its controls opens", screens: states, edges: EDGES }],
});
const canvasOf = (states) => {
  const canvases = pageCanvases(run(states), { taken: ["design-system", "product"] });
  assert.equal(canvases.length, 1, "one address, one canvas");
  return canvases[0];
};
const screensOf = (canvas) => canvas.explored.flows.flatMap((flow) => flow.screens).filter((one) => !one.repeats);
const sectionOf = (canvas, id) => screensOf(canvas).find((one) => one.id === id)?.kind;
const labelOf = (canvas, id) => screensOf(canvas).find((one) => one.id === id)?.label;
const phone = (name) => `home-${name}--phone`;

test("a one-page app is one canvas named after the app, never Home, at the address its page had", () => {
  const canvas = canvasOf();
  assert.equal(canvas.title, "Ledger");
  assert.equal(canvas.explored.flows[0].title, "Ledger");
  assert.equal(canvas.slug, "home", "the canvas keeps its address, so its comments and links stay where they are");
  assert.equal(canvas.route, "/");
});

test("its tabs are its pages: each tab, then its sheets shown twice, then its other ones as a set; doors and the first run apart", () => {
  const canvas = canvasOf();
  const sections = canvas.explored.kinds.map((one) => one.id);
  assert.deepEqual(sections, [
    "Ledger",
    "Budget", "Extra income", "Everyday spending", "Budget dialogs",
    "History", "Entry", "Export history",
    "Trends", "July wrapped", "August wrapped",
    "Settings", "Hryvnia rate", "Create a password", "Settings dialogs",
    "Spend",
    "First run",
  ]);
  for (const name of ["Home", "Dialogs", "Menus"]) assert.ok(!sections.includes(name), `no "${name}" section: ${sections.join(", ")}`);
  /* Every state is in its own tab's sections: the tab at rest goes with its tab, whatever press first reached it. */
  const screens = screensOf(canvas);
  const inTab = (tab, names) => STATES.filter((one) => one.tab === tab && !one.firstRun && one.device === "phone").map((one) => one.id).filter((id) => names.includes(sectionOf(canvas, id)));
  assert.equal(sectionOf(canvas, phone("clear-search")), "History", "History at rest");
  assert.equal(sectionOf(canvas, phone("history")), "History", "History filtered from a category's sheet is History");
  assert.equal(sectionOf(canvas, phone("history-5")), "History", "the History tab pressed after a payment");
  assert.equal(sectionOf(canvas, phone("trends")), "Trends");
  assert.equal(sectionOf(canvas, phone("half-year")), "Trends");
  assert.deepEqual(inTab("History", ["Budget", "Trends", "Settings", "Spend", "First run"]), [], "nothing of History is in another tab's page");
  /* A sheet shown once joins its own tab's set, never another tab's. */
  for (const id of screens.filter((one) => one.kind === "Budget dialogs").map((one) => one.id)) assert.equal(STATES.find((one) => one.id === id).tab, "Budget", id);
  for (const id of ["9-over-the-plan", "edit", "item"]) assert.equal(sectionOf(canvas, phone(id)), "Budget dialogs", id);
  /* The sheets one list's rows open are one kind, the ones shown once among them: named by the list's heading. */
  for (const id of ["groceries", "1-3", "eating-out", "shopping", "health"]) assert.equal(sectionOf(canvas, phone(id)), "Everyday spending", id);
  /* A door in the app's frame beside the tabs is a page of its own, with what is opened from it. */
  assert.equal(sectionOf(canvas, phone("settings")), "Settings");
  assert.equal(sectionOf(canvas, phone("update-now")), "Hryvnia rate");
  assert.equal(sectionOf(canvas, phone("item-4")), "Settings dialogs", "Erase everything? is one of Settings' dialogs");
  assert.equal(sectionOf(canvas, phone("add-spending")), "Spend");
  assert.equal(sectionOf(canvas, phone("all-categories")), "Spend");
  /* A story opened from several doors is one section a story, card by card. */
  assert.deepEqual(["review", "you-saved-903-for-savings", "a-few-things-about-july"].map((id) => sectionOf(canvas, phone(id))), ["July wrapped", "July wrapped", "July wrapped"]);
  assert.equal(sectionOf(canvas, phone("review-2")), "August wrapped");
  /* The first run, and everything reached through it. */
  assert.deepEqual([sectionOf(canvas, phone("erase-everything")), sectionOf(canvas, phone("load-my-budget"))], ["First run", "First run"]);
  /* Every frame is in a section the canvas lists (Grouped Screens lays them out section by section, in this order). */
  assert.deepEqual(screens.filter((one) => !sections.includes(one.kind)).map((one) => one.id), []);
});

test("a phone-only app's desktop shows its one page alone, named by what it says", () => {
  const canvas = canvasOf();
  const desktop = screensOf(canvas).filter((one) => !one.device);
  assert.deepEqual(desktop.map((one) => [one.id, one.kind, one.label, one.soloKind]), [["home", "Ledger", "Ledger is made for phones", true]]);
  assert.ok(!screensOf(canvas).some((one) => one.device === "phone" && one.kind === "Ledger"), "and no phone screen joins it");
});

test("frames are named in the app's words: the tab's or the surface's title, then what differs", () => {
  const canvas = canvasOf();
  const names = {
    "home--phone": "Budget",
    "clear-search": "History",
    "this-week": "History, this week",
    "all-time": "History, all time",
    history: "History, from Shopping",
    "history-5": "History, after Got back in Health",
    "select-entries-2": "History, select entries",
    "1-selected-2": "History, 1 selected",
    "entry-2": "Entry, Eating out Pizza",
    "entry-4": "Entry, Subscriptions",
    "subscriptions-2": "Entry, Subscriptions pressed",
    "export-history": "Export history",
    copy: "Export history, copied",
    groceries: "Groceries",
    "1-3": "Groceries, $1 typed",
    "split-in-half-4": "Groceries, split in half",
    "spent-2": "Budget, after Spent in Groceries",
    "add-to-savings": "Extra income, enter your income",
    item: "Remove Eating out?",
    "item-4": "Erase everything?",
    review: "July wrapped, card 1",
    "you-saved-903-for-savings": "July wrapped, card 2",
    "half-year": "Trends, half-year",
    "update-now": "Hryvnia rate, updated",
    "create-a-password": "Create a password",
    "1-5": "Create a password, 1 digit typed",
    "1-6": "Create a password, 2 digits typed",
    "erase-everything": "First run",
    "load-my-budget": "First run, that does not look like a Ledger budget or backup",
    "all-categories": "Add spending, all categories",
  };
  for (const [id, name] of Object.entries(names)) assert.equal(labelOf(canvas, id === "home--phone" ? id : phone(id)), name, id);
  const PICTURE_ONLY = /^[\p{Extended_Pictographic}\ufe0f\u200d\s]+$/u;
  for (const one of screensOf(canvas)) {
    assert.ok(!/^\d+$/.test(one.label), `a typed digit is no name: ${one.id}`);
    assert.ok(!PICTURE_ONLY.test(one.label), `a picture alone is no name: ${one.id} "${one.label}"`);
    assert.ok(!/^(item|review|icon|tap|control)$/i.test(one.label), `a generic word is no name: ${one.id} "${one.label}"`);
    assert.ok(!/\b(save|spent|got back|clear search)$/i.test(one.label) || one.label.includes(","), `a press alone is no name: ${one.id} "${one.label}"`);
  }
  const seen = new Map();
  for (const one of screensOf(canvas)) {
    const key = `${one.kind}\n${one.label}`;
    assert.ok(!seen.has(key), `"${one.label}" twice in ${one.kind}: ${seen.get(key)} and ${one.id}`);
    seen.set(key, one.id);
  }
});

test("a name met twice in one section takes what tells them apart, never a bare number", () => {
  const twins = [
    { ...STATES.find((one) => one.id === phone("select-entries-2")) },
    { ...STATES.find((one) => one.id === phone("select-entries-2")), id: "home-select-entries-3--phone", steps: [...STATES.find((one) => one.id === phone("clear-search")).steps, { click: "Select entries", role: "button" }] },
  ];
  const canvas = canvasOf([...STATES, twins[1]]);
  assert.equal(labelOf(canvas, phone("select-entries-2")), "History, select entries, from Rent", "the state it was reached from tells it apart");
  assert.equal(labelOf(canvas, "home-select-entries-3--phone"), "History, select entries", "and the one from the tab at rest needs nothing more");
  assert.equal(labelOf(canvasOf(), phone("select-entries-2")), "History, select entries", "alone in its section, it needs nothing more either");
  const doors = ["a", "b"].map((n) => ({ ...STATES.find((one) => one.id === phone("export-history")), id: `home-door-${n}--phone`, label: "Export history", surface: "Export history", steps: [...STATES.find((one) => one.id === phone("clear-search")).steps, { click: `css=#main > div:nth-of-type(${n === "a" ? 1 : 2}) > button` }], note: "After pressing Export" }));
  const numbered = canvasOf([...STATES, ...doors]);
  assert.deepEqual(doors.map((one) => labelOf(numbered, one.id)), ["Export history, second", "Export history, third"], "states alike but for their data say which they are, in words");
});

test("a sheet goes with the tab its presses open it over, whatever tab the explorer read live; a story is its door's, card by card", () => {
  /* The explorer works on from wherever a press left the page, so under an open sheet it may read another tab. */
  const misread = STATES.map((one) => (one.id === phone("item") ? { ...one, tab: "History" } : one));
  assert.equal(sectionOf(canvasOf(misread), phone("item")), "Budget dialogs");
  const trends = STATES.find((one) => one.id === phone("trends")).steps;
  const card = (id, steps, expect, note = "After pressing Review") => ({ id: `home-${id}--phone`, label: "Review", note, route: "/", kind: "Ledger", stateKind: "dialog", surface: "Review", steps: [...trends, ...steps], expect, device: "phone", fleeting: true, tab: "Trends" });
  const door = { click: "Q3 wrapped, not watched yet", role: "button" };
  const tap = { click: "Review", role: "dialog" };
  const answer = { click: "Raise to $125 a month", role: "button" };
  const story = [
    card("q3", [door], ["Jul – Sept went over the plan"], "After pressing Q3 wrapped, not watched yet"),
    card("q3-over", [door, tap], ["This one keeps going over"]),
    { ...card("q3-raised", [door, tap, answer], ["Raised to $125 a month from your next income"]), note: "After pressing Raise to $125 a month", fleeting: undefined },
    card("q3-facts", [door, tap, answer, tap, tap], ["A few things about Jul – Sept"]),
  ];
  const canvas = canvasOf([...STATES, ...story]);
  assert.deepEqual(story.map((one) => [sectionOf(canvas, one.id), labelOf(canvas, one.id)]), [
    ["Q3 wrapped", "Q3 wrapped, card 1"],
    ["Q3 wrapped", "Q3 wrapped, card 2"],
    ["Q3 wrapped", "Q3 wrapped, card 2, raise to $125 a month"],
    ["Q3 wrapped", "Q3 wrapped, card 4"],
  ], "the cards are counted by the taps that turned them, a state met again on the way included");
});

/* ------------------------------------------------------------------ round two: the canvas filmed for the talk (judge round 2) */

/* States of the demo app's second run (the video canvas), with the heading the explorer now records over a pressed row (`group`). */
const ROUND_TWO = [
  {"id":"home--phone","label":"Ledger","note":"The page at /","route":"/","kind":"Ledger","stateKind":"page","steps":[],"expect":["Ledger","Friday, 13 November, 18 days left"],"device":"phone","appName":"Ledger","tab":"Budget"},
  {"id":"home-groceries--phone","label":"Groceries","note":"After pressing 🛒 Groceries $129 $9 left this week of $260 this month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Groceries","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"}],"expect":["Settings","$9 left this week · $129 left this month"],"device":"phone","tab":"Budget","group":"Everyday spending"},
  {"id":"home-phone--phone","label":"Phone","note":"After pressing 📱 Phone Paid $30 a month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Phone","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(4)"}],"expect":["Settings","$30"],"device":"phone","tab":"Budget","group":"Once a month"},
  {"id":"home-internet--phone","label":"Internet","note":"After pressing 📶 Internet Paid $35 a month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Internet","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(3)"}],"expect":["Settings","$35"],"device":"phone","tab":"Budget","group":"Once a month"},
  {"id":"home-health--phone","label":"Health","note":"After pressing ❤️ Health $27 of $40 this month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Health","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(6)"}],"expect":["Settings","$27 left this month of $40"],"device":"phone","tab":"Budget","group":"Everyday spending"},
  {"id":"home-utilities--phone","label":"Utilities","note":"After pressing 💡 Utilities $55 $55 a month to pay","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Utilities","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(2)"}],"expect":["Settings","$55 to pay this month"],"device":"phone","tab":"Budget","group":"Once a month"},
  {"id":"home-history--phone","label":"History","note":"After pressing History","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"}],"expect":["This week","This month"],"device":"phone","tab":"History"},
  {"id":"home-edit--phone","label":"Edit","note":"After pressing Settings","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Edit","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(6)"},{"click":"css=#sheet-r > button"}],"expect":["Edit","Remove"],"device":"phone","tab":"Budget"},
  {"id":"home-edit-2--phone","label":"Edit","note":"After pressing Settings","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Edit","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(4)"},{"click":"css=#sheet-r > button"}],"expect":["Edit","Remove"],"device":"phone","tab":"Budget"},
  {"id":"home-item--phone","label":"❤️","note":"After pressing Remove","route":"/","kind":"Ledger","stateKind":"dialog","surface":"❤️","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(6)"},{"click":"css=#sheet-r > button"},{"click":"Remove","role":"button"}],"expect":["Remove Health?","Remove category"],"device":"phone","tab":"Budget"},
  {"id":"home-item-2--phone","label":"📱","note":"After pressing Remove","route":"/","kind":"Ledger","stateKind":"dialog","surface":"📱","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(4)"},{"click":"css=#sheet-r > button"},{"click":"Remove","role":"button"}],"expect":["Remove Phone?","What was spent in it stays in History and Trends"],"device":"phone","tab":"Budget"},
  {"id":"home-savings--phone","label":"Savings","note":"After pressing 💰 Savings $9,278 of $15,000, +$967 this month 61%","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Savings","steps":[{"click":"css=#main > section:nth-of-type(5) > button"}],"expect":["Settings","SAVED SO FAR"],"device":"phone","tab":"Budget","group":"Goals"},
  {"id":"home-new-laptop--phone","label":"New laptop","note":"After pressing 💻 78% New laptop $1,100 $60 a month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"New laptop","steps":[{"click":"css=#main > section:nth-of-type(5) > div:nth-of-type(2) > button:nth-of-type(1)"}],"expect":["Settings","SAVED SO FAR"],"device":"phone","tab":"Budget","group":"Goals"},
  {"id":"home-type--phone","label":"Type","note":"After pressing Type 🔑 Once a month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Type","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(4)"},{"click":"css=#sheet-r > button"},{"click":"Type 🔑 Once a month","role":"button"}],"expect":["🛒","Everyday spending"],"device":"phone","tab":"Budget"},
  {"id":"home-car--phone","label":"Car","note":"After pressing 🚗 31% Car $1,875 $75 a month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Car","steps":[{"click":"css=#main > section:nth-of-type(5) > div:nth-of-type(2) > button:nth-of-type(2)"}],"expect":["Settings","SAVED SO FAR"],"device":"phone","tab":"Budget","group":"Goals"},
  {"id":"home-select-entries--phone","label":"Select entries","note":"After pressing Select entries","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"},{"click":"Clear search","role":"button"},{"click":"css=#main > div:nth-of-type(3) > div:nth-of-type(10) > button"}],"expect":["Select entries","Cancel"],"device":"phone","tab":"History"},
  {"id":"home-save--phone","label":"Save","note":"After pressing Save","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(4)"},{"click":"css=#sheet-r > button"},{"click":"Save","role":"button"}],"expect":["Ledger","Friday, 13 November, 18 days left"],"device":"phone","fleeting":true,"tab":"Budget"},
  {"id":"home-categories--phone","label":"Categories","note":"After pressing Edit categories","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Categories","steps":[{"click":"Edit categories","role":"button"}],"expect":["Categories","Done"],"device":"phone","tab":"Budget"},
  {"id":"home-1-selected--phone","label":"1 selected","note":"After pressing Select all on Fri 13 Nov","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"},{"click":"Clear search","role":"button"},{"click":"css=#main > div:nth-of-type(3) > div:nth-of-type(10) > button"},{"click":"Select all on Fri 13 Nov","role":"button"}],"expect":["1 selected"],"device":"phone","tab":"History"},
  {"id":"home-settings--phone","label":"Settings","note":"After pressing Settings","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Settings","steps":[{"click":"Settings","role":"button"}],"expect":["Settings","Done"],"device":"phone","tab":"Budget","frame":true},
  {"id":"home-trends--phone","label":"Trends","note":"After pressing Trends","route":"/","kind":"Ledger","stateKind":"tab","steps":[{"click":"Trends","role":"tab"}],"expect":["All your money","$235"],"device":"phone","tab":"Trends","frame":true},
  {"id":"home-backup-and-restore--phone","label":"Backup and restore","note":"After pressing 💾 Backup and restore Last: 11 Nov","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Backup and restore","steps":[{"click":"Settings","role":"button"},{"click":"css=#sheet-body > div > button:nth-of-type(3)"}],"expect":["Backup","Save backup file"],"device":"phone","tab":"Budget"},
  {"id":"home-edit-8--phone","label":"Edit","note":"After pressing 🛒 Everyday spending Food, cafés, taxi","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Edit","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(4)"},{"click":"css=#sheet-r > button"},{"click":"Type 🔑 Once a month","role":"button"},{"click":"css=#sheet-body > div > button:nth-of-type(1)"}],"expect":["Remove","Name*"],"device":"phone","tab":"Budget"},
  {"id":"home-paid--phone","label":"Paid","note":"After pressing Paid","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(2)"},{"click":"Paid","role":"button"}],"expect":["Ledger","Friday, 13 November, 18 days left"],"device":"phone","fleeting":true,"tab":"Budget"},
  {"id":"home-item-6--phone","label":"🗑️","note":"After pressing Erase everything on this device","route":"/","kind":"Ledger","stateKind":"dialog","surface":"🗑️","steps":[{"click":"Settings","role":"button"},{"click":"Erase everything on this device","role":"button"}],"expect":["🗑️","Erase everything?"],"device":"phone","tab":"Budget"},
  {"id":"home-new-category--phone","label":"New category","note":"After pressing Add category","route":"/","kind":"Ledger","stateKind":"dialog","surface":"New category","steps":[{"click":"Edit categories","role":"button"},{"click":"css=#sheet-body > section:nth-of-type(1) > div:nth-of-type(2) > button"}],"expect":["New category","Name*"],"device":"phone","tab":"Budget","group":"Everyday spending"},
  {"id":"home-erase-everything--phone","label":"Erase everything","note":"After pressing Erase everything","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"Settings","role":"button"},{"click":"Erase everything on this device","role":"button"},{"click":"Erase everything","role":"button"}],"expect":["Ledger","Every dollar gets a category."],"device":"phone","fleeting":true,"tab":"Budget","firstRun":true},
  {"id":"home-edit-12--phone","label":"Edit","note":"After pressing 💰 SavingsMain","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Edit","steps":[{"click":"Edit categories","role":"button"},{"scroll":"css=#sheet-body > section:nth-of-type(4) > div:nth-of-type(2) > div > div:nth-of-type(1) > button"},{"click":"css=#sheet-body > section:nth-of-type(4) > div:nth-of-type(2) > div > div:nth-of-type(1) > button"}],"expect":["Edit","Remove"],"device":"phone","tab":"Budget","group":"Goals"},
  {"id":"home-new-category-2--phone","label":"New category","note":"After pressing Add category","route":"/","kind":"Ledger","stateKind":"dialog","surface":"New category","steps":[{"click":"Edit categories","role":"button"},{"click":"css=#sheet-body > section:nth-of-type(2) > div:nth-of-type(2) > button"}],"expect":["New category","Name*"],"device":"phone","tab":"Budget","group":"Once a month"},
  {"id":"home-new-category-3--phone","label":"New category","note":"After pressing Add category","route":"/","kind":"Ledger","stateKind":"dialog","surface":"New category","steps":[{"click":"Edit categories","role":"button"},{"scroll":"css=#sheet-body > section:nth-of-type(3) > div:nth-of-type(2) > button"},{"click":"css=#sheet-body > section:nth-of-type(3) > div:nth-of-type(2) > button"}],"expect":["New category","Name*"],"device":"phone","tab":"Budget","group":"Set aside"},
  {"id":"home-new-category-4--phone","label":"New category","note":"After pressing Add category","route":"/","kind":"Ledger","stateKind":"dialog","surface":"New category","steps":[{"click":"Edit categories","role":"button"},{"click":"css=#sheet-body > div > button"}],"expect":["New category","Name*"],"device":"phone","tab":"Budget"},
  {"id":"home-review-4--phone","label":"Review","note":"After pressing October wrapped, not watched yet","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Review","steps":[{"click":"Trends","role":"tab"},{"click":"October wrapped, not watched yet","role":"button"}],"expect":["October stayed on budget","$67"],"device":"phone","fleeting":true,"tab":"Trends"},
  {"id":"home-select-entries-2--phone","label":"Select entries","note":"After pressing Select entries","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"},{"click":"css=#main > div:nth-of-type(3) > div:nth-of-type(2) > button"}],"expect":["Select entries","Cancel"],"device":"phone","tab":"History"},
  {"id":"home-1-selected-2--phone","label":"1 selected","note":"After pressing Select all on Fri 13 Nov","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"History","role":"button"},{"click":"css=#main > div:nth-of-type(3) > div:nth-of-type(2) > button"},{"click":"Select all on Fri 13 Nov","role":"button"}],"expect":["1 selected"],"device":"phone","tab":"History"},
  {"id":"home-you-saved-999-for-savings--phone","label":"You saved $999 for Savings","note":"After pressing Review","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Review","steps":[{"click":"Trends","role":"tab"},{"click":"October wrapped, not watched yet","role":"button"},{"click":"Review","role":"dialog"}],"expect":["You saved $999 for Savings","+$999"],"device":"phone","fleeting":true,"tab":"Trends"},
  {"id":"home-a-few-things-about-october--phone","label":"A few things about October","note":"After pressing Review","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Review","steps":[{"click":"Trends","role":"tab"},{"click":"October wrapped, not watched yet","role":"button"},{"click":"Review","role":"dialog"},{"click":"Review","role":"dialog"}],"expect":["A few things about October","7"],"device":"phone","fleeting":true,"tab":"Trends"},
  {"id":"home-october-in-short--phone","label":"October, in short","note":"After pressing Review","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Review","steps":[{"click":"Trends","role":"tab"},{"click":"October wrapped, not watched yet","role":"button"},{"click":"Review","role":"dialog"},{"click":"Review","role":"dialog"},{"click":"Review","role":"dialog"}],"expect":["October, in short","Income"],"device":"phone","tab":"Trends"},
  {"id":"home-trends-2--phone","label":"Trends","note":"After pressing Review","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"Trends","role":"tab"},{"click":"October wrapped, not watched yet","role":"button"},{"click":"Review","role":"dialog"},{"click":"Review","role":"dialog"},{"click":"Review","role":"dialog"},{"click":"Review","role":"dialog"}],"expect":["Trends","All your money"],"device":"phone","tab":"Trends"},
  {"id":"home-goal-apartment-car-wedding--phone","label":"🎯 Goal Apartment, car, wedding","note":"After pressing 🎯 Goal Apartment, car, wedding","route":"/","kind":"Ledger","stateKind":"dialog","surface":"New category","steps":[{"click":"Edit categories","role":"button"},{"click":"css=#sheet-body > section:nth-of-type(1) > div:nth-of-type(2) > button"},{"click":"css=#sheet-body > div:nth-of-type(3) > div > div > button:nth-of-type(4)"}],"expect":["In it now","Add a target"],"device":"phone","tab":"Budget"},
  {"id":"home-copy-backup--phone","label":"Copy backup","note":"After pressing Copy backup","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"Settings","role":"button"},{"click":"css=#sheet-body > div > button:nth-of-type(3)"},{"click":"Copy backup","role":"button"}],"expect":["Ledger","Friday, 13 November, 18 days left"],"device":"phone","fleeting":true,"tab":"Budget"},
  {"id":"home-save-backup-file--phone","label":"Save backup file","note":"After pressing Save backup file","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"Settings","role":"button"},{"click":"css=#sheet-body > div > button:nth-of-type(3)"},{"click":"Save backup file","role":"button"}],"expect":["Ledger","Friday, 13 November, 18 days left"],"device":"phone","fleeting":true,"tab":"Budget"},
  {"id":"home-utilities-2--phone","label":"Utilities","note":"After pressing 💡 Utilities Paid $55 a month","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Utilities","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(2)"},{"click":"Paid","role":"button"},{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(2)"}],"expect":["Settings","$55"],"device":"phone","tab":"Budget","group":"Once a month"},
  {"id":"home-or-start-with-example-categories--phone","label":"Or start with example categories","note":"After pressing Or start with example categories","route":"/","kind":"Ledger","stateKind":"page","steps":[{"click":"Settings","role":"button"},{"click":"Erase everything on this device","role":"button"},{"click":"Erase everything","role":"button"},{"click":"Or start with example categories","role":"button"}],"expect":["Friday, 13 November, 18 days left","GETTING STARTED"],"device":"phone","fleeting":true,"tab":"Budget"},
  {"id":"home-edit-15--phone","label":"Edit","note":"After pressing 🎯 Goal Apartment, car, wedding","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Edit","steps":[{"click":"css=#main > section:nth-of-type(3) > div:nth-of-type(2) > button:nth-of-type(4)"},{"click":"css=#sheet-r > button"},{"click":"Type 🔑 Once a month","role":"button"},{"click":"css=#sheet-body > div > button:nth-of-type(4)"}],"expect":["Remove","Name*"],"device":"phone","tab":"Budget"},
  {"id":"home-income--phone","label":"Income","note":"After pressing Add your first income","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Income","steps":[{"click":"Settings","role":"button"},{"click":"Erase everything on this device","role":"button"},{"click":"Erase everything","role":"button"},{"click":"Or start with example categories","role":"button"},{"click":"Add your first income","role":"button"}],"expect":["Income","Main income"],"device":"phone","tab":"Budget"},
  {"id":"home-extra-income-2--phone","label":"Extra income","note":"After pressing Extra income","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Income","steps":[{"click":"Settings","role":"button"},{"click":"Erase everything on this device","role":"button"},{"click":"Erase everything","role":"button"},{"click":"Or start with example categories","role":"button"},{"click":"Add your first income","role":"button"},{"click":"Extra income","role":"button"}],"expect":["Add to Savings (example)"],"device":"phone","tab":"Budget"},
  {"id":"home-groceries-example--phone","label":"Groceries (example)","note":"After pressing 🛒 Groceries (example) $0 $300 a month left","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Groceries (example)","steps":[{"click":"Settings","role":"button"},{"click":"Erase everything on this device","role":"button"},{"click":"Erase everything","role":"button"},{"click":"Or start with example categories","role":"button"},{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"}],"expect":["Settings","$0 left this month of $300"],"device":"phone","tab":"Budget","group":"Everyday spending"},
  {"id":"home-eating-out-example--phone","label":"Eating out (example)","note":"After pressing ☕ Eating out (example) $0 $100 a month left","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Eating out (example)","steps":[{"click":"Settings","role":"button"},{"click":"Erase everything on this device","role":"button"},{"click":"Erase everything","role":"button"},{"click":"Or start with example categories","role":"button"},{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(2)"}],"expect":["Settings","$0 left this month of $100"],"device":"phone","tab":"Budget","group":"Everyday spending"},
  {"id":"home-got-back-7--phone","label":"Got back","note":"After pressing Got back","route":"/","kind":"Ledger","stateKind":"dialog","surface":"Groceries (example)","steps":[{"click":"Settings","role":"button"},{"click":"Erase everything on this device","role":"button"},{"click":"Erase everything","role":"button"},{"click":"Or start with example categories","role":"button"},{"click":"css=#main > section:nth-of-type(2) > div:nth-of-type(2) > button:nth-of-type(1)"},{"click":"Got back","role":"button"}],"expect":["Type an amount first"],"device":"phone","tab":"Budget"},
  {"id":"home-budget--phone","label":"Budget","note":"After pressing Budget","route":"/","kind":"Ledger","stateKind":"tab","steps":[{"click":"Trends","role":"tab"},{"click":"October wrapped, not watched yet","role":"button"},{"click":"Review","role":"dialog"},{"click":"Review","role":"dialog"},{"click":"Review","role":"dialog"},{"click":"Review","role":"dialog"},{"click":"Budget","role":"tab"}],"expect":["Ledger","Friday, 13 November, 18 days left"],"device":"phone","tab":"Budget","frame":true},
];

const roundTwo = (states = ROUND_TWO) => canvasOf(states);

test("sibling sheets of one kind are one section, named by their list's heading; confirmations of one verb one more", () => {
  const canvas = roundTwo();
  const sections = canvas.explored.kinds.map((one) => one.id);
  assert.deepEqual(sections, [
    "Budget", "Everyday spending", "Once a month", "Edit", "Remove confirmations", "Goals", "New category", "Budget dialogs",
    "History", "Trends", "October wrapped",
    "Settings", "Settings dialogs",
    "First run", "Example budget",
  ]);
  assert.deepEqual(["phone", "internet", "utilities", "utilities-2"].map((id) => sectionOf(canvas, phone(id))), ["Once a month", "Once a month", "Once a month", "Once a month"], "the receipts, a sheet shown once among them");
  assert.deepEqual(["savings", "new-laptop", "car"].map((id) => sectionOf(canvas, phone(id))), ["Goals", "Goals", "Goals"], "the main goal's card joins the goals under the same heading");
  assert.deepEqual(["item", "item-2"].map((id) => sectionOf(canvas, phone(id))), ["Remove confirmations", "Remove confirmations"]);
  assert.deepEqual(screensOf(canvas).filter((one) => one.kind === "Budget dialogs").map((one) => one.label), ["Type", "Categories"], "what is left is a sheet of its own kind each");
  /* With no heading recorded (an older run), the kind is named by its first sheet, never a catch-all. */
  const unnamed = roundTwo(ROUND_TWO.map(({ group, ...rest }) => rest));
  assert.equal(sectionOf(unnamed, phone("internet")), "Phone and 2 more");
});

test("a page a door's sheet closes back to is its tab's: the Budget after a backup is the Budget's, not Settings'", () => {
  const canvas = roundTwo();
  assert.deepEqual(["copy-backup", "save-backup-file"].map((id) => [sectionOf(canvas, phone(id)), labelOf(canvas, phone(id))]), [
    ["Budget", "Budget, after Copy backup"],
    ["Budget", "Budget, after Save backup file"],
  ]);
  assert.deepEqual(screensOf(canvas).filter((one) => one.kind === "Settings").map((one) => one.id), [phone("settings")]);
});

test("the first run and the example budget it opens are two sections", () => {
  const canvas = roundTwo();
  assert.deepEqual(["erase-everything", "income", "extra-income-2"].map((id) => sectionOf(canvas, phone(id))), ["First run", "First run", "First run"], "the first income is the first run's");
  assert.deepEqual(["or-start-with-example-categories", "groceries-example", "got-back-7", "eating-out-example"].map((id) => sectionOf(canvas, phone(id))), ["Example budget", "Example budget", "Example budget", "Example budget"]);
  assert.equal(labelOf(canvas, phone("or-start-with-example-categories")), "Example budget");
  assert.equal(labelOf(canvas, phone("got-back-7")), "Groceries (example), type an amount first", "a message the press put up, not the press");
});

test("short names that read well: no word said twice, no badge run into a name, no bare counter, the type picked", () => {
  const canvas = roundTwo();
  const names = {
    save: "Budget, after Save in Phone",
    paid: "Budget, after Paid in Utilities",
    budget: "Budget, after October wrapped",
    "trends-2": "Trends, after October wrapped",
    utilities: "Utilities",
    "utilities-2": "Utilities, paid",
    "edit-12": "Edit, Savings",
    "edit-15": "Edit, Goal picked",
    "edit-8": "Edit, Everyday spending picked",
    "new-category": "New category, Everyday spending",
    "new-category-2": "New category, Once a month",
    "new-category-3": "New category, Set aside",
    "new-category-4": "New category",
    "goal-apartment-car-wedding": "New category, Goal pressed",
  };
  for (const [id, name] of Object.entries(names)) assert.equal(labelOf(canvas, phone(id)), name, id);
  for (const one of screensOf(canvas)) {
    const parts = one.label.split(/,\s*/);
    assert.ok(new Set(parts.map((part) => part.toLowerCase())).size === parts.length, `a part said twice: "${one.label}"`);
    assert.ok(!/\b\d+,|\s\d+$|^\S+ \d+,/.test(one.label) || /\$|typed|card|\d+ (?:nov|oct|dec)/i.test(one.label), `a bare counter: "${one.label}"`);
    assert.ok(!/\p{Ll}\p{Lu}\p{Ll}/u.test(one.label.replace(/\b(?:iPhone|iPad)\b/g, "")), `a badge run into a name: "${one.label}"`);
    assert.ok(one.label.split(" ").length <= 7, `too long: "${one.label}"`);
  }
});

test("the explorer's grouping fields stay out of the canvas: it reads each frame's section and name", () => {
  for (const one of screensOf(canvasOf())) for (const field of ["appName", "tab", "frame", "firstRun", "group", "stateKind", "surface"]) assert.equal(one[field], undefined, `${one.id} keeps ${field}`);
});

test("a run that is no one-page app keeps today's sections and names", () => {
  const states = STATES.map(({ appName, tab, frame, firstRun, ...rest }) => rest);
  const canvas = canvasOf(states);
  assert.equal(canvas.title, "Home");
  assert.equal(canvas.explored.kinds[0].id, "Home");
  assert.ok(canvas.explored.kinds.some((one) => one.id === "Dialogs"));
  for (const one of screensOf(canvas)) assert.equal(one.label, states.find((state) => state.id === one.id).label, one.id);
  /* The phone's Home section holds more than a dozen screens, so it is split into parts (tool/section-cap.mjs). */
  assert.match(sectionOf(canvas, phone("clear-search")), /^Home(, \d+ of \d+)?$/);
  assert.equal(labelOf(canvas, phone("clear-search")), "Clear search");
});

/* ------------------------------------------------------------------ the explorer records what the grouping reads */

const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

/**
 * A one-page app: a tab bar (Budget, History) beside a Settings button in its header, rows that open a keypad sheet, a History
 * tab with a filter and entries, Settings with a page of its own and an erase that leads to the first run.
 */
const COINS = `<!doctype html><html><head><meta charset="utf-8"><title>Coins</title>
<style>body{margin:0;font:16px/1.4 sans-serif} main{padding:16px} .row{display:block;width:100%;text-align:left;margin:2px 0}
#sheet{position:fixed;inset:40px 16px auto;background:#fff;border:1px solid #333;padding:16px}</style></head><body>
<header><h1 id="title">Coins</h1><button id="gear" type="button" aria-label="Settings">*</button></header>
<main id="main"></main>
<nav id="dock"><div role="tablist"><button role="tab" type="button" data-tab="budget">Budget</button><button role="tab" type="button" data-tab="history">History</button></div></nav>
<section id="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" hidden><h2 id="sheet-title"></h2><div id="sheet-body"></div></section>
<script>
  let tab = "budget", erased = false, week = false;
  const $ = (id) => document.getElementById(id);
  const button = (text, onclick, cls) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.onclick = onclick; if (cls) b.className = cls; return b; };
  const close = () => { $("sheet").hidden = true; };
  addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  function sheet(title, lines, buttons) {
    $("sheet-title").textContent = title;
    const body = $("sheet-body"); body.textContent = "";
    for (const line of lines) { const p = document.createElement("p"); p.textContent = line; body.append(p); }
    for (const [text, go] of buttons) body.append(button(text, go));
    $("sheet").hidden = false;
  }
  function keypad(name, left) {
    sheet(name, [left + " left this month"], [["1", () => sheet(name, ["$1", left + " left this month"], [])]]);
  }
  function settings() {
    sheet("Settings", ["Everything about Coins"], [
      ["Currency", () => sheet("Currency", ["Dollars"], [["Euros", () => sheet("Currency", ["Euros picked"], [])]])],
      ["Erase everything", () => sheet("", ["Erase everything?", "Every coin goes"], [["Erase everything", () => { erased = true; close(); render(); }]])],
    ]);
  }
  function render() {
    const main = $("main"); main.textContent = "";
    $("dock").hidden = erased; $("gear").hidden = erased;
    if (erased) {
      main.innerHTML = "<h2>Every coin counts</h2>";
      main.append(button("Start with examples", () => { erased = false; render(); }));
      return;
    }
    for (const b of document.querySelectorAll("[role=tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
    if (tab === "history") {
      main.innerHTML = "<h2>History</h2><p>" + (week ? "This week: 2 entries" : "This month: 5 entries") + "</p>";
      main.append(button("This week", () => { week = true; render(); }));
      main.append(button("\u2615 Coffee \u2212$3", () => sheet("Entry", ["Coffee at the station"], []), "row"));
      main.append(button("\ud83d\ude8c Bus pass \u2212$20", () => sheet("Entry", ["Bus pass for the month"], []), "row"));
      return;
    }
    main.innerHTML = "<h2>Budget</h2><p>Left this month</p>";
    const everyday = document.createElement("section"); everyday.innerHTML = "<h3>Everyday</h3>";
    everyday.append(button("\ud83d\uded2 Food $40", () => keypad("Food", "$40"), "row"), button("\ud83d\ude8c Bus $10", () => keypad("Bus", "$10"), "row"));
    main.append(everyday);
  }
  $("gear").onclick = settings;
  for (const b of document.querySelectorAll("[role=tab]")) b.onclick = () => { tab = b.dataset.tab; week = false; close(); render(); };
  render();
</script></body></html>`;

const explore = (root, slug, args) =>
  new Promise((resolve) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("CANVAS_") && name !== "DESIGN_CANVAS_PREPARED"));
    const child = spawn(process.execPath, toolArgs("explore.mjs", root, ["--canvas", slug, ...args]), { cwd: root, env });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

test("the explorer records the app's name, each state's tab, a door in the app's frame and the first run, and the canvas groups by them", { skip: NO_SKILL_DEPS, timeout: 600_000 }, async () => {
  const server = http.createServer((req, res) => {
    if (new URL(req.url, "http://x").pathname !== "/") return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html" }).end(COINS);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const root = mkdtempSync(path.join(tmpdir(), "sections-one-page-"));
  made.push(root);
  write(root, "index.html", "<!doctype html><p>Coins</p>\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: `http://127.0.0.1:${server.address().port}` }));
  const { code, output } = await explore(root, "coins", ["--lanes", "2", "--no-phone", "--no-tablet"]);
  assert.equal(code, 0, output);
  const explored = JSON.parse(readFileSync(path.join(root, "design-canvas/generated/coins.json"), "utf8"));
  const states = explored.flows.flatMap((flow) => flow.screens);
  const list = JSON.stringify(states.map((one) => [one.id, one.label, one.tab ?? null, one.frame ?? null, one.firstRun ?? null, one.expect]), null, 1);
  const showing = (words) => states.find((one) => (one.expect ?? []).some((line) => line.includes(words)));
  const rest = states.find((one) => (one.steps ?? []).length === 0);
  assert.equal(rest.appName, "Coins", list);
  assert.equal(rest.app, undefined, "`app` stays the declaration's own field (the app a frame is drawn from)");
  assert.equal(rest.tab, "Budget", list);
  assert.equal(showing("This month: 5 entries")?.tab, "History", `the History tab:\n${list}`);
  assert.equal(showing("Everything about Coins")?.frame, true, `Settings is pressed in the app's frame:\n${list}`);
  assert.equal(showing("Every coin counts")?.firstRun, true, `the erase confirmed leads to the first run:\n${list}`);
  assert.ok(!states.some((one) => one.firstRun && one !== showing("Every coin counts")), "only the state the erase reached is marked");
  assert.equal(showing("$40 left this month")?.group, "Everyday", `a row's sheet records the heading of the row's list:\n${list}`);

  const [canvas] = pageCanvases(explored, { taken: ["design-system", "coins"] });
  const screens = screensOf(canvas);
  const where = (words) => screens.find((one) => (one.expect ?? []).some((line) => line.includes(words)));
  const named = JSON.stringify(screens.map((one) => [one.kind, one.label]), null, 1);
  assert.equal(canvas.title, "Coins", named);
  assert.equal(where("This month: 5 entries")?.kind, "History", named);
  assert.equal(where("This month: 5 entries")?.label, "History", named);
  assert.equal(where("This week: 2 entries")?.label, "History, this week", named);
  assert.equal(where("Everything about Coins")?.kind, "Settings", named);
  assert.equal(where("Every coin counts")?.kind, "First run", named);
  assert.equal(where("$1")?.label, "Food, $1 typed", named);
  /* The rows' sheets are one kind under their list's heading, once both were opened. */
  if (where("$10 left this month")) assert.deepEqual([where("$40 left this month")?.kind, where("$10 left this month")?.kind], ["Everyday", "Everyday"], named);
  /* The entries opened are History's: one sheet shown twice is a section of its own, shown once it is one of History's dialogs. */
  const entries = screens.filter((one) => (one.expect ?? []).some((line) => /Coffee at the station|Bus pass for the month/.test(line)));
  assert.ok(entries.length >= 1, named);
  assert.deepEqual([...new Set(entries.map((one) => one.kind))], [entries.length > 1 ? "Entry" : "History dialogs"], named);
  assert.ok(!screens.some((one) => ["Home", "Dialogs"].includes(one.kind)), named);
});
