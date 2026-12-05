# ChatRewind Website

Static HTML/CSS/JavaScript website refactored from the supplied `index.html`.

## Structure

- `index.html` — page structure and metadata
- `css/style.css` — all page styles
- `js/main.js` — Android notice and installation-video fallback
- `js/apk-download.js` — fetches the latest published GitHub Release
- `js/ads.js` — initializes the AdSense ad unit
- `app-ads.txt` — preserved from the supplied project

## Automatic APK downloads

The website checks the latest published release in:

`coding-world197/MsgSaver-apk`

For every release, upload the APK with the exact asset filename:

`ChatRewind.apk`

Publish the release (not as a draft or prerelease). The website will then display the tag/version and APK size and update all three download buttons without requiring a website redeployment.

If the GitHub API check fails, the buttons fall back to the repository's latest-release page.

## Advertisement notes

The supplied HTML contained the AdSense loader in the page head, but its actual ad unit was inside an HTML comment, so it was disabled. The refactor enables that existing AdSense unit and adds a visible **Advertisement** label above it. The existing publisher ID and ad slot ID are preserved.

No Adsterra script or placement was present in the supplied ZIP. No Adsterra integration has been invented or added.

AdSense may still show blank space until the site/ad unit is approved, eligible, and serving ads. The label makes the paid placement clear to visitors.

## Optional media

The supplied ZIP did not contain `videos/install.mp4`. If you have that video, place it at:

`videos/install.mp4`

The page already has a fallback message if the video is unavailable.

## Deploy

Keep `index.html` at the project root. Upload/push the extracted project to the website repository and deploy it on Vercel as a static site.
