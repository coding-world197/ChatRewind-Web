# ChatRewind downloader server

The video downloader on the website needs this small server (Vercel only hosts static files and cannot run yt-dlp).

## 1. Test it on your computer (5 minutes)
1. Install Node.js 20+ (nodejs.org) and yt-dlp: `pip install -U "yt-dlp[default]"`. **Install ffmpeg too** (ffmpeg.org, or `winget install ffmpeg` on Windows). Without it, long videos that have separate video and audio are slow or fail.
2. Open a terminal in the project folder, then:
   ```
   cd backend
   npm install
   npm start
   ```
   It prints `yt-dlp <version>` and `Website: http://localhost:5000`. If it prints "yt-dlp was not found", step 1 is not done.
3. Open **http://localhost:5000** in your browser (do not double-click index.html). The whole website opens, and the downloader works there.
4. Paste a public Facebook or TikTok link, tap Fetch video, then Download video.

## 2. Put it online (Render.com, free plan)
1. Push the whole repo to GitHub (it contains `render.yaml` at the top).
2. On render.com: New > Blueprint > choose the repo > Apply. The first build takes 5 to 10 minutes.
3. Open `https://YOUR-SERVICE.onrender.com/health`. It should show `{"ok":true,"ytdlp":"..."}`.
4. In `js/config.js` set `window.CHATREWIND_API = 'https://YOUR-SERVICE.onrender.com';`, push, and Vercel redeploys the site.
5. The free plan sleeps when idle. The first request after a pause can take up to a minute (the page shows a message and wakes the server by itself).

Any other host works too (Railway, Fly.io, a VPS): deploy the `backend` folder with its Dockerfile. Vercel cannot.

## Settings (environment variables, all optional)
- `ALLOWED_ORIGINS` your site addresses, comma separated. Default: chat-rewind-eight.vercel.app and chatrewind.qd.je. Localhost always works.
- `MAX_MB` biggest file (default 500), `MAX_MIN` longest video in minutes (default 90), `RATE_PER_MIN` per IP (default 20), `FALLBACK_MAX` simultaneous heavy downloads (default 3), `FALLBACK_TIMEOUT_MIN` time allowed for the slow route (default 20)
- `INFO_TIMEOUT_SEC` how long to wait for a site (default 45), `YTDLP_IPV4=0` to stop forcing IPv4, `YTDLP_TRACE=1` to print timed yt-dlp steps
- `YTDLP_COOKIES_FILE` cookies.txt for sites that ask for a login (never commit it), `YTDLP_PROXY` a proxy URL, `YTDLP_EXTRA_ARGS` extra yt-dlp options

## If fetching the video details is slow
Fetching should take a few seconds. If it takes much longer, run this once (with a real link) and read the result:
```
cd backend
node speedtest.js "https://www.facebook.com/reel/..."
```
It times the fetch normally and with IPv4 only, and lists the exact step that stalls. The server already forces IPv4 (many networks stall on IPv6), uses short timeouts, looks each link up only once, and remembers it for 10 minutes. To watch every step with timings while using the site, start the server with `YTDLP_TRACE=1` (PowerShell: `$env:YTDLP_TRACE=1; npm start`).

## What to expect
- Accepts Facebook, TikTok, YouTube and Snapchat links. Instagram is refused (it needs a login).
- Three ways, chosen automatically (the page shows which one in its message):
  1. **direct**: the site's own ready file is passed straight to the visitor (fastest).
  2. **stream**: separate video and audio (common for long Facebook and YouTube videos) are joined by ffmpeg while streaming. The download starts at once. Needs ffmpeg.
  3. **file**: yt-dlp downloads and merges the video on the server first, so the visitor waits (minutes for long videos). Only used when the first two cannot work.
- H.264 video is preferred, because HEVC/AV1 files often do not open on a Windows PC.
- Videos over `MAX_MB` or `MAX_MIN` are refused with a clear message (the app has no such limit).
- Sites often block server (datacenter) IPs. YouTube fails most often from a server. A residential proxy (`YTDLP_PROXY`) helps and costs money. When a site blocks the server, the page shows a clear message.
- Keep yt-dlp updated: on Render choose "Clear build cache & deploy" now and then, because sites change.
- Free plans have limited bandwidth. Heavy use needs a paid plan.
- Downloading content you do not have the right to keep can break the sites' rules and the law. Keep the notice on the page.
