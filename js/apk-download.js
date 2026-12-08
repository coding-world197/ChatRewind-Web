// // Automatically use the latest published ChatRewind APK release.
// (function () {
//   'use strict';

//   var repository = 'coding-world197/MsgSaver-apk';
//   var releaseApi = 'https://api.github.com/repos/' + repository + '/releases/latest';
//   var fallbackUrl = 'https://github.com/' + repository + '/releases/latest';

//   async function loadLatestAPK() {
//     var buttons = document.querySelectorAll('.latest-apk-download');
//     var status = document.getElementById('apkStatus');

//     try {
//       var response = await fetch(releaseApi, {
//         cache: 'no-store',
//         headers: { Accept: 'application/vnd.github+json' }
//       });

//       if (!response.ok) {
//         throw new Error(response.status === 404
//           ? 'No published release was found.'
//           : 'GitHub API error: ' + response.status);
//       }

//       var release = await response.json();
//       var assets = Array.isArray(release.assets) ? release.assets : [];
//       var apk = assets.find(function (asset) {
//         return asset.name.toLowerCase() === 'chatrewind.apk';
//       });

//       if (!apk || !apk.browser_download_url) {
//         throw new Error('ChatRewind.apk was not found in the latest release.');
//       }

//       buttons.forEach(function (button) {
//         button.href = apk.browser_download_url;
//         button.removeAttribute('download');
//         button.setAttribute('aria-label', 'Download ChatRewind ' + release.tag_name);
//       });

//       if (status) {
//         var sizeMB = (apk.size / (1024 * 1024)).toFixed(2);
//         status.textContent = 'Latest version: ' + release.tag_name + ' • ' + sizeMB + ' MB';
//       }
//     } catch (error) {
//       console.error('ChatRewind APK update check failed:', error);
//       buttons.forEach(function (button) { button.href = fallbackUrl; });
//       if (status) {
//         status.textContent = 'Latest download information unavailable. You can view releases on GitHub.';
//       }
//     }
//   }

//   loadLatestAPK();
// })();

// Automatically download the latest ChatRewind APK.
(function () {
  'use strict';

  var repository = 'coding-world197/ChatRewind';
  var releaseApi = 'https://api.github.com/repos/' + repository + '/releases/latest';

  // Direct download fallback
  var fallbackUrl = 'https://github.com/' + repository +
    '/releases/download/v38/ChatRewind';

  async function loadLatestAPK() {
    var buttons = document.querySelectorAll('.latest-apk-download');
    var status = document.getElementById('apkStatus');

    try {
      var response = await fetch(releaseApi, {
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json' }
      });

      if (!response.ok) {
        throw new Error('GitHub API error: ' + response.status);
      }

      var release = await response.json();
      var assets = Array.isArray(release.assets) ? release.assets : [];

      var apk = assets.find(function (asset) {
        return asset.name.toLowerCase() === 'chat rewind.apk'.replace(' ', '');
      });

      if (!apk || !apk.browser_download_url) {
        throw new Error('ChatRewind.apk not found.');
      }

      buttons.forEach(function (button) {
        button.href = apk.browser_download_url;
        button.removeAttribute('download');
        button.setAttribute('aria-label',
          'Download ChatRewind ' + release.tag_name);
      });

      if (status) {
        var sizeMB = (apk.size / (1024 * 1024)).toFixed(2);
        status.textContent =
          'Latest version: ' + release.tag_name + ' • ' + sizeMB + ' MB';
      }

    } catch (error) {
      console.error('APK download error:', error);

      buttons.forEach(function (button) {
        button.href = fallbackUrl;
      });

      if (status) {
        status.textContent = 'Download latest available version.';
      }
    }
  }

  loadLatestAPK();
})();
