// The app shell asks for `/theme-boot.js` before its first paint. The Vite dev
// server serves `public/theme-boot.js`; production serves this route so the file
// does not depend on a copy step in the deploy.
const BOOT = `// Theme is applied before the first paint. Kept as a classic same-origin script
// so the app can run under a Content-Security-Policy without inline script.
try {
  if (localStorage.getItem('observer.theme') === 'dark') {
    document.documentElement.dataset.theme = 'dark'
  }
} catch (error) {
  // Preferences are optional; the default theme stands.
}
`;

export function GET(): Response {
  return new Response(BOOT, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
