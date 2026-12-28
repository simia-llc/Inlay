# Contributing

## Scope

Keep Inlay changes separate from Call and Ferry changes.
Use their public contracts instead of copied supplier code.
Preserve native compatibility identifiers and stored application data.

## Code changes

1. Identify the owning module and lifecycle.
2. Describe the changed behavior and how you checked it.
3. Preserve cancellation and cleanup paths.
4. Run the builds in [Build](docs/BUILD.md).
5. Record native acceptance separately from local builds.

When you add, rename, or remove a server operation in `server/execute.cs`, tell the Ferry maintainers.
Do the same when you change a review or confirmation rule in Applications.

Write comments for ownership, native constraints, and recovery behavior.
Do not repeat obvious statements from the code.
Keep error codes stable when the public contract depends on them.
Give every limit, timeout, or budget a comment that states its source.

## Documentation

Use short sentences and active voice.
Use one instruction per sentence.
Define a technical term before you use an uncommon abbreviation.
Keep instructions at 20 words or fewer where precision permits.
Keep descriptions at 25 words or fewer where precision permits.
Do not remove a condition merely to shorten a sentence.

The documentation follows ASD-STE100 structural guidance.
It does not claim certification against the complete ASD dictionary.

## Publication

Exclude credentials, business data, deployment exports, and personal machine paths.
Retain required third-party licenses.
Use a new immutable version for changed package bytes.
Do not describe a local build as native deployment proof.
