/* global document */
// Applies the saved language, theme and design before first paint to avoid a flash.
// A file rather than an inline script, so the page's Content-Security-Policy can forbid inline scripts.
try {
  var lang = localStorage.getItem('fh.lang') === 'he' ? 'he' : 'en';
  var theme = localStorage.getItem('fh.theme') === 'light' ? 'light' : 'dark';
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.design =
    localStorage.getItem('fh.design') === 'classic' ? 'classic' : 'yard';
} catch {
  // Private mode or blocked storage: keep the defaults in index.html.
}
