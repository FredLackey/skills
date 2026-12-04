# Workspace rationale

The source workspace organizes work without defining identity by folder location. Primary clones, optional ticket worktrees, local projects and durable research serve different purposes; all Git hosts use the same layout and commands.

Repository remote host/owner selects an account, with exact repository exceptions and explicit bindings where remotes are ambiguous or absent. The account supplies author name, email and SSH key. This works for normal Git in arbitrary directories. Authentication follows each endpoint; commit signing follows the selected repository identity.

The external configuration is the approved source of routing and identity policy. Native SSH aliases, Git conditional includes and URL rewrites expose it to ordinary tools, so cloning, fetching, committing and pushing work with plain Git in any shell or GUI. The generated configuration deliberately stops there: per-command identity guards and a Git-wide SSH wrapper made every Git operation depend on the helpers and broke unrouted repositories, which cost more than the narrow gaps they closed (literal rewrite casing, mixed-account remotes). Those gaps are reported by `wt-enforce-signing` and `wt-identity show` instead of being blocked at commit time.

SSH commit/tag signing is globally enabled. An explicitly chosen default account signs unrouted work, matching how most people expect Git to behave; without one, missing identity stops the operation. First-agent-key selection never masks a missing key. The signing program enforces one message rule, no AI or harness attribution, because that cannot be expressed in native configuration. Key names identify personas/companies, and registration labels identify the proper machine and actual registration date. Historical trust survives key migration. Hosting display capabilities do not determine local signing behavior.

Account/API differences are internal protocol capabilities. One workflow handles all accounts without a preferred service, separate provider areas, or service-specific instructions. Tokens remain in account-scoped external files; native Git/SSH works without API credentials.

Primary clones are the default place to work, and every workflow, including pull requests, works there; ticket worktrees are optional isolation. Case ambiguity, host/path collisions and unsafe replacements stop rather than guessing. Quarantine preserves configuration and working state before risky migrations. Tests use disposable keys and repositories to prove signatures and selection, not merely inspect generated text.

Local configuration supplies reliable defaults rather than an unbypassable security boundary. Repository-side checks are required when accepted history must exclude unsigned commits, other signature formats or unexpected signers.
