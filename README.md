# Treblo Radio

A radio that never repeats. Pick styles, press play, and [Treblo](https://treblo.com) writes the next song while the current one plays.

[Download](https://github.com/EricSpencer00/treblo-radio/releases/latest) for macOS, Windows or Linux. You need a [Treblo API key](https://treblo.com/developers).

- Choose how many songs, 1 to 10, are made ahead of the one playing. Pausing, or the sleep timer, stops new songs.
- A song costs 100 Treblo credits. Replaying a played song is free. Songs left over when you quit play first next time.
- Songs stream from Treblo and are downloaded only when you save one. Treblo deletes them after 7 days.

## Your key

It is stored on your device and sent only to `api.treblo.com`. There is no server and no analytics.

## Web

<https://ericspencer.us/treblo-radio> is the same app. Treblo's API rejects browser requests (no CORS on `api.treblo.com`), so the web version starts working when Treblo allows them.

## Develop

`web/` is the whole app, with no build step. `src-tauri/` is the desktop window.

```sh
npm install
npm run app
npm test
```
