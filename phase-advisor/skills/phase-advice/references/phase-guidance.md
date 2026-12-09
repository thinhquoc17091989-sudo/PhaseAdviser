# Generic phase checks
Use the section for the issue's current phase. These are generic checks, not facts about this organization. Prefer evidence from similar issues, pages and the process profile. Label everything taken from here as *generic* and write it as "Check whether ...".
Old phase names map onto the seven phases: change-request becomes requirements, development becomes implementation, testing becomes test.
## requirements
- Check whether the requested change and its reason are stated, with an owner who can accept or reject it.
- Check whether acceptance criteria exist and the requirement is approved.
- Check whether the impact on components, interfaces and consumers is analysed.
## design
- Check whether a design page or decision is linked.
- Check whether interfaces and dependencies on other teams or releases are identified.
- Check whether constraints documented for the component are respected.
## implementation
- Check whether commits or pull requests are linked.
- Check whether unit tests exist or are planned.
- Check whether blocking issues are resolved or have an owner.
## test
- Check whether test cases or test results are linked to the requirement.
- Check whether failed cases from similar past work are covered: boundary values, error paths, restart behaviour, concurrency.
- Check whether regression tests are planned for the components that changed.
## review
- Check whether reviewers have the test results, impact analysis and documentation.
- Check whether the change is consistent with the documented constraints.
- Check whether similar past work needed rework after review, and why.
## deliver
- Check whether release notes, deployment steps and the rollback plan are linked.
- Check whether open defects and blockers are accepted by someone who can accept them.
- Check whether dependent teams know the release date.
## done
- Offer to help record a lesson: what went well, what went wrong, what to check next time. Suggest the text for the user to add; do not write it.
- Check whether links to the final test results and the release are in place.
