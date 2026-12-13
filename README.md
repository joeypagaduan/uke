# Uke Coach

A personal ukulele practice app: import chord sheets and tabs, then play through them while the app listens.

- **Wait mode**: the song moves forward only when you play the right chord or note.
- **Play-along mode**: metronome, strum-pattern cursor, timing + chord grading, per-pass summary.
- Tuner (GCEA, high G), chord library with diagrams, transpose, speed control, section looping.
- Settings → **Find songs**: search links to Ultimate Guitar, UkuTabs, Ukulele-Tabs.com and more.

Everything runs in the browser. Songs are stored on the device (use Settings → Backup to move them).

## Run it

```bash
npm install
npm run dev        # https://localhost:5173 plus your network addresses
```

The microphone only works over **HTTPS** (or on localhost). The dev server uses a self-signed
certificate, so your phone will warn once: choose "Advanced → Proceed".

### Getting to it from a phone or tablet (WSL2)

WSL2 sits behind its own network, so the `172.x` address Vite prints **is not reachable from your phone**.
Pick one:

1. **Mirrored networking (Windows 11, easiest)**: add this to `%UserProfile%\.wslconfig`, then run `wsl --shutdown`:
   ```ini
   [wsl2]
   networkingMode=mirrored
   ```
   Then open `https://<your Windows LAN IP>:5173` on the phone (find the IP with `ipconfig` in Windows).
   Allow port 5173 through Windows Firewall if it doesn't load.
2. **Port proxy**: in an admin PowerShell:
   `netsh interface portproxy add v4tov4 listenport=5173 connectport=5173 connectaddress=<WSL IP>`
3. **Host it**: `npm run build` and put `dist/` on any static HTTPS host (GitHub Pages, Netlify, Cloudflare Pages).
   It works from anywhere then, and you can "Add to Home Screen".

## Tips

- Run **Settings → Calibrate** once per device/headphone setup, otherwise Play-along timing will be off.
- **Use headphones for Play-along**, or turn off the click: the mic can hear the metronome.
- Watch the dot next to the level meter. It should blink once per strum. Adjust sensitivity if not.

## Song format

Paste chord sheets as-is from tab sites. To add timing, use the extras below (full cheat sheet in Settings → Song format):

```
{tempo: 92}  {time: 3/4}  {capo: 2}  {spotify: https://open.spotify.com/track/…}
{pattern: D-DU-UDU}          D down · U up · X chuck · - rest
[Chorus]
| C | G . Am . | F C | % |     '.' = one beat, % = repeat bar
{note-length: 1/8}           then ASCII tab lines A| E| C| G|
```

## Develop

```bash
npm test           # parser, chord theory, detection on synthesized ukulele audio
npm run build      # typecheck + production build
```

Layout: `src/song` (format parser), `src/music` (chords, voicings), `src/audio` (mic, onset worklet in
`public/`, chord/note matching, synth), `src/practice` (wait + play-along engines), `src/views` (screens).

## Known limits (v1)

- Strum **direction** isn't checked; the app grades timing and chord correctness only.
- Detection is tuned on synthesized audio. Expect to adjust sensitivity and strictness on a real uke.
- Very fast fingerpicking at full tempo is unreliable. Practise it in Wait mode or slowed down.
