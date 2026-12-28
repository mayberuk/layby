---
paths:
  - "docs/**"
  - "HANDOFF.md"
  - "PRODUCT.md"
  - "README.md"
---

# Docs and mocks

The next person starts from these files, so a wrong line costs more than a missing one.

| Change | Update |
| --- | --- |
| How something behaves | `docs/SPEC.md`, in the same commit as the code |
| A choice between options | A row in `docs/DECISIONS.md`: what, why, what was turned down, and who decided |
| How something looks or reads | `docs/DESIGN.md`, and its mock |
| Where the project stands | `HANDOFF.md` |

## Always

- Mark behaviour the owner hasn't confirmed with **(new)** in the spec. Remove the mark once they have.
- Write "Owner" in DECISIONS only for something the owner said. Everything else is "Suggested".
- Say what was tested, where, and what wasn't.
- Write short, plain sentences, and keep each fact in one place. Link to it from the others.

## Never

- Edit `docs/mocks/` by hand. Change `docs/prototype/`, then run `vp run mocks`.
- Put real names, companies, addresses or paths from someone's computer in this repo. It's public.

```markdown
✅ DO: - **(new)** Each window has its own Dormant group.
❌ DON'T: - Each window has its own Dormant group. (nobody has agreed to this yet)
```
