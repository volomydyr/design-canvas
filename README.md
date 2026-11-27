# Design Canvas

🇺🇦  Design Canvas це скіл для Claude Code, який збирає кожен екран і кожен стан вашого реального продукту в одному місці, для вас і особливо для ваших AI агентів.

Ідея досить проста: перш ніж щось дизайнити, вам і особливо вашому АІ агенту треба максимально зрозуміти продукт. А далі не просто використовувати цей контекст як референс для прототипів, а працювати поверх реального коду. Детальну інструкцію та повний опис можна знайти нижче англійською.

[Сайт Design Canvas](https://volomydyr.com/design-canvas) · [Звʼязатися з автором (LinkedIn)](https://www.linkedin.com/in/merlenkov/) · [Телеграм спільнота про АІ та Дизайн (1,400+ учасників)](https://t.me/+RzzmoFVG5awzYjIy)

<br>

## Getting started

AI builds the first 90% of a design in minutes, but the last 10% takes hours. **Design Canvas** is a skill for [Claude Code](https://docs.anthropic.com/en/docs/claude-code) made to help with that part. It puts every screen of your real product in one place, for you and especially your AI agents, so you both understand the product before designing anything, and then work on top of its real code.

**Open Claude Code in your terminal and run these two commands, one at a time:**

```
/plugin marketplace add volomydyr/design-canvas
```

```
/plugin install design-canvas@design-canvas
```

That's it. The skill is available in every Claude Code session from now on. **Start a new session in your project, with your app running the way you normally run it, and type:**

```
put this product on a canvas
```

Claude asks whether you want the whole product or one part of it, then opens your real app and photographs every screen it can reach. When it's done, open the link it gives you, check the screens, leave comments, and improve the design in real code. If your product needs a login, Claude opens a browser window where you sign in yourself, once.

<br>

## How it works

One skill and no commands to remember: you ask in plain words, and Claude does the rest. The list below is just so you can see what's possible.

| Ask Claude | What happens |
|------------|--------------|
| "Put this product on a canvas" | Claude goes through your app and photographs every screen and state it can reach. You get one canvas per page, with screens grouped side by side and drawn as user flows |
| "Add the phone and tablet sizes" | Claude goes through every page again at that size and puts those screens behind a switch on the same canvas |
| Drag a box on a screen, type a comment, press Send to Claude | Claude gets the screenshot with your box on it, fixes the code and retakes the screen. You approve the fix or send it back |
| "Show me options for this screen, here are screenshots I like" | Each option is built in your code, inside the real screen, and shown side by side. You like or dislike them, and your pick is built into the app |
| "Build the Design System" | A canvas of the components your screens actually use, each with its variants and states, plus a Cleanup tab of copies and look-alikes |
| "Update the canvas" | Only the screens whose code changed are photographed again, marked so you can review the differences |
| "Make a page for my team" | One view of your canvas becomes a claude.ai page your teammates open from a link and comment on |

<br>

## FAQ

### What is it

<details>
<summary>1. What is Design Canvas and what does it do?</summary>
<br>

AI builds the first 90% of a design in minutes, but the last 10% takes hours. Design Canvas is a Claude Code skill made to help with that part. The idea is simple: before designing anything, you and especially your AI agent need to understand the product as well as possible, and work on top of its real code.
</details>

<details>
<summary>2. Is it a separate app or a plugin for Claude Code?</summary>
<br>

It's a Claude Code skill, packaged as a plugin you add with two commands. The canvas it creates opens right in your browser.
</details>

<details>
<summary>3. Do I need to know how to code to use it?</summary>
<br>

No, Claude writes the code and runs everything for you. But like with any tool, the result depends on you: your design skills, and ideally some programming basics. If you're new to those, [my article on the technical basics for designers](https://volomydyr.com/tehnichna-baza-dlya-dyzainu) is a good start (in Ukrainian).
</details>

<details>
<summary>4. Is Design Canvas only made for designers?</summary>
<br>

It's made for designers working on real products, but anyone who can run the app can use it. Product managers and developers can also open a shared canvas page in their browser and leave comments there.
</details>

<details>
<summary>5. How is it different from Figma or Claude Design?</summary>
<br>

Figma shows drawings of a product, and Claude Design builds separate HTML prototypes. Design Canvas shows screenshots of your real running app, and every new design option is built in your app's own code. It's made for products that already exist, not for starting from a blank page.
</details>

<details>
<summary>6. Isn't it the same as Paper or Dessn?</summary>
<br>

Not really, it's an indirect competitor at most. They're apps you sign up for, and Design Canvas is a skill: you ask Claude to generate a canvas, and it does that locally, from a special template. I'd say it's closer to a Storybook. It's also free, so you don't pay for a separate subscription, and there's no third-party app to connect your Claude account to. And since it works right in your code, it's an add-on to anything else you use in Claude Code. For example, I use it together with the design framework I built at my company.
</details>

### How to install it

<details>
<summary>7. Is it free, and do I need a Claude subscription?</summary>
<br>

Design Canvas itself is free. It works inside Claude Code, which comes with any paid Claude subscription. For complex products and tasks, Max or Ultra works best.
</details>

<details>
<summary>8. Does it work with Codex or other AI tools?</summary>
<br>

No, it's made for Claude Code only. Its safety checks run inside Claude Code and team pages are shared through claude.ai, so other AI tools wouldn't get them.
</details>

<details>
<summary>9. Does it work on Windows and Linux computers?</summary>
<br>

Right now it's built and tested on macOS. Linux should work for web apps but hasn't been tested yet, and Windows isn't supported. iPhone apps always need a Mac with Xcode.
</details>

<details>
<summary>10. Does it need anything else installed to work?</summary>
<br>

Besides Claude Code, you need Node.js 20 or newer, and your project set up the way you normally run it. The plugin downloads everything else it needs by itself on the first run, outside your project, so nothing is added to your project's dependencies. Mobile apps also need their platform's tools: Xcode on a Mac, the Android emulator, or Flutter. For exploring new designs, install the Impeccable design skill, and have a few screenshots of products you like or Mobbin connected. If you're not sure what to install or how, just ask Claude in the same chat.
</details>

<details>
<summary>11. How do I update it when a new version is out?</summary>
<br>

In Claude Code, open /plugin, go to Marketplaces and update design-canvas, or turn on auto-update there once. Then start a new session. Your projects catch up on their own the next time you use the canvas, and your screens and comments are kept.
</details>

### What it supports

<details>
<summary>12. Which products does it support? Mobile apps too?</summary>
<br>

Web and mobile apps you can run on your computer. On the web that's React, Next.js, Vue, Svelte, Angular or plain HTML, with React and Next.js the most tested. Mobile apps work too: React Native, native iOS, Android and Flutter apps are photographed in the iPhone simulator on a Mac or in the Android emulator. Mobile support is newer, so expect rough edges.
</details>

<details>
<summary>13. What if I can't access the code, only the site?</summary>
<br>

It needs your product's code: it runs the app on your computer, and every fix or new design is made in that code.
</details>

<details>
<summary>14. What if my product needs a login to see it?</summary>
<br>

That's fine. The first time, Claude opens a browser window where you sign in yourself, and the canvas reuses that session for its screenshots. When the session expires, Claude asks you to sign in again.
</details>

<details>
<summary>15. Can I use it for a new product with no code yet?</summary>
<br>

Not yet. It works with a product that already runs, so with no code there's nothing to show. Once you have a first working version, even a small one, you can put it on a canvas and explore new screens inside it.
</details>

<details>
<summary>16. How big a product can it handle, and how fast?</summary>
<br>

It depends on the product and the task. A first canvas of a small app takes a few minutes, while bigger products and longer jobs, like an exploration with several rounds of fixes, can take hours. After the first run, only the screens whose code changed are photographed again.
</details>

### Is it safe to use

<details>
<summary>17. Can it change, push or break my code on its own?</summary>
<br>

It never commits or pushes your code. The few lines it adds to your app stay out of every commit, and Claude is stopped from pushing them. Beyond those, your code changes only when you ask Claude to fix something or build a design you picked.
</details>

<details>
<summary>18. Is it safe for company code and customer data?</summary>
<br>

The canvas runs only on your computer, and its screenshots, comments and saved login stay in a folder that's kept out of git unless you choose to share it. Claude does look at the screenshots, like in any other Claude Code session, and besides that they're uploaded only when you ask for a team page. So your company's rules for using Claude apply here too.
</details>

<details>
<summary>19. Can it save or delete data while it explores the app?</summary>
<br>

No. While Claude explores and photographs your app, every request that would save, change or delete data is blocked, so your records stay as they were. What it can't block is an app that saves something just because a page was opened, or one that saves over a live connection the canvas can't read, which is rare. If your app needs a specific request to get through, you can allow it by name.
</details>

### How it works

<details>
<summary>20. Are the screens real, and how does it find them?</summary>
<br>

Yes, every screen is a screenshot of your app actually running, taken only once the page has fully loaded and stopped moving. To find them, Claude opens your pages and presses their buttons, tabs and menus like a person would. Screens it can't reach by itself, like those behind a paid plan, are added when you ask.
</details>

<details>
<summary>21. Do the screens update when my product changes?</summary>
<br>

Not on their own. Ask Claude to update the canvas, and it retakes only the screens that changed and marks them so you can review the differences. When one change touches many screens, it marks one example instead of all of them.
</details>

<details>
<summary>22. Can I see both desktop and mobile screen sizes?</summary>
<br>

Yes. Desktop comes by default, and if you ask for phone or tablet, Claude goes through every page again at that size and puts those screens behind a switch on the same canvas.
</details>

<details>
<summary>23. What does the Design System tab show and do?</summary>
<br>

Claude builds it when you ask, and offers it before exploring a new page made of many of your existing parts. It shows the components your screens actually use, each with its variants and states. Its Cleanup tab lists copies and look-alikes for you to fix or keep, and once it exists, Claude is stopped from drawing its own button, input, dialog or table where you already have one.
</details>

<details>
<summary>24. How much time does it actually save me?</summary>
<br>

It's slower than tools like Claude Design, and that's on purpose. That time goes into the details AI usually skips: the screens and states of your product it can reach, including empty and error states, and every new design built and checked in your real code. So the first result takes longer, but you skip the hours or days of fixing small issues that a fast first draft usually leaves behind.
</details>

### How to design

<details>
<summary>25. How do I check a fix, and what if I dislike it?</summary>
<br>

When Claude finishes working on a comment, it shows up under Comments to Review at the bottom of the canvas, with the new screenshot. If the fix is right, press Approve. If not, press Dismiss and write what's still wrong, and the same comment goes back to Claude with its history the next time you send your comments.
</details>

<details>
<summary>26. How does exploring work? Are those options real code?</summary>
<br>

You give Claude a few screenshots of products you like, or let it find them with Mobbin, and ask for options on any screen. Claude builds three by default as real code in your project, inside the real screen, and photographs each one. You like or dislike them, liked ones get refined, and when you're done, your pick is built into the app.
</details>

<details>
<summary>27. What happens to the options I don't pick?</summary>
<br>

They're set aside, not deleted. Their code stays in your project's canvas folder, so Claude can bring one back if you change your mind. Only the options you pick get built into the app.
</details>

<details>
<summary>28. Will new designs follow my design system?</summary>
<br>

Yes, as long as your design system lives in your code. New designs use your own components and styles, and Claude is stopped when it tries to draw its own instead. Only when you ask for a completely new design does each option bring its own look.
</details>

### How to share

<details>
<summary>29. Can my team see the canvas without Claude Code?</summary>
<br>

Yes. Claude can turn any view of your canvas, like its explorations or user flows, into a sharable artifact on claude.ai. Your teammates open it from a link with nothing to install, signed in to the same Claude organization as you.
</details>

<details>
<summary>30. Can my teammates leave their comments too?</summary>
<br>

Yes, on that same page. With edit access, they draw a box on any screen and type a comment. When you ask, Claude reads their comments, works on them and can reply right on the page.
</details>

<details>
<summary>31. Can developers use what I build on the canvas?</summary>
<br>

Yes, because everything is real code. When you pick a design, it's built into the app's own files, so developers get normal changes through your usual git flow. If something needs a developer to finish, Claude marks that exact line and gives you a list when you push.
</details>

### Getting help

<details>
<summary>32. Can I use it at work and adapt it to my needs?</summary>
<br>

Yes. It's free under the PolyForm Shield license: you can use it at work, change it and build on it, as long as you don't make a product that competes with it.
</details>

<details>
<summary>33. Who maintains it, and will it keep improving?</summary>
<br>

I often use it in my own work, so whenever I run into a problem, I fix it. Every fix I publish reaches you the next time you update, or by itself if you turned on auto-update.
</details>

<details>
<summary>34. Where do I report a bug or ask a question?</summary>
<br>

Ask anything in [our Telegram community about AI and design](https://t.me/+RzzmoFVG5awzYjIy), bugs included.
</details>

<br>

## What's inside

<details>
<summary>Show the repository's structure</summary>
<br>

This repository is the plugin and the skill at once.

```
.claude-plugin/   the plugin manifest and the marketplace entry
SKILL.md          what Claude follows
core/             the canvas itself
tool/             the canvas's server and prebuilt viewer, the commands Claude runs, and their tests
references/       the detail SKILL.md points to
stubs/            the starters and the pages the installer writes into a project
scripts/          the installer, the install check and their helpers
```

There is no version number on purpose: every commit to this repository is a release, and Claude Code follows the latest one.

</details>

<br>

## Feedback & License

Found a problem or have a question? Ask in [our Telegram community about AI and design](https://t.me/+RzzmoFVG5awzYjIy), or [open an issue](https://github.com/volomydyr/design-canvas/issues).

Free to use, at work too ([PolyForm Shield license](LICENSE)): you can change it and build on it, as long as you don't make a product that competes with it.
