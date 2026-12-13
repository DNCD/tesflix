# How TesFlix is built

TesFlix follows these rules. If your change breaks one, say which and why in the pull request.

## What it is

1. TesFlix plays what a person already owns or pays for, on their own server, in their own vehicle.
2. Each person signs in to their own accounts. No key is shared, and none has to be registered.
3. Passwords are typed on the service's own page, on the person's own phone.
4. Every service is per person, friends included: on once they add it in Settings, gone when they remove it.

## Adding a source

5. Use the service's official route first, then an open-source tool, then a browser on the server.
6. A new service is one entry in `public/services.js` (type: watch, music or games) and one server file shaped like the others. Steps: [`adding-a-service.md`](adding-a-service.md).
7. Every video goes the way that plays in Drive: TesFlix's own player draws it, or a browser on the server plays it and its picture is shown. The vehicle's page has no `<video>` of its own.
8. A service is told only what happened. Where its own player reports (an advertisement watched, a place reached), the report is passed on as that player gives it.

## Design

9. The vehicle comes first: big touch targets, few words, readable at a glance, smooth.
10. Four tabs: Home, Watch, Music, Games. A new service joins the shelf for its type.
11. One of each thing: one search box, one player, one ✕ behaviour, one Continue row.
12. A page that is loading shows placeholders in the shape of its content.
13. Every touch gesture has a button too, for the phone remote, a keyboard and a controller.
14. A page shows what its name says. What a service doesn't provide is shown as missing.
15. A touch is answered at once. Work that takes time carries on behind it.

## Engineering

16. Fixes live in our code or the server. Users change nothing in their browser.
17. Measure, and say what was and wasn't tested. Test in the vehicle before building on it. A gesture is tried with a finger as well as a mouse.
18. Plain language in the interface, the docs and commit messages.
19. Few dependencies, no build step for the vehicle app, and credit to the open-source projects used.
20. Only what a person plays leaves the server. Secrets stay in `/config`.

## Contributing

21. "What's new" (`public/news.js`) announces new sources and new things to do. Each entry is written by hand.
