# Security policy

Lrnon teaches people, many of them children, and holds very little about them on purpose: no
passwords, no cookies, no private messages, no stored network addresses. Keeping it that way is
the most important security control. If you find a way to make it hold more, or leak what it holds,
we want to know.

## Reporting a vulnerability

Email **lrnon.org@gmail.com** with "Security" in the subject, or use GitHub's private vulnerability
reporting on this repository (Security, Report a vulnerability) where it is switched on. Say what you
found, where, and how to reproduce it. Please do not put exploit details in a public issue.

You will get a reply within **three working days**, and we will tell you when it is fixed. We will
credit you if you would like that, and say nothing about you if you would not.

### How quickly we aim to fix it

| Severity | Aim |
|---|---|
| Critical | 48 hours |
| High | 7 days |
| Medium | the next round of work |
| Low | when it fits |

## What is in scope

The site at lrnon.org, its API routes under `/api/`, the admin console under `/admin/`, and the
database permissions behind them (the code and migrations are in this repository).

Of particular interest: reading or changing another learner's data, acting as an admin without being
one, getting a certificate's holder's name without their initials, making the assistant (Sky) answer
as someone it should not, making the site spend money, or getting a script to run on a page.

## What is out of scope

Findings about third-party services themselves (Cloudflare, Supabase, Google, GitHub: report those to
them), denial-of-service by sheer volume, social engineering of volunteers, and missing best-practice
headers where no attack follows.

## Safe harbour for good-faith research

Good-faith research within scope will never be met with legal threats. Good faith means you test only
what is in scope, do not read or keep other people's data beyond what proves the issue, do not degrade
the service, and tell us before you tell anyone else. Please use your own test account, never a child's.

## How it is defended

See [docs/security/README.md](docs/security/README.md) for the architecture,
[docs/security/controls-matrix.md](docs/security/controls-matrix.md) for every control and its evidence, and
[docs/security/runbooks.md](docs/security/runbooks.md) for what happens when something goes wrong.
