Always bump the version at the end of a run. @bump_app_version.md

## Copy rules

- Do not add eyebrow text. This includes small uppercase kickers, status pills, category labels, and short contextual lines above a heading, section, or CTA. Put required context in the heading, body copy, or action label. Remove existing eyebrow text when touching that surface. This rule does not apply to security, legal, or safety qualifiers.

Update the @CAPABILITY-MAP.md file to keep the codebase and file in sync.

Update the @spec.md file to keep the codebase and the file in sync.

Do an in-depth security audit every time new code is written; after running tests. Patch and upgrade any new findings while keeping functionality.

Comb the codebase for prompt injection based on saved files. Also, check the security posture overall and improve it.

See sec-instructions.md under the docs directory for more details.

This repo is now open source - treat it as such. Update the .gitignore often. Also, remove any esisting sensative files.