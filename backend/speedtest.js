// Finds out why fetching a video's details is slow on this computer.
// Usage:  node speedtest.js "https://www.facebook.com/reel/..."
const { spawn } = require('child_process');
const url = process.argv[2];
if (!url) { console.log('Usage: node speedtest.js "<video link>"'); process.exit(1); }
const YTDLP = process.env.YTDLP_BIN || 'yt-dlp';
const extra = (process.env.YTDLP_EXTRA_ARGS || '').split(/\s+/).filter(Boolean);

function run(label, args) {
  return new Promise(function (resolve) {
    const t0 = Date.now(), lines = [];
    const p = spawn(YTDLP, args.concat(extra, ['-v', '-J', '--no-playlist', url]), { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', function () {});
    p.stderr.on('data', function (d) { String(d).split(/\r?\n/).filter(Boolean).forEach(function (l) { lines.push({ t: (Date.now() - t0) / 1000, l: l }); }); });
    const killer = setTimeout(function () { p.kill('SIGKILL'); }, 120000);
    p.on('error', function (e) { clearTimeout(killer); console.log('Could not start yt-dlp: ' + e.message); process.exit(1); });
    p.on('close', function (code) { clearTimeout(killer); resolve({ label: label, total: (Date.now() - t0) / 1000, code: code, lines: lines }); });
  });
}

(async function () {
  const base = ['--no-warnings', '--socket-timeout', '30', '--compat-options', 'allow-unsafe-ext'];
  console.log('Testing: ' + url + '\n');
  const a = await run('normal', base);
  console.log('1) normal:               ' + a.total.toFixed(1) + ' s' + (a.code === 0 ? '' : '  (failed, exit ' + a.code + ')'));
  const b = await run('IPv4 only', base.concat(['--force-ipv4']));
  console.log('2) IPv4 only:            ' + b.total.toFixed(1) + ' s' + (b.code === 0 ? '' : '  (failed, exit ' + b.code + ')'));
  const worst = a.total >= b.total ? a : b;
  console.log('\nSlowest steps of the slower run (' + worst.label + '):');
  let shown = 0;
  for (let i = 1; i < worst.lines.length; i++) {
    const gap = worst.lines[i].t - worst.lines[i - 1].t;
    if (gap >= 1.5) { shown++; console.log('  waited ' + gap.toFixed(1) + ' s after: ' + worst.lines[i - 1].l.slice(0, 120)); }
  }
  const tail = worst.total - (worst.lines.length ? worst.lines[worst.lines.length - 1].t : 0);
  if (tail >= 1.5) { shown++; console.log('  waited ' + tail.toFixed(1) + ' s after the last message: ' + (worst.lines.length ? worst.lines[worst.lines.length - 1].l.slice(0, 120) : '')); }
  if (!shown) console.log('  no single step is slow');
  console.log('');
  if (b.total + 3 < a.total) console.log('Result: your network is slow over IPv6. The server now forces IPv4, which fixes this.');
  else if (a.total > 8 && b.total > 8) console.log('Result: still slow with IPv4. Look at the "waited" lines above to see which step stalls (send them to me). It can be your internet, a DNS problem, or the site slowing this connection down.');
  else console.log('Result: fetching is fast here (' + Math.min(a.total, b.total).toFixed(1) + ' s).');
})();
