// Runs before the page paints, so a person who chose dark never sees a flash of light. Kept tiny and dependency-free.
(function () {
  try {
    var p = localStorage.getItem('theme');
    var dark =
      p === 'dark' || (p !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) document.documentElement.setAttribute('data-theme', 'dark');
  } catch (e) {}
})();
