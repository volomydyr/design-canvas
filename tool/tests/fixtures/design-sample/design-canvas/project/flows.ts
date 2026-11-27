/**
 * The sample canvas behind the design reference (tool/design-ref/): a small, invented app drawn the way a project
 * declares its screens. It holds one of everything the reference viewer can draw: sections of grouped screens, two
 * user flows with step and branch arrows and one press highlight, an explanation step, a phone twin, a frame whose
 * capture failed its claim, and an exploration with two options (both pinned states of the items page) and the switch to today's screen.
 * A second, picture-less canvas makes the canvas switcher appear.
 *
 * Written in the schema of skill commit e5c39c8 and nothing newer, so the reference viewer reads it as it stands.
 * The pictures are synthetic (tool/design-ref/make-pictures.py), and the comments sit in ../comments/sample.json.
 */
export const SAMPLE = {
  title: "Sample app",
  note: "A small invented app, drawn to lock how the canvas itself looks",
  viewport: { w: 1440, h: 900 },
  devices: { phone: { w: 390, h: 844 } },
  frameScale: 0.8,
  kinds: [
    { id: "Pages", whatBelongs: "Whole pages a person lands on" },
    { id: "Forms", whatBelongs: "A page or state where a person types" },
    { id: "Lists", whatBelongs: "A page that is mostly a list of items" },
  ],
  flows: [
    {
      id: "sign-in",
      title: "Signing in",
      note: "A returning person signs in and lands on the home page",
      screens: [
        {
          id: "welcome",
          label: "Welcome",
          note: "The first page a visitor sees",
          route: "/welcome",
          kind: "Pages",
          source: ["app/welcome/page.tsx", "components/welcome-hero.tsx"],
          expect: ["Welcome back"],
        },
        {
          id: "sign-in",
          label: "Sign in",
          note: "Email and password",
          route: "/sign-in",
          kind: "Forms",
          source: ["app/sign-in/page.tsx"],
          expect: ["Sign in"],
        },
        {
          id: "sign-in-error",
          label: "Sign in: wrong password",
          note: "The password did not match",
          route: "/sign-in",
          state: "error",
          kind: "Forms",
          source: ["app/sign-in/page.tsx"],
          expect: ["That password is not right"],
        },
        {
          id: "check-email",
          label: "Check your email",
          note: "The sign-in link arrives by email",
          explain: "The person opens the sign-in link from their inbox, outside this app",
          explainKind: "outside",
        },
        {
          id: "home",
          label: "Home",
          note: "What a signed-in person sees first",
          route: "/home",
          kind: "Pages",
          source: ["app/home/page.tsx", "components/home-summary.tsx", "components/recent-items.tsx", "lib/greeting.ts"],
          expect: ["Good morning"],
        },
      ],
      edges: [
        { from: "welcome", to: "sign-in", label: "Presses Sign in", origin: "Sign in" },
        { from: "sign-in", to: "sign-in-error", label: "Wrong password", kind: "branch" },
        { from: "sign-in", to: "check-email", label: "Asks for a link", kind: "branch" },
        { from: "check-email", to: "home", label: "Opens the link" },
        { from: "sign-in", to: "home", label: "Presses Continue" },
      ],
    },
    {
      id: "items",
      title: "Working with items",
      note: "Finding an item, opening it and changing it",
      screens: [
        {
          id: "item-list",
          label: "Items",
          note: "Every item, newest first",
          route: "/items",
          kind: "Lists",
          source: ["app/items/page.tsx"],
          expect: ["Items"],
          twin: "item-list-phone",
        },
        {
          id: "item-list-empty",
          label: "Items: none yet",
          note: "Before the first item is added",
          route: "/items",
          state: "empty",
          kind: "Lists",
          source: ["app/items/page.tsx"],
          expect: ["No items yet"],
        },
        {
          id: "item-detail",
          label: "Item",
          note: "One item with its details",
          route: "/items/1",
          kind: "Pages",
          source: ["app/items/[id]/page.tsx"],
          expect: ["Details"],
        },
        {
          id: "item-edit",
          label: "Edit item",
          note: "Changing an item's name and notes",
          route: "/items/1/edit",
          kind: "Forms",
          source: ["app/items/[id]/edit/page.tsx"],
          expect: ["Save changes"],
        },
        {
          id: "item-list-phone",
          label: "Items",
          note: "Every item, newest first",
          route: "/items",
          kind: "Lists",
          device: "phone",
          twin: "item-list",
          source: ["app/items/page.tsx"],
          expect: ["Items"],
        },
      ],
      edges: [
        { from: "item-list", to: "item-detail", label: "Opens an item" },
        { from: "item-list", to: "item-list-empty", label: "No items", kind: "branch" },
        { from: "item-detail", to: "item-edit", label: "Presses Edit" },
      ],
    },
  ],
  explorations: [
    {
      id: "list-layout",
      surface: "Items page",
      title: "How the list reads",
      note: "Two ways to lay out the items page",
      round: 1,
      original: "item-list",
      screens: [
        {
          id: "list-cards",
          label: "Cards",
          note: "Each item as a card in a grid",
          route: "/items",
          state: "cards",
          redesigns: "item-list",
          source: ["app/items/page.tsx"],
        },
        {
          id: "list-compact",
          label: "Compact rows",
          note: "Dense rows with the actions on the right",
          route: "/items",
          state: "compact",
          redesigns: "item-list",
          source: ["app/items/page.tsx"],
        },
      ],
    },
  ],
};

/**
 * A second canvas, so the canvas switcher shows in the top-left corner as it did in a project with several canvases.
 * Only its title and frame count are drawn; it has no pictures of its own.
 */
export const NOTES = {
  title: "Sample notes",
  note: "A second canvas, listed in the switcher",
  viewport: { w: 1440, h: 900 },
  frameScale: 0.8,
  flows: [
    {
      id: "notes",
      title: "Writing a note",
      note: "Opening the notes page and adding one",
      screens: [
        { id: "note-list", label: "Notes", note: "Every note", route: "/notes", kind: "Lists", source: ["app/notes/page.tsx"] },
        { id: "note-new", label: "New note", note: "An empty note", route: "/notes/new", kind: "Lists", source: ["app/notes/new/page.tsx"] },
      ],
      edges: [{ from: "note-list", to: "note-new", label: "Presses New note" }],
    },
  ],
};

export const CANVASES = {
  sample: SAMPLE,
  notes: NOTES,
};
