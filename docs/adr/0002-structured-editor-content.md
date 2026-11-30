# 0002. Structured editor content

Use a versioned Tiptap JSON document as the canonical card description. Markdown will be the interchange format for reading and writing through the API. Define the write contract when descriptions can be persisted and edited.

The Phase 0 compatibility test uses Tiptap's Markdown manager and validates the resulting document against the ProseMirror schema. It checks semantic equivalence after export and reimport for nested lists, tables with formatted cells, titled links, titled images with alt text, and fenced code with language and indentation. Markdown formatting such as the choice of fence characters can be normalized.

Enforce import fidelity and sanitize content and URLs before enabling writes. Define a preservation strategy or return an explicit error for constructs the format cannot round-trip, including HTML comments and table cells with multiple block children. [Tiptap Markdown documentation](https://tiptap.dev/docs/editor/markdown)
