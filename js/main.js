// ChatRewind website interactions
document.addEventListener('DOMContentLoaded', function () {
  var notAndroid = document.getElementById('notAndroid');
  if (notAndroid && !/Android/i.test(navigator.userAgent)) {
    notAndroid.style.display = 'block';
  }

  var src = document.getElementById('installSrc');
  var video = document.getElementById('installVideo');
  var placeholder = document.getElementById('installPh');

  if (src && video && placeholder) {
    src.addEventListener('error', function () {
      video.style.display = 'none';
      placeholder.style.display = 'grid';
    });
  }
});
