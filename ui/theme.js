// A plain script in the <head>: sets the app's theme (?theme= in the address) before the first paint, so a dark app
// never shows this page light for a moment. useTheme() in koldron.js still asks, for an app that doesn't send it.
const theme = new URLSearchParams(location.search).get("theme");
if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
