# Open questions

These are maintainer decisions. Do not infer an answer or publish an unresolved choice as fact.

- **Project license and contribution terms:** choose the license before adding a `LICENSE` file. AGPL-3.0-only was discussed as a proposal, not approved.
- **Code of Conduct reports:** choose a monitored contact method to replace the placeholder before public launch.
- **Pre-publication security reports:** choose a private, monitored way to receive vulnerability reports until GitHub's private advisory feature is available.
- **Repository URL and CI badge:** the repository is not published from this checkout, which has no remote configured. Add the public repository URL, clone instructions and live GitHub Actions status badge after publication; do not guess an owner or repository slug.
- **Hosted account email:** choose the instance-mail provider and sender domain before opening public sign-up.
- **Project name:** check the LinkTrack name, domains and relevant trademarks before public launch.
- **Test-email placement:** Gmail Promotions-tab placement is not reliably observable through the current IMAP flow, so test-placement reporting was skipped. Revisit only if an official, reliable provider interface exposes it without weakening account privacy.
