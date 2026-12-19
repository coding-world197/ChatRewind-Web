// ChatRewind downloader API: turns a public video link into a preview and a file, using yt-dlp (and ffmpeg).
// Needs yt-dlp installed on the machine. ffmpeg is strongly recommended (the Dockerfile installs both).
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const { execFile, spawn } = require('child_process');
const { Readable } = require('stream');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = process.env.PORT || 5000;
const YTDLP = process.env.YTDLP_BIN || 'yt-dlp';
const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';
const MAX_MB = Number(process.env.MAX_MB || 500);                 // refuse files bigger than this
const MAX_MIN = Number(process.env.MAX_MIN || 90);                // refuse videos longer than this (minutes)
const FALLBACK_TIMEOUT_MS = Number(process.env.FALLBACK_TIMEOUT_MIN || 20) * 60 * 1000;
const COOKIES = process.env.YTDLP_COOKIES_FILE || path.join(__dirname, 'cookies.txt'); // optional, never commit it
const PROXY = process.env.YTDLP_PROXY || '';                       // optional proxy for blocked server IPs
const EXTRA_ARGS = (process.env.YTDLP_EXTRA_ARGS || '').split(/\s+/).filter(Boolean);       // optional extra yt-dlp options
const INFO_TIMEOUT_MS = Number(process.env.INFO_TIMEOUT_SEC || 45) * 1000;  // how long to wait for the site to answer
const TRACE = process.env.YTDLP_TRACE === '1';                    // print yt-dlp's steps with timings, to find what is slow
const IPV4 = process.env.YTDLP_IPV4 !== '0';                      // many networks stall on IPv6; forcing IPv4 is usually much faster
const ALLOW_PRIVATE_UPSTREAM = process.env.ALLOW_PRIVATE_UPSTREAM === '1'; // only for tests
const ORIGINS = (process.env.ALLOWED_ORIGINS ||
  'https://chat-rewind-eight.vercel.app,https://chatrewind.qd.je,http://localhost:3000,http://127.0.0.1:5500')
  .split(',').map(function (s) { return s.trim(); }).filter(Boolean);

// Sites this server will accept. Instagram is left out on purpose (it needs a login).
const HOSTS = ['facebook.com', 'fb.watch', 'fb.com', 'tiktok.com', 'youtube.com', 'youtu.be', 'snapchat.com']
  .concat((process.env.EXTRA_HOSTS || '').split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean));
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;   // your own computer, any port
let ytdlpVersion = '';
let ffmpegOk = false;

// H.264 video + AAC audio play everywhere (Windows, phones, browsers). HEVC/AV1/VP9 often do not open on a Windows PC.
const FORMAT = 'b[ext=mp4][vcodec^=avc1][height>=720]/bv*[vcodec^=avc1][height<=1080]+ba[ext=m4a]/b[ext=mp4][vcodec^=avc1]/bv*[height<=1080]+ba/b[ext=mp4]/b';
const FORMAT_SIMPLE = 'b[ext=mp4]/b';
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map(); // link -> { at, info, direct, merge, mode, sizeMB }
let heavyRunning = 0;
const HEAVY_MAX = Number(process.env.FALLBACK_MAX || 3);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10kb' }));

function isLoopback(addr) { return addr === '::1' || addr === '127.0.0.1' || addr === '::ffff:127.0.0.1'; }
app.use(cors(function (req, cb) {
  const origin = req.headers.origin;
  // "null" is what a page opened straight from a file (index.html double-clicked) sends. Only trusted from your own computer.
  const allowed = !origin || ORIGINS.indexOf(origin) !== -1 || LOCAL_ORIGIN.test(origin) || (origin === 'null' && isLoopback(req.socket.remoteAddress));
  cb(null, { origin: allowed, methods: ['GET', 'POST'] });
}));
app.use('/api', rateLimit({ windowMs: 60 * 1000, max: Number(process.env.RATE_PER_MIN || 20), standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many requests. Wait a minute and try again.' } }));

app.get('/health', function (req, res) { res.json({ ok: true, ytdlp: ytdlpVersion || null, ffmpeg: ffmpegOk }); });

function allowedLink(text) {
  try {
    const u = new URL(text);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const h = u.hostname.toLowerCase();
    return HOSTS.some(function (d) { return h === d || h.endsWith('.' + d); });
  } catch (e) { return false; }
}

function baseArgs() {
  const a = ['--no-playlist', '--no-warnings', '--socket-timeout', '10', '--extractor-retries', '1', '--compat-options', 'allow-unsafe-ext'];
  if (IPV4) a.push('--force-ipv4');
  if (fs.existsSync(COOKIES)) a.push('--cookies', COOKIES);
  if (PROXY) a.push('--proxy', PROXY);
  EXTRA_ARGS.forEach(function (x) { a.push(x); });
  return a;
}

function friendly(stderr) {
  const s = String(stderr || '').toLowerCase();
  if (s.includes('yt-dlp is not installed')) return 'The downloader engine (yt-dlp) is not installed on the server.';
  if (s.includes('larger than max-filesize')) return 'This video is bigger than the ' + MAX_MB + ' MB limit of the online downloader. Use the ChatRewind app for large videos.';
  if (s.includes('private')) return 'This video is private.';
  if (s.includes('login') || s.includes('sign in') || s.includes('cookies') || s.includes('bot')) return 'This site asked for a login, so the video could not be fetched.';
  if (s.includes('unsupported url')) return 'This link is not supported.';
  if (s.includes('unable to resolve') || s.includes('timed out')) return 'The site did not answer. Try again in a moment.';
  return 'Could not get this video. Make sure the link is public.';
}

function str(v) { return v === null || v === undefined || v === 'null' ? '' : String(v); }
const BAD_VIDEO = /^(hev1|hvc1|hevc|bytevc1|av01|vp9|vp09)/i;   // often cannot be opened on a Windows PC

function formatHeaders(f, info) {
  const headers = {};
  const src = f.http_headers || info.http_headers || {};
  Object.keys(src).forEach(function (k) {
    const lk = k.toLowerCase();
    if (lk !== 'accept-encoding' && lk !== 'range' && lk !== 'host') headers[k] = String(src[k]);
  });
  if (str(f.cookies)) headers.Cookie = str(f.cookies);
  return headers;
}

function sizeMB(f, info) {
  const bytes = Number(f.filesize || f.filesize_approx) || (Number(f.tbr) && Number(info.duration) ? Number(f.tbr) * 1000 / 8 * Number(info.duration) : 0);
  return bytes / 1048576;
}

// A ready single file (video and audio together) can be passed straight to the visitor: fastest.
function pickDirect(info) {
  // Some sites give one plain file as the top-level url instead of a formats list
  const formats = Array.isArray(info.formats) && info.formats.length ? info.formats : (str(info.url) ? [info] : []);
  let splitH = 0;
  const list = [];
  formats.forEach(function (f) {
    if (!f || !str(f.url)) return;
    const v = str(f.vcodec), a = str(f.acodec), h = Number(f.height) || 0;
    if (v === 'none') return;
    if (a === 'none' && v) { splitH = Math.max(splitH, h); return; }
    if (f.protocol !== 'https' && f.protocol !== 'http') return;
    if (['mkv', 'flv', 'avi'].indexOf(str(f.ext).toLowerCase()) !== -1) return;
    if (h > 1080) return;
    list.push({ f: f, h: h, bad: BAD_VIDEO.test(v) });
  });
  if (!list.length) return null;
  const good = list.filter(function (x) { return !x.bad; });
  if (!good.length) return null;                        // only HEVC/AV1 files: let the merge route pick an H.264 stream
  good.sort(function (x, y) { return y.h - x.h; });
  const best = good[0];
  if (splitH > Math.max(best.h, 0) + 100) return null;  // a clearly better split stream exists: merge it instead
  const ext = ['mp4', 'm4v', 'mov', 'webm'].indexOf(str(best.f.ext).toLowerCase()) !== -1 ? str(best.f.ext).toLowerCase() : 'mp4';
  return { url: best.f.url, headers: formatHeaders(best.f, info), ext: ext, label: str(best.f.vcodec) + ' ' + best.h + 'p', mb: sizeMB(best.f, info) };
}

// Separate H.264 video + AAC audio files: ffmpeg joins them while streaming (starts at once, no waiting, no temp file).
function pickMerge(info) {
  const formats = Array.isArray(info.formats) ? info.formats : [];
  let video = null, audio = null;
  formats.forEach(function (f) {
    if (!f || !str(f.url) || (f.protocol !== 'https' && f.protocol !== 'http')) return;
    const v = str(f.vcodec), a = str(f.acodec), h = Number(f.height) || 0;
    if (v && v !== 'none' && a === 'none' && /^(avc1|h264)/i.test(v) && h <= 1080) {
      if (!video || h > (Number(video.height) || 0)) video = f;
    } else if (a && a !== 'none' && (!v || v === 'none') && /^mp4a|aac/i.test(a)) {
      if (!audio || (Number(f.abr) || 0) > (Number(audio.abr) || 0)) audio = f;
    }
  });
  if (!video || !audio) return null;
  return {
    video: { url: video.url, headers: formatHeaders(video, info) },
    audio: { url: audio.url, headers: formatHeaders(audio, info) },
    label: str(video.vcodec) + ' ' + (Number(video.height) || 0) + 'p',
    mb: sizeMB(video, info) + sizeMB(audio, info)
  };
}

function publicUpstream(u) {
  if (ALLOW_PRIVATE_UPSTREAM) return true;
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:' && x.protocol !== 'http:') return false;
    const h = x.hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return false;
    if (h === '::1' || h.startsWith('[')) return false;
    return true;
  } catch (e) { return false; }
}

function runYtdlp(args, opts) {
  const timeout = (opts && opts.timeout) || INFO_TIMEOUT_MS;
  return new Promise(function (resolve, reject) {
    const t0 = Date.now();
    const p = spawn(YTDLP, TRACE ? args.concat(['-v']) : args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', timedOut = false;
    const timer = setTimeout(function () { timedOut = true; p.kill('SIGKILL'); }, timeout);
    p.stdout.on('data', function (d) { out += d; });
    p.stderr.on('data', function (d) {
      if (err.length < 20000) err += d;
      if (TRACE) String(d).split(/\r?\n/).filter(Boolean).forEach(function (l) { console.log('[' + ((Date.now() - t0) / 1000).toFixed(1) + 's] ' + l.slice(0, 170)); });
    });
    p.on('error', function (e) { clearTimeout(timer); e.stderrText = e.code === 'ENOENT' ? 'yt-dlp is not installed' : String(e.message); reject(e); });
    p.on('close', function (code) {
      clearTimeout(timer);
      if (code === 0 && !timedOut) return resolve(out);
      const e = new Error('yt-dlp exited with ' + code);
      e.stderrText = timedOut ? 'timed out' : err;
      reject(e);
    });
  });
}

function remember(link, info) {
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  const direct = pickDirect(info);
  const merge = !direct && ffmpegOk ? pickMerge(info) : null;
  const entry = {
    at: Date.now(),
    info: { title: info.title, id: info.id, duration: Number(info.duration) || 0, thumbnail: str(info.thumbnail), uploader: str(info.uploader) },
    direct: direct,
    merge: merge,
    mode: direct ? 'direct' : merge ? 'stream' : 'file',
    sizeMB: direct ? direct.mb : merge ? merge.mb : 0
  };
  cache.set(link, entry);
  return entry;
}

const inflight = new Map();   // the same link asked twice at once is looked up only once
function lookup(link) {
  const hit = cache.get(link);
  if (hit && Date.now() - hit.at <= CACHE_MS) return Promise.resolve(hit);
  if (inflight.has(link)) return inflight.get(link);
  const t0 = Date.now();
  const p = runYtdlp(baseArgs().concat(['-J', link]), { timeout: INFO_TIMEOUT_MS }).then(function (out) {
    const start = out.indexOf('{'), end = out.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('empty');
    const entry = remember(link, JSON.parse(out.slice(start, end + 1)));
    console.log('looked up in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
    return entry;
  }).then(function (v) { inflight.delete(link); return v; }, function (e) { inflight.delete(link); throw e; });
  inflight.set(link, p);
  return p;
}

function cleanName(title, ext) {
  const base = String(title || 'video').replace(/[^\w\- ]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'video';
  return base + '.' + ext;
}

function disposition(name) {
  return 'attachment; filename="' + name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '') + '"; filename*=UTF-8\'\'' + encodeURIComponent(name);
}

function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

// The download opens as a normal page load, so a failure must be a readable page, not raw text.
function failPage(res, status, message) {
  if (res.headersSent) return res.destroy();
  res.status(status).type('html').send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Download failed</title>' +
    '<body style="font:16px/1.6 system-ui,sans-serif;max-width:560px;margin:14vh auto;padding:0 20px"><h1 style="font-size:1.4rem">This video could not be downloaded</h1><p>' +
    esc(message) + '</p><p><a href="javascript:history.back()">Go back</a></p></body>');
}

// 1) Preview: title, thumbnail, uploader, duration
app.post('/api/info', async function (req, res) {
  const link = req.body && typeof req.body.url === 'string' ? req.body.url.trim() : '';
  if (!allowedLink(link)) {
    let host = '';
    try { host = new URL(link).hostname; } catch (e) { /* not a link */ }
    if (/(^|\.)instagram\.com$/i.test(host)) return res.status(400).json({ error: 'Instagram links are not supported yet.' });
    return res.status(400).json({ error: 'Paste a public video link from a supported site such as Facebook or TikTok.' });
  }
  try {
    const entry = await lookup(link);
    console.log('info:', entry.mode, entry.direct ? entry.direct.label : entry.merge ? entry.merge.label : '-', Math.round(entry.sizeMB) + ' MB', Math.round(entry.info.duration) + ' s');
    if (entry.info.duration > MAX_MIN * 60) {
      return res.status(413).json({ error: 'This video is ' + Math.round(entry.info.duration / 60) + ' minutes long. The online downloader accepts up to ' + MAX_MIN + ' minutes. Use the ChatRewind app for long videos.' });
    }
    if (entry.sizeMB > MAX_MB) {
      return res.status(413).json({ error: 'This video is about ' + Math.round(entry.sizeMB) + ' MB. The online downloader accepts up to ' + MAX_MB + ' MB. Use the ChatRewind app for large videos.' });
    }
    res.json({
      title: str(entry.info.title) || 'Video',
      thumbnail: entry.info.thumbnail || null,
      uploader: entry.info.uploader || null,
      duration: entry.info.duration > 0 ? entry.info.duration : null,
      mode: entry.mode
    });
  } catch (e) {
    console.error('INFO ERROR:', e.stderrText || e.message);
    res.status(422).json({ error: friendly(e.stderrText) });
  }
});

function headerArg(h) { return Object.keys(h).map(function (k) { return k + ': ' + h[k] + '\r\n'; }).join(''); }

// ffmpeg joins the video and audio streams and sends the result while it works. Resolves true if it handled the response.
function streamMerge(entry, req, res) {
  return new Promise(function (resolve) {
    const m = entry.merge;
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5', '-rw_timeout', '20000000'];
    [m.video, m.audio].forEach(function (x) {
      if (Object.keys(x.headers).length) args.push('-headers', headerArg(x.headers));
      args.push('-i', x.url);
    });
    args.push('-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
    const p = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let started = false, sent = 0, errText = '', done = false;
    const finish = function (v) { if (!done) { done = true; clearTimeout(firstByte); resolve(v); } };
    const firstByte = setTimeout(function () { if (!started) p.kill('SIGKILL'); }, 40000);
    p.stderr.on('data', function (d) { if (errText.length < 2000) errText += d; });
    p.stdout.on('data', function (chunk) {
      if (!started) {
        started = true; clearTimeout(firstByte);
        res.status(200);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Disposition', disposition(cleanName(entry.info.title, 'mp4')));
        res.setHeader('Cache-Control', 'no-store');
      }
      sent += chunk.length;
      if (sent > MAX_MB * 1048576) { p.kill('SIGKILL'); return res.destroy(); }
      if (!res.write(chunk)) { p.stdout.pause(); res.once('drain', function () { p.stdout.resume(); }); }
    });
    p.on('error', function (e) { console.error('ffmpeg could not start:', e.message); finish(false); });
    p.on('close', function (code) {
      if (started) { if (code === 0) res.end(); else { console.error('ffmpeg stopped early:', errText.slice(0, 300)); res.destroy(); } return finish(true); }
      console.error('ffmpeg produced nothing:', errText.slice(0, 300));
      finish(false);
    });
    res.on('close', function () { if (p.exitCode === null) p.kill('SIGKILL'); });
  });
}

// 2) File: (a) pass the site's own file straight through, (b) merge video+audio while streaming, (c) yt-dlp downloads it first.
app.get('/api/download', async function (req, res) {
  const link = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!allowedLink(link)) return failPage(res, 400, 'This link is not a supported video link.');

  let entry;
  try {
    entry = await lookup(link);
  } catch (e) {
    console.error('DOWNLOAD INFO ERROR:', e.stderrText || e.message);
    return failPage(res, 422, friendly(e.stderrText));
  }
  if (entry.info.duration > MAX_MIN * 60) return failPage(res, 413, 'This video is longer than ' + MAX_MIN + ' minutes. Use the ChatRewind app for long videos.');

  // (a) direct
  if (entry.direct && !process.env.DISABLE_DIRECT && publicUpstream(entry.direct.url)) {
    const ctrl = new AbortController();
    const connectTimer = setTimeout(function () { ctrl.abort(); }, 20000);
    res.on('close', function () { ctrl.abort(); });
    try {
      const headers = Object.assign({}, entry.direct.headers, { 'Accept-Encoding': 'identity' });
      const upstream = await fetch(entry.direct.url, { headers: headers, signal: ctrl.signal, redirect: 'follow' });
      clearTimeout(connectTimer);
      const len = Number(upstream.headers.get('content-length')) || 0;
      if (upstream.ok && upstream.body && (!len || len <= MAX_MB * 1024 * 1024)) {
        const ext = entry.direct.ext;
        console.log('download: direct', entry.direct.label);
        res.status(200);
        res.setHeader('Content-Type', ext === 'webm' ? 'video/webm' : 'video/mp4');
        res.setHeader('Content-Disposition', disposition(cleanName(entry.info.title, ext)));
        res.setHeader('Cache-Control', 'no-store');
        if (len) res.setHeader('Content-Length', String(len));
        const body = Readable.fromWeb(upstream.body);
        body.on('error', function () { res.destroy(); });
        return body.pipe(res);
      }
      console.error('Direct download refused: status', upstream.status, 'length', len);
    } catch (e) {
      clearTimeout(connectTimer);
      if (res.headersSent) return res.destroy();
      console.error('Direct download failed:', e.message);
    }
  }

  // (b) stream-merge
  if (!process.env.DISABLE_MERGE && ffmpegOk && entry.merge && publicUpstream(entry.merge.video.url) && publicUpstream(entry.merge.audio.url) && heavyRunning < HEAVY_MAX) {
    heavyRunning++;
    console.log('download: stream-merge', entry.merge.label);
    const handled = await streamMerge(entry, req, res);
    heavyRunning = Math.max(0, heavyRunning - 1);
    if (handled || res.destroyed || res.writableEnded) return;
  }

  // (c) yt-dlp downloads and merges first (slow: the visitor waits until it is ready)
  if (heavyRunning >= HEAVY_MAX) return failPage(res, 503, 'The server is busy. Try again in a minute.');
  heavyRunning++;
  res.setTimeout(0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'));
  let finished = false;
  const done = function () { if (!finished) { finished = true; heavyRunning = Math.max(0, heavyRunning - 1); fs.rm(dir, { recursive: true, force: true }, function () {}); } };
  try {
    let file = '', lastErr = '';
    for (const f of [FORMAT, FORMAT_SIMPLE]) {
      try {
        const out = await runYtdlp(baseArgs().concat(['-f', f, '--merge-output-format', 'mp4', '-N', '4', '--no-simulate',
          '--max-filesize', MAX_MB + 'M', '--print', 'after_move:filepath', '-o', path.join(dir, '%(id)s.mp4'), link]), { timeout: FALLBACK_TIMEOUT_MS });
        file = out.trim().split('\n').pop();
        if (file && fs.existsSync(file) && fs.statSync(file).size > 0) break;
        file = '';
      } catch (e) { lastErr = e.stderrText || e.message; console.error('DOWNLOAD ERROR:', lastErr); if (/larger than max-filesize/i.test(lastErr)) break; }
    }
    if (!file) { done(); return failPage(res, 422, lastErr ? friendly(lastErr) : 'Could not download this video.'); }
    console.log('download: yt-dlp file', Math.round(fs.statSync(file).size / 1048576) + ' MB');
    res.on('close', done);
    res.download(file, cleanName(entry.info.title, 'mp4'), function () { done(); });
  } catch (e) {
    done();
    failPage(res, 500, 'Download failed.');
  }
});

// When the website files sit next to this folder (your own computer), serve them too.
// Then http://localhost:PORT shows the whole site and the downloader works without any extra setup.
const SITE_DIR = path.join(__dirname, '..');
if (fs.existsSync(path.join(SITE_DIR, 'index.html'))) {
  app.use('/backend', function (req, res) { res.status(404).end(); });
  app.use(express.static(SITE_DIR, { dotfiles: 'deny', index: 'index.html' }));
}

app.listen(PORT, function () {
  console.log('ChatRewind downloader API on port ' + PORT);
  if (fs.existsSync(path.join(SITE_DIR, 'index.html'))) console.log('Website: http://localhost:' + PORT);
  execFile(YTDLP, ['--version'], function (err, stdout) {
    if (err) console.error('WARNING: yt-dlp was not found (' + YTDLP + '). Install it with: pip install -U "yt-dlp[default]"');
    else { ytdlpVersion = String(stdout).trim(); console.log('yt-dlp ' + ytdlpVersion); }
  });
  execFile(FFMPEG, ['-version'], function (err) {
    if (err) console.error('NOTE: ffmpeg was not found. Long videos with separate video and audio will be slower. Install ffmpeg (ffmpeg.org).');
    else { ffmpegOk = true; console.log('ffmpeg found'); }
  });
});
