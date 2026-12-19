// Online video downloader. Talks to the downloader server (see /backend and js/config.js).
(function () {
  'use strict';
  var form = document.getElementById('dlForm');
  if (!form) return;

  var input = document.getElementById('dlUrl');
  var go = document.getElementById('dlGo');
  var bar = document.getElementById('dlBar');
  var statusEl = document.getElementById('dlStatus');
  var result = document.getElementById('dlResult');
  var thumb = document.getElementById('dlThumb');
  var title = document.getElementById('dlTitle');
  var meta = document.getElementById('dlMeta');
  var save = document.getElementById('dlSave');

  var CONFIGURED = String(window.CHATREWIND_API || '').replace(/\/+$/, '');
  var onFile = location.protocol === 'file:';
  var onLocal = onFile || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  // Addresses to try, in order. Empty = the same site as this page.
  // Opening index.html straight from a folder, or through another local tool, falls back to the local server on port 5000.
  var bases = CONFIGURED ? [CONFIGURED]
    : onFile ? ['http://localhost:5000']
    : (onLocal && location.port !== '5000') ? ['', 'http://localhost:5000']
    : [''];
  var API = bases[0];
  var NOT_CONNECTED = 'The online downloader is not connected yet. Please try again later, or use the ChatRewind app.';
  var LOCAL_HELP = 'The downloader server is not running. Open a terminal in the backend folder, run npm start, then open http://localhost:5000';
  var fetchedUrl = '';

  function say(text, isError) {
    statusEl.textContent = text || '';
    statusEl.className = 'status' + (isError ? ' err' : '');
  }

  var ticker = 0;
  function busy(on) {
    go.disabled = on;
    bar.className = 'bar' + (on ? ' on' : '');
    clearInterval(ticker);
    if (!on) { go.textContent = 'Fetch video'; return; }
    var t0 = Date.now();
    go.textContent = 'Looking for the video...';
    // A running seconds counter shows that it is working
    ticker = setInterval(function () {
      var s = Math.round((Date.now() - t0) / 1000);
      if (s >= 3) go.textContent = 'Looking for the video... ' + s + ' s';
    }, 1000);
  }

  function clock(sec) {
    if (!sec || sec < 1) return '';
    var m = Math.floor(sec / 60);
    var s = Math.round(sec % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function validLink(text) {
    try {
      var u = new URL(text);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch (e) {
      return false;
    }
  }

  input.addEventListener('input', function () {
    // The preview belongs to the link that was fetched. Hide it when the link changes.
    if (input.value.trim() !== fetchedUrl) result.className = 'result';
  });

  // Pasting a link starts the search by itself, so the wait begins as early as possible
  input.addEventListener('paste', function () {
    setTimeout(function () {
      var link = input.value.trim();
      if (!go.disabled && validLink(link) && link !== fetchedUrl) {
        if (form.requestSubmit) form.requestSubmit(); else go.click();
      }
    }, 60);
  });

  // Ask for the preview. If this address is not the downloader (404/405) or cannot be reached, try the next one.
  function requestInfo(link, i, signal) {
    var base = bases[i];
    return fetch(base + '/api/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: link }),
      signal: signal
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok && !data.error && (res.status === 404 || res.status === 405) && i + 1 < bases.length) return requestInfo(link, i + 1, signal);
        if (!res.ok) {
          var wrongPlace = !data.error && (res.status === 404 || res.status === 405);
          throw new Error(data.error || (wrongPlace ? (onLocal ? LOCAL_HELP : NOT_CONNECTED) : 'Could not get this video. Make sure the link is public.'));
        }
        API = base;
        return data;
      });
    }, function (err) {
      if (err && err.name !== 'AbortError' && i + 1 < bases.length) return requestInfo(link, i + 1, signal);
      throw err;
    });
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var link = input.value.trim();
    result.className = 'result';
    say('');

    if (!link) { say('Paste a video link first.', true); return; }
    if (!validLink(link)) { say('This is not a link. It should start with https://', true); return; }
    if (/(^|\.)instagram\.com$/i.test(new URL(link).hostname)) {
      say('Instagram links are not supported yet.', true);
      return;
    }

    busy(true);
    var wake = setTimeout(function () { say('The server is waking up. The first request can take up to a minute.'); }, 8000);
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 90000);

    requestInfo(link, 0, controller.signal)
      .then(function (data) {
        fetchedUrl = link;
        title.textContent = data.title || 'Video';
        meta.textContent = [data.uploader, clock(data.duration)].filter(Boolean).join(', ');
        if (data.thumbnail) { thumb.src = data.thumbnail; thumb.style.display = 'block'; }
        else { thumb.removeAttribute('src'); thumb.style.display = 'none'; }
        save.href = API + '/api/download?url=' + encodeURIComponent(link);
        result.className = 'result on';
        say(data.mode === 'file'
          ? 'Your video is ready to prepare. This one has to be prepared on the server first, so after you tap Download it can take a few minutes before the file starts. Keep this page open.'
          : 'Your video is ready.');
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') say('This took too long. Try again in a moment.', true);
        else if (err && err.name === 'TypeError') say(onLocal ? LOCAL_HELP : 'Could not reach the downloader. Check your internet and try again.', true);
        else say(err.message, true);
      })
      .then(function () {
        clearTimeout(timer);
        clearTimeout(wake);
        busy(false);
      });
  });

  // Wake a sleeping free server while the visitor is still reading the page
  if (CONFIGURED) { try { fetch(CONFIGURED + '/health', { mode: 'no-cors' }).catch(function () {}); } catch (e) { /* ignore */ } }

  save.addEventListener('click', function () {
    say('Your download is starting. If the file does not start within a few seconds, wait: the server is preparing it.');
  });
})();
