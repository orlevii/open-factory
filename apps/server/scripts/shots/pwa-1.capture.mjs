// Shots for PWA PR 1 (see docs/shots.md): the static offline page and the page header with the standalone inset.
export default {
  shots: [
    { name: "offline", route: "/offline.html", waitFor: "main" },
    { name: "inbox-header", route: "/inbox", waitFor: "main" },
  ],
};
