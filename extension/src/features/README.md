Each feature has its own folder. The popup uses `open-tabs/`, `closed-tabs/` and `search/`.

A feature never imports from another feature. Tab records and actions live in `../tabs/`, and shared controls live in `../ui/`. Use the `shared` package for code the helper also needs. `vp check` enforces the import rule.
