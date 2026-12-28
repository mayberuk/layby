Each feature has its own folder. The popup uses `open-tabs/`, `closed-tabs/`, `search/`, `snooze/` and `first-week/`. The Rules page uses `rules/` and `order/`. `closing/` and `dormant/` run only in the background.

A feature with background code exports a `Feature` (`../tabs/feature.ts`). Add it to `index.ts`, which lists them in the order they run after each comparison.

A feature never imports from another feature. Tab records and actions live in `../tabs/`, and shared controls live in `../ui/`. Use the `shared` package for code the helper also needs. `vp check` enforces the import rule.
