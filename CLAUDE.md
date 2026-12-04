# qara-view

## Review rules

- Every PR updates the status metadata: `.estate/status.yaml`, and the README status card regenerated from it with the status-card generator. A PR that does not gets a P2 finding. Exempt: a PR that only regenerates a roll-up, one that only bumps a dependency pin, and a revert.
- A PR that significantly changes the architecture also updates `.estate/architecture.md` (its diagrams and its critique table); a PR that does not gets a P1 finding. "Significant" is the reviewer's judgment.
- A README card conflict in a merge or rebase is resolved by rerunning the status-card generator on the merged sources, never by merging the card's lines by hand.
