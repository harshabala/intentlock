<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/intentlock-icon-dark.svg">
    <img src="images/intentlock-icon-light.svg" alt="IntentLock icon" width="112" height="112">
  </picture>
</p>

<h1 align="center">IntentLock</h1>

<p align="center"><strong>Say what you came here to do. IntentLock notices when you stop doing it.</strong></p>

<p align="center">
  <a href="#install">Install</a> · Chrome 127 or later · Free and open source · No account
</p>

![A page that has nothing to do with the task, with a small card asking "Still on task?" and a 30 second countdown](docs/screenshots/warning.png)

## Why I made it

I slip into rabbit holes. I sit down to do one thing, something on the page points to something else, and I'm gone. An hour later I know a lot about a subject I had no plans to learn that day, and the thing I actually sat down to finish is still waiting for me.

I don't want to lose that curiosity. A lot of what I know came from it, and ideas from one field keep helping me in another. But it costs me too, right? I start more than I finish, and that part I wanted to fix.

And it has never been easier to slip. You can keep opening tabs forever. TikTok, Instagram, X, YouTube and the news all have one more thing for you, and then one more after that. Now there is AI as well. You ask it one question, it answers, and then it offers you three more places to go. I use these AI tools and I love them, but any of them can take me five subjects away from my work, and it still feels like work while it's happening.

So I made IntentLock for myself first. You write down what you are here to do, and it holds on to that sentence for you while you browse. When the page in front of you has nothing to do with it, it asks. If you carry on anyway, it locks the page, unless you've set it to only ask.

Most of the intelligence we use on the web is busy working out what we might click next. I think if we can put intelligence into our tools, the best thing it can do is help us reach the goals we set for ourselves. So that is the only job it has here. If you connect an AI, it looks at the title of a page and works out whether it fits what you said you wanted to do. The rest is plain logic you can see and change: your time budget, the sites you block, when to warn you and when to lock. And if you never connect an AI, IntentLock has its own rules and still works.

I also didn't want to just block YouTube. Some of the best lectures I could ask for are on there, and so is everything else. Which one it is depends on what you sat down to do, so that is the first thing it asks you.

And sometimes the rabbit hole is the work. Then you say so, and it lets you go on. The other ones can wait until tonight.

## What it does for you

Every new tab asks what you are trying to get done, before the browser suggests something else. If you drift, you hear about it on the first page and not an hour later. If it gets one wrong, tell it the page is for your task and it believes you for the rest of the session.

When you finish, you can see where the time went. Nobody else can.

## A look around

### 1. Say what you are here for

![The new tab page asking what you are trying to achieve, with a time budget](docs/screenshots/declare-light.png)

One sentence and, if you want, a time budget. I kept it that short because planning the work can turn into one more way of not starting it.

### 2. Get on with it

| By day | By night |
|---|---|
| ![An active session with 26 minutes remaining](docs/screenshots/session-light.png) | ![The same session in the dark theme](docs/screenshots/session-dark.png) |

The ring is your time. The small blocks below it are your minutes: solid when you were on your task, dotted when IntentLock wasn't sure, red when you drifted. You can read the whole session at a glance and go back to work.

### 3. A question before a lock

The card at the top of this page is the part I care about most. IntentLock talks to you there, the way a friend sitting next to you would: "This feels like a drift from your goal." It shows your own sentence back to you and gives you thirty seconds to answer:

- **Yes, this is for my task.** It won't ask about this site again in this session. On a site like YouTube, that covers the page you are on, not all of YouTube.
- **Just a quick check.** Five minutes, no guilt.
- **I drifted, go back.** And you're back.

Leave the page or close the tab and the countdown ends. Reload it and the countdown carries on, because we have all tried that.

### 4. The lock

| You drifted | You blocked this site yourself |
|---|---|
| ![A full-page lock asking why the page is needed](docs/screenshots/lock.png) | ![A full-page lock for a site on your own block list](docs/screenshots/blocked.png) |

To go on, you have to write why you need the page. If you have a reason, it takes a few seconds. If you don't, you usually find out while you are typing it.

Sites you put on your own block list have no continue button. You blocked them when you were thinking clearly, so it holds you to that. While a lock is in front of you, your time budget waits.

### 5. Look back

| This week | One session |
|---|---|
| ![Four sessions this week, 90 percent on intent](docs/screenshots/week.png) | ![The report of one session](docs/screenshots/report.png) |

How much of the time was on your intent, how often you drifted, and which sites took the minutes. I left out streaks and badges, because then you start working for the badge.

### 6. Ask it why

![The Agent Console with the session timer, the sites visited and the log of decisions](docs/screenshots/console.png)

If something is going to judge what I read, I want to see its reasoning. The Agent Console shows each decision as it happens: the site, the score and how long the check took. The [log behind it](docs/screenshots/diagnostics.png) stays on your device.

### 7. Make it yours

| Settings | Your rules for sites |
|---|---|
| ![Work mode and lock strength](docs/screenshots/settings-light.png) | ![Twenty-one kinds of site, each set to block, warn or allow](docs/screenshots/sites.png) |

Choose how firm it should be. **Gentle** asks, and locks only the sites you block. **Balanced** warns, then locks after 30 seconds. **Strict** locks at once. There are 12 work modes and 21 kinds of site to tune, and the defaults are fine if you would rather not.

The [toolbar popup](docs/screenshots/popup.png) has the timer, pause and end, for when you don't want to leave the page.

## The small things

If something is going to interrupt me while I work, it had better be right. So a lot of the time on this went into when it should say nothing.

If the AI isn't sure about a page, it stays quiet. Reading around a subject counts as working on it, so background, related topics and searches are fine. Some pages set their title late, and it gives them a few seconds before it judges them.

A lock stays with the site it was for. Go somewhere useful in the same tab and it's gone. Time when you are paused or away never counts as drift.

There are light and dark themes, and you can do everything from the keyboard. If motion bothers you, it respects your reduced motion setting, and there is a safe mode that turns off flashes and moving patterns.

## With or without AI

It works with no AI at all. Built-in rules on your device compare each page with your task. They look for the words that make your task yours, and they skip words like "review" or "plan" that turn up on every page. They know a few hundred common sites, and they ask before they assume.

The rules can only do so much, though. They see YouTube, and they can't tell a lecture from a prank video. Connect an AI in Settings and it judges the pages instead, and the rules take over whenever it can't answer. Use OpenAI, Google Gemini, xAI Grok or your own endpoint, or keep everything on your machine with Ollama or LM Studio. You pick from the models your key can use.

A cloud AI receives three things for each page it judges: **your intent, the site's address (like `https://example.com`) and the page's title.** A title can be private, such as an email subject, so choose with that in mind. It never receives the full address, what is on the page, or your other tabs. Nothing is sent for sites on your own allow and block lists.

Your key is kept in memory and cleared when Chrome closes, so you will paste it again next time. I chose that over leaving it on your disk.

## Your data

Sessions and settings stay in your browser. No account, no sync, no analytics. History is deleted after 30 days, and you can export or delete all of it whenever you like. The [privacy policy](docs/privacy-policy.md) has the details.

<details>
<summary>Why it asks for each permission</summary>

| Permission | Why |
|---|---|
| All sites | To show the card and the lock on the page you are on, and measure time there. Any site can be a distraction, so there is no shorter list |
| `tabs` | To compare the tab in front with your intent |
| `tabGroups` | To keep a session's tabs together |
| `storage` | To keep sessions and settings on this device |
| `idle` | To leave out the time you are away |
| `alarms` | To end a time budget and a warning on time, and delete old records |

</details>

## Install

IntentLock isn't on the Chrome Web Store yet, so you load it yourself. It takes about two minutes.

1. Get the files. **This page shows version 2.0, which isn't packaged yet:** choose **Code → Download ZIP** above. The older 1.5.0 is under [Releases](https://github.com/harshabala/IntentLock/releases/latest).
2. Unzip it.
3. Open `chrome://extensions` and turn on **Developer mode**.
4. Click **Load unpacked** and choose the unzipped folder.

Open a new tab. A short setup shows you around and lets you rehearse the lock. After that, it's the same each time:

1. Declare your intent.
2. Pick a time budget, or none.
3. Click **Lock in**.

IntentLock replaces your new tab page. `Alt+Shift+L` opens the popup, and `Ctrl+Shift+L` (`⌘⇧L` on a Mac) starts or ends a session.

## Build on it

Plain JavaScript, and nothing to compile before you load it. To run the checks:

```bash
npm ci
npm run check
```

`npm run test:browser` runs the real extension in Chromium, and `node scripts/screenshots/readme.mjs` retakes the screenshots here. They use sample sessions and sample pages.

How it is put together: [architecture](docs/architecture.md), [the built-in rules](docs/heuristic-policy.md), [what is stored](docs/storage-schema.md), [development](docs/development.md). See also [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and the [changelog](CHANGELOG.md).

## License

[MIT](LICENSE). Made by [Harsha Balakrishnan](https://harshabala.github.io).
