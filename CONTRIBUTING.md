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

## Code comments

- Use clear, formal English in comments across implementation code, tests, scripts, and CI workflows.
- Document contracts, assumptions, and non-obvious decisions rather than restating the code.
  In tests, explain what a fixture or assertion is intended to prove when that is not already clear.
- Follow [TSDoc](https://tsdoc.org/) conventions for TypeScript documentation comments and
  [PEP 8](https://peps.python.org/pep-0008/#comments) and [PEP 257](https://peps.python.org/pep-0257/)
  for Python comments and docstrings. Keep comments accurate when behavior changes.

## Before opening a pull request

- Run the type, format, test, and package checks in [Development](README.md#development).
- Confirm the `CI` workflow passes on the pull request.
- For visible sidebar changes, test the layout in OpenCode and describe what you verified.
- Do not commit credentials, real account snapshots, OpenCode session data, or personal OpenCode configuration.
  Use synthetic data in tests and review the staged diff before committing.

## License

By submitting a contribution, you agree that it may be distributed under this repository's [MIT License](LICENSE.md).
You retain copyright in your contribution; no copyright assignment is required.
