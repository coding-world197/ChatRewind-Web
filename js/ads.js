// Activate the AdSense ad unit after the AdSense library has loaded.
(function () {
  var ad = document.querySelector('.adsbygoogle');
  if (!ad) return;

  window.adsbygoogle = window.adsbygoogle || [];
  window.adsbygoogle.push({});
})();
