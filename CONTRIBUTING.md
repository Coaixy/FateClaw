# Contributing

Thank you for your interest in FateClaw. Contributions work best as small, verifiable changes: fixing specific issues, filling gaps in tests, improving documentation, or adding skills and integrations with a clearly defined scope.

## Local development

Use the [local development guide](docs/development.md) for startup and validation, and the [documentation index](docs/README.md) for product and deployment references.

## Branches and commits

- Keep each pull request focused on one clearly defined problem.
- Keep formatting, renaming, directory moves, and feature changes separate.
- Do not commit `.env` files, private keys, model API keys, OpenClaw/iLink tokens, database exports, or user chat histories.
- If a change includes code or assets under a license other than GPLv3, document their source and license in the PR.

## Pull request contents

A PR description should include:

- The problem being solved.
- The main changes.
- Validation commands you ran.
- Anything left unverified and why.
- Whether the change affects the database, environment variables, model providers, OpenClaw/iLink, or GPLv3 licensing boundaries.

Use [.github/PULL_REQUEST_TEMPLATE.md](.github/PULL_REQUEST_TEMPLATE.md) when submitting a PR: select the appropriate change type and provide the requested details.

## Security issues

Do not report security vulnerabilities in public issues. Follow the reporting process in [SECURITY.md](SECURITY.md).
