// Resolve the theme before first paint so there is no flash. An external file, not an inline
// script: the CSP's script-src is 'self' only (spec §8.7). localStorage["bwn-shell-theme"] holds
// "system", "light" or "dark"; anything else (or no storage) follows the system. The one
// localStorage use in the shell, and not a secret (spec §8.2).
(() => {
  let pref = null;
  try {
    pref = localStorage.getItem("bwn-shell-theme");
  } catch {}
  const dark =
    pref === "dark" || (pref !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  const theme = dark ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#15171A" : "#FBF6F0");
})();
