# ForeGPT

Describe a Roblox game and build it inside Roblox Studio with your own AI. ForeGPT is a native Windows app. It also has studios for coding projects and Instagram Reels.

[**Download for Windows x64**](https://github.com/foreski/ForeGPT/releases/latest/download/Setup.exe) · [Website](https://foregpt.foreskin.dev/) · [Release notes](https://github.com/foreski/ForeGPT/releases) · [Discord](https://discord.gg/DgxDu7EyRE)

This repository holds the downloads and release notes. The source code is not published here.

## What you need

- Windows, 64-bit.
- A Discord account that is in the [ForeGPT server](https://discord.gg/DgxDu7EyRE). You sign in to the app with it.
- Your own AI: a plan or an API key (see [AI accounts](#ai-accounts)).
- Roblox Studio with its MCP server switched on, for building games.

Some features need more, such as Blender for 3D models, or FFmpeg and a voice for Reels. ForeGPT shows what is missing under **Settings > Requirements** and can install it for you.

## Get started

1. Run [Setup.exe](https://github.com/foreski/ForeGPT/releases/latest/download/Setup.exe). It installs for your Windows user only and is unsigned, so Windows may warn you. The SHA-256 checksum is in the [release notes](https://github.com/foreski/ForeGPT/releases/latest).
2. Sign in with Discord.
3. Add your AI under **Settings > AI accounts**.
4. Open a place in Roblox Studio. If ForeGPT does not see it, check that the Studio MCP server is on in Studio's Assistant settings.
5. Pick that Studio window with **Ctrl+Shift+S**, choose a mode and describe what you want.

For example:

> Make a co-op game where four players keep a lighthouse lamp burning while a storm sends monsters up the stairs.

| Mode | Use it to |
| --- | --- |
| Build | Make or change something in your place |
| Plan first | Talk the idea through before anything is built |
| Fix a bug | Find and repair a problem |
| Playtest | Have the AI play the game and check it |
| Record a video | Film 15 to 30 seconds of your game |
| Safety check | Find problems with exploits, data loss, purchases and performance, and fix the clear ones |

## The three studios

Switch between them at the top left. Each has its own chats, notes, Brain and trainers.

- **Roblox Studio** builds in the place you have open. It comes with more than 1,300 Roblox notes that the AI can look things up in.
- **Coding Studio** works in a project folder, and copies files before it changes them.
- **Instagram Studio** (early) makes Reels with a script, voice, scenes, cover and caption, and shows the numbers of your accounts under Analytics.

In every studio, **Swarm** lets a team of agents share one job. Not every AI can work as a team.

## Auto creator

Auto creator makes a whole Roblox game by itself: idea, prototype, build, art, review, cover and video. You pick the quality, from Straight Slop to Max Effort. With **Skills to use**, it makes only one part, such as a map or combat animations, and saves it as a place file.

Publishing, game passes and ads are off until you allow them under **Settings > Auto creator**. They need your own Roblox Open Cloud key.

## Brain

The Brain keeps what ForeGPT learns from your feedback, your script edits and the references you give it. The Research Team adds notes from the web. Under **Brain > Community** you can look inside Brains that others shared, add them, or publish your own.

## AI accounts

| Type | Options |
| --- | --- |
| Plans you sign in to | Claude, ChatGPT (through the Codex command line app), Perplexity Pro |
| API keys | Anthropic, OpenAI, Gemini, OpenRouter, Perplexity, DeepSeek and others |
| Your own | Any service that works like OpenAI, including an AI on your computer |

**Perplexity Pro** goes through Perplexity's Computer. Perplexity includes weekly Computer usage only in Pro plans that are paid for, not in ones from an offer.

## Usage and limits

ForeGPT does not include AI usage. Everything runs on your own plan or key, and API keys are billed by their provider. The app shows how much of a plan is used, or what a key has spent, where the provider makes that available.

- **These use more:** higher effort, Swarm, Research Team, Auto creator and making several Reels at once.
- **These use less:** a lower effort, a single agent, and the token saver, which shortens logs and long results but keeps scripts word for word.
- **Auto Switch** moves to a backup account you chose when the selected one runs out.

## Permissions

You decide how much the AI may do without asking:

| Setting | In Roblox Studio |
| --- | --- |
| Ask every change | Asks before every change to your place |
| Ask when risky | Asks before things like uploads, purchases, saved player data and big deletes |
| Auto Mode | A second AI checks risky steps and asks you when it is not sure |
| Full Access | Does not ask before steps in Studio. Some of them cannot be undone |

## Good to know about Instagram

ForeGPT can upload Reels by itself, but this is off until you switch it on. **Instagram's rules do not allow automatic posting on a regular login, so it can limit or block the account.** Use an account you can afford to lose, start with a few Reels a day, and watch the first upload. Instagram has to be in English, ForeGPT open and the computer awake.

## Privacy

Your games and chats stay on your computer, apart from what is sent to the AI you picked and the services you connect. Keys are kept encrypted on your computer. App data is in `%APPDATA%\ForeGPT Native`.

## Updates

ForeGPT looks for a new version when it starts and every four hours. It checks the download against GitHub's checksum and installs it when you close or restart the app. You can switch automatic updates off.

Coming from 0.8.0 or older? Run Setup.exe once. Your old installation and its data are left in place.

## Help

Ask in the [Discord server](https://discord.gg/DgxDu7EyRE) or [open an issue](https://github.com/foreski/ForeGPT/issues). Include your ForeGPT version and what you were doing.

ForeGPT is not made or endorsed by Roblox, Instagram or the AI providers named here.
