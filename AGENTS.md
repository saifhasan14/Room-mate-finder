# Room Connect development guide

The current goal is to replace Prisma completely with Mongoose while keeping
MongoDB. The existing Prisma integration is broken and prevents the application
from running properly.

## Working scope

- Focus on `Backend/`. Only modify files inside `Backend/` unless the user
  explicitly authorizes changes elsewhere.
- Read `Frontend/` and `socket/` selectively, only when needed to verify
  compatibility.
- Avoid reading unrelated files to keep context and token use small.

## Development rules

- Keep the project in JavaScript for now.
- Use standard, idiomatic Mongoose queries.
- Prefer simple, readable, maintainable code. Avoid unnecessary abstractions,
  overengineering, and unrelated refactoring.
- Preserve existing business logic and API contracts.
- Never modify or delete existing database data.
- Use isolated test databases for all database tests.
- Never expose environment secrets.
- Do not commit or push changes without the user's permission.

## Learning mode

Keep explanations concise. Assume the user knows JavaScript, Express, and basic
MongoDB and wants to understand backend engineering in greater depth.

### Before every significant implementation

1. Explain how the current implementation works.
2. Identify what is wrong or needs improvement.
3. Describe the proposed solution and why it fits.
4. List the files you plan to create, modify, or remove.

### During implementation

- Give short progress updates when meaningful changes occur.
- Explain important technical decisions as you make them.

### After every implementation

1. List the files created, modified, and removed.
2. Show important before-and-after code snippets.
3. Explain how the new implementation works internally.
4. Explain the relevant JavaScript, MongoDB, and Mongoose concepts.
5. Describe behavioral differences and trade-offs.
6. Provide commands the user can run to verify the changes.
7. Report which tests you actually ran and their results. If you ran none,
   say so and explain why.
8. Identify remaining problems and assumptions.
