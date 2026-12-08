// Theme is applied before the first paint. Kept as a classic same-origin script
// so the app can run under a Content-Security-Policy without inline script.
try {
  if (localStorage.getItem('observer.theme') === 'dark') {
    document.documentElement.dataset.theme = 'dark'
  }
} catch (error) {
  // Preferences are optional; the default theme stands.
}
