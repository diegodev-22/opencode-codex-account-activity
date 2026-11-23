# Contributing

## Branches

- `main` contains the stable code. A merge into `main` does not publish the package.
- `develop` is the integration branch for the next version.
- Create short-lived branches such as `feature/calendar-navigation` or `fix/usage-refresh` from `develop`.
  Open pull requests back into `develop`.
- Use `release/<version>` from `develop` only when preparing an approved release. Merge the release branch into
  `main` and back into `develop`. Use `hotfix/<version>` from `main` for urgent fixes to a released version and
  bring those fixes back into `develop` as well. Preserve branch ancestry for these merges.

This is a lightweight adaptation of the [original GitFlow model](https://nvie.com/posts/a-successful-git-branching-model/).
Create release tags only for approved releases; do not publish to npm as part of a routine merge.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) in English. Keep each commit focused on
one change and use a short imperative description. Include a scope when it clarifies what changed:

```text
feat(calendar): add year navigation
fix(sidebar): retain the last successful usage snapshot
docs: clarify local installation
test: cover missing account metrics
```

Mark incompatible changes with `!` or a `BREAKING CHANGE:` footer. When squashing a pull request, make the
resulting commit follow the same convention.

## Before opening a pull request

- Run the type, format, test, and package checks in [Development](README.md#development).
- Confirm the `CI` workflow passes on the pull request.
- For visible sidebar changes, test the layout in OpenCode and describe what you verified.
- Do not commit credentials, real account snapshots, OpenCode session data, or personal OpenCode configuration.
  Use synthetic data in tests and review the staged diff before committing.
