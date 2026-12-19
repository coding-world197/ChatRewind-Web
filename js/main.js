// ChatRewind website interactions
document.addEventListener('DOMContentLoaded', function () {
  // Show a notice on non-Android devices
  var notAndroid = document.getElementById('notAndroid');
  if (notAndroid && !/Android/i.test(navigator.userAgent)) {
    notAndroid.style.display = 'block';
  }

  // Install video: show a placeholder if the file is missing
  var src = document.getElementById('installSrc');
  var video = document.getElementById('installVideo');
  var placeholder = document.getElementById('installPh');
  if (src && video && placeholder) {
    src.addEventListener('error', function () {
      video.style.display = 'none';
      placeholder.style.display = 'grid';
    });
  }

  // Light / dark theme. The first choice follows the phone or computer; after that the visitor's choice is remembered.
  var root = document.documentElement;
  var toggle = document.getElementById('themeToggle');
  var meta = document.querySelector('meta[name="theme-color"]');
  var apply = function (theme) {
    root.setAttribute('data-theme', theme);
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#08100D' : '#0B7A66');
    if (toggle) toggle.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  };
  apply(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  if (toggle) {
    toggle.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      apply(next);
      try { localStorage.setItem('theme', next); } catch (e) { /* storage blocked: the choice just is not remembered */ }
    });
  }
});
