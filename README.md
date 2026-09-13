# Treblo Radio

Treblo Radio turns a playlist export or provider playlist URL into a local, semi-infinite radio queue:

1. Parse playlist metadata from JSON, CSV/TSV, M3U, or plain `Artist - Title` lines.
2. Optionally fetch playlist items through official Spotify, Apple Music, or YouTube APIs.
3. Keep only artists whose exact Wikipedia article existed before the configured cutoff.
4. Generate new Treblo songs with exactly one canonical artist tag plus two configured style tags.
5. Poll Treblo until each task completes, retaining the returned audio URL and lyrics metadata in local state.

## Security boundary

The Chrome helper is deliberately user-visible and starts its own Chrome profile. You sign in manually. It checks only whether the visible URL has left the login page; it does not read cookies, local storage, request headers, or tokens, and the worker never replays a browser session.

Treblo calls use the documented API-key authentication flow. Set `TREBLO_API_KEY` in `.env` when you are ready to submit generations. Without it, the worker produces a dry plan so the playlist and Wikipedia logic can still be tested.

## Run it

```sh
cp .env.example .env
npm install
npm start
```

Open <http://127.0.0.1:4173>. Upload a playlist file or paste a supported provider URL. The strict Wikipedia step can take a little time for a large artist list.

The primary workflow is manual: type one artist at a time and press Enter. Treblo Radio checks Wikipedia immediately, canonicalizes capitalization to the exact article title, and adds passing names to the active radio source. You can also import a 1–100 name artist file from the secondary Import section. Manual names are represented by lightweight radio seeds so the same queue worker can be used without inventing playlist tracks.

Run one worker cycle directly:

```sh
npm run radio
```

For a local cron job, edit your user crontab and run the worker from this directory. Treblo generations return two songs, so this tops the queue up every two minutes and keeps the target queue around two playable songs:

```cron
*/2 * * * * cd /Users/eric/treblo-radio && /usr/local/bin/npm run radio >> .data/radio.log 2>&1
```

Use the actual path returned by `which npm` on your machine.

## Credentials

Provider imports are optional and use their official APIs:

- `SPOTIFY_ACCESS_TOKEN` for a playlist URL.
- `APPLE_MUSIC_DEVELOPER_TOKEN` and optionally `APPLE_MUSIC_USER_TOKEN`.
- `YOUTUBE_API_KEY` for a YouTube playlist URL.

The app does not scrape provider pages or copy lyrics. The generated prompt asks Treblo for wholly original lyrics and forbids quoting existing lyrics.

## Visible Treblo UI mode

If you specifically want the worker to operate the Treblo Create page shown in the reference screenshot, set `TREBLO_MODE=ui`. Run `npm run chrome:login` once, sign in manually in the isolated profile, and then run `npm run radio`. The UI worker selects Advanced and Manual styles, enters the exact artist tag followed by two style tags, chooses Lyrics → Auto, and clicks Generate. It waits between controls and enforces a cooldown between submissions. It uses no stealth, bot-evasion, cookie extraction, or private request replay. If Treblo rejects the artist/tag, that artist is recorded as denied and the next artist is tried.

## Chrome helper

Install dependencies, then run:

```sh
npm run chrome:login
```

This opens Chrome with an isolated local profile at `.data/treblo-chrome-profile`. It is only a visible login convenience; Treblo API calls still require `TREBLO_API_KEY`.

## Tests

```sh
npm test
```

## Treblo notes

Treblo’s public API documents `POST /v1/generations/v3`, `GET /v1/generations/status/{task_id}`, and `GET /v1/generations/{task_id}`. Treblo also notes that generated song URLs expire, so this MVP keeps the URL in local state but does not pretend it is permanent. If you want durable playback, add an explicit local download/archive policy after confirming your Treblo account’s terms.
