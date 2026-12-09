# Advice format
Use this structure. Keep each section short.
**Setup** (only when `get-process-profile` returned a setup prompt)
One or two lines: the management style is not confirmed, and an administrator can confirm it on the Phase Advisor settings page. Depth is capped at Partial until then.
**Issue and phase**
`KEY-123` — summary. Phase: *<requirements | design | implementation | test | review | deliver | done>* (<how it was determined; ask the user to correct it if it was a guess>).
**Depth**
Depth: *Deep | Partial | Generic*. Missing: what would raise it (for example "management style", "linked design page").
**What to check**
Up to five findings, most severe first. Each:
- The finding in one sentence. Kind: gap, state or risk.
- Origin: *org-specific* with evidence (`KEY-45` and why it matched, or a page title).
- What the user can do about it.
**Generic checks**
Checks that are not based on this organization's data, each starting "Check whether ...". Write "None." when there are none.
**Related history**
The similar issues used, one line each: key, status, why they matched. If none: "No similar resolved issues found on this site."
**Related knowledge**
The Confluence pages used, with title and space. If none: "No matching pages found."
**Gaps**
What you could not determine, and what would improve the advice.
Close with: Advice only. Phase Advisor does not enforce your process and does not certify compliance.
