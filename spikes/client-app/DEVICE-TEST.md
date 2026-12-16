# Device test (2 minutes each)

`<test-url>` is an HTTPS URL forwarding to the test origin (`node spikes/client-app/serve.mjs 3220`).

## Android (Chrome)
1. Open `<test-url>/` in Chrome, menu, Install app. Open the installed "Spike client".
2. "Workspace A", "1. Enable push (this scope)", Allow. The log must say "subscribed".
3. Link "B", "1. Enable push". Did it ask permission again (expected: no)? Did it subscribe?
4. Page B: "2. Send test push", press Home: notification "Workspace B". Same for A.
5. With the app on page A, tap the "Workspace B" notification: which page opens (expected B, inside the installed app)? Repeat with the app fully closed.
6. Launcher icon after both pushes: dot or number 2?
7. Report screenshots of both logs and the answers to 3, 5, 6.

## iPhone (iOS 16.4+, Safari)
1. Open `<test-url>/` in Safari, Share, Add to Home Screen. Launch only from that icon.
2. "Workspace A", "1. Enable push", Allow. Then "B", "1. Enable push". Second prompt? Any ERROR line? (Key test: two subscriptions in one Home Screen app.)
3. Page B "2. Send test push", lock the phone: notification "Workspace B". Same for A.
4. Tap each notification (app closed, and app open on the other page): which page opens?
5. Home Screen icon badge after both pushes (expect 2).
6. Report screenshots of both logs, any error text, answers to 2, 4, 5.
