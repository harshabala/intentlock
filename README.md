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

I slip into rabbit holes. I sit down to do one particular thing, something catches my eye that is sort of related, then something that isn't, and much later I have read a lot and still haven't finished what I came to do.

I like that curiosity. I don't want to lose it. But when there is something I need to finish, I need to sit and finish it.

And it has never been easier to get lost. TikTok, Instagram, X, the news, YouTube. There is so much there, and the next thing is already loading before you have decided you want it. You can keep as many tabs open as you like. Now there is AI as well, which is wonderful, and which will happily take you from one question into five more. Each of those feels worth your time while you are in it.

A list of banned sites doesn't solve this for me. YouTube can eat an evening, and it can also have the clearest explanation of the exact thing I am stuck on. What decides it is what I sat down to do.

So IntentLock asks you to write that down first, in one sentence. Every page is then held up against it. Part of that is plain logic: the sites you have blocked stay blocked, and built-in rules know the usual detours. If you add your own AI key, the AI also looks at your sentence, the site's address and the page title, and judges whether the page fits. I wanted the best of both, so that the technology that can pull you in ten directions can also help you stay in one.

And when it thinks you have drifted, it asks. Sometimes the rabbit hole is the work, and you can say so.

## What it does for you

- **You begin with a decision.** A new tab asks what you are trying to achieve, before the browser suggests something else.
- **You catch the drift early.** While it is one page, not an hour later.
- **You stay in charge.** Say "yes, this is for my task" and it believes you for the rest of the session.
- **You see where the time went.** Each session ends with an honest picture, and nobody sees it but you.

## A look around

### 1. Say what you are here for

![The new tab page asking what you are trying to achieve, with a time budget](docs/screenshots/declare-light.png)

One sentence and, if you want, a time budget. I kept it to one sentence on purpose. If setting up the work takes longer than starting it, you have found another way to procrastinate.

### 2. Get on with it

| By day | By night |
|---|---|
| ![An active session with 26 minutes remaining](docs/screenshots/session-light.png) | ![The same session in the dark theme](docs/screenshots/session-dark.png) |

The ring is your time. The small blocks below it are your minutes: solid when you were on your task, dotted when IntentLock wasn't sure, red when you drifted. You can read the whole session at a glance and go back to work.

### 3. A question before a lock

The card at the top of this page is the one I care about most. It tells you why it appeared, shows your own sentence back to you, and gives you thirty seconds to answer:

- **Yes, this is for my task.** It won't ask about this site again in this session. On a site like YouTube, that covers the page you are on, not all of YouTube.
- **Just a quick check.** Five minutes, no guilt.
- **I drifted, go back.** That's all it takes.

Leave the page or close the tab and the countdown ends. Reload it and the countdown carries on, because we have all tried that.

### 4. The lock

| You drifted | You blocked this site yourself |
|---|---|
| ![A full-page lock asking why the page is needed](docs/screenshots/lock.png) | ![A full-page lock for a site on your own block list](docs/screenshots/blocked.png) |

To go on, write why you need the page. Writing it down is the point. If you have a reason it takes a few seconds, and if you don't, you find out while typing.

Sites you put on your own block list have no continue button. You made that decision with a clear head, so it stands. And while a lock is in front of you, your time budget waits.

### 5. Look back

| This week | One session |
|---|---|
| ![Four sessions this week, 90 percent on intent](docs/screenshots/week.png) | ![The report of one session](docs/screenshots/report.png) |

How much of the time was on your intent, how often you drifted, and which sites took the minutes. There are no badges and nothing to share.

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

Something that interrupts you has to earn it. Most of the work went into when to stay quiet.

- **Unsure means silent.** If the AI check isn't confident, nothing happens.
- **Reading around a subject counts.** Background, related topics and searches are part of the work.
- **It waits for the page to introduce itself.** Some pages set their title late, so it gives them a moment before judging.
- **A lock belongs to one site.** Go somewhere useful in the same tab and it is gone.
- **Your breaks are yours.** Paused and idle time never counts as drift.
- **It is easy on the eyes.** Light and dark themes, full keyboard control, reduced motion, and a safe mode that turns off flashes and moving patterns.

## With or without AI

It works with no AI at all. Built-in rules on your device compare each page with your task.

Rules only go so far, though. They can't tell a lecture from a prank video. Connect an AI in Settings and it judges the pages instead, while the rules stand by in case it can't answer. Use OpenAI, Google Gemini, xAI Grok or your own endpoint, or keep everything on your machine with Ollama or LM Studio. You pick from the models your key can use.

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
