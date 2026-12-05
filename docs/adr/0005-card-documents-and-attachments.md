# 0005. Card documents, metadata, and attachments

Persist a single versioned Tiptap document for each description. Markdown export is derived from that document. Validate Markdown against an independent syntax tree before and after conversion and check the exported document against the ProseMirror schema. Reject HTML, unsupported URLs, and conversions that would lose content.

Keep the detailed card record behind an explicit endpoint with revision-checked commands. The board snapshot includes dates, label names and colors, the cover reference, and checklist progress. Each command updates the card revision and writes its durable event within one transaction. Definitions for labels and custom fields belong to the board. Validate field values against the definition and preserve them when a definition is archived. Blocking dependencies stay within a board and reject cycles.

Stream each upload into a private file identified by its generated attachment ID. SQLite stores the filename, byte count, SHA-256, detected type, and archive state. Complete the file before committing metadata. A failed database mutation discards the unreferenced file it wrote, and a replay returns the prior attachment. Archive preserves the bytes for restoration.

Serve recognized raster images and browser video formats inline with sniffing disabled. Serve other types as downloads. Support single HTTP byte ranges for seeking. Use the detected MIME type for inline responses and a generated storage path for reads. [Fastify multipart documentation](https://github.com/fastify/fastify-multipart)

Keep the attachment layout preference in the browser. Grid and list presentation share the authorized attachment URLs. Open raster images inside the card with fit, original size, zoom, and a scrollable viewport. The viewer changes presentation without modifying the stored file.
