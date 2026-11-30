export const markdownFixtures = [
  {
    name: "nested ordered and unordered lists",
    markdown: ["3. First", "   - Nested **bold**", "   - Nested again", "4. Second"].join("\n"),
    expected: {
      type: "orderedList",
      attrs: { start: 3 },
      content: [
        {
          type: "listItem",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "First" }] },
            {
              type: "bulletList",
              content: [
                {
                  type: "listItem",
                  content: [
                    { type: "paragraph", content: [{ text: "Nested " }, { text: "bold", marks: [{ type: "bold" }] }] },
                  ],
                },
                { type: "listItem", content: [{ type: "paragraph", content: [{ text: "Nested again" }] }] },
              ],
            },
          ],
        },
        { type: "listItem", content: [{ type: "paragraph", content: [{ text: "Second" }] }] },
      ],
    },
  },
  {
    name: "tables with formatted cell content",
    markdown: ["| Name | Status |", "| --- | --- |", "| Agent | **Ready** |"].join("\n"),
    expected: {
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [
            { type: "tableHeader", content: [{ type: "paragraph", content: [{ text: "Name" }] }] },
            { type: "tableHeader", content: [{ type: "paragraph", content: [{ text: "Status" }] }] },
          ],
        },
        {
          type: "tableRow",
          content: [
            { type: "tableCell", content: [{ type: "paragraph", content: [{ text: "Agent" }] }] },
            {
              type: "tableCell",
              content: [{ type: "paragraph", content: [{ text: "Ready", marks: [{ type: "bold" }] }] }],
            },
          ],
        },
      ],
    },
  },
  {
    name: "links with a title",
    markdown: '[API reference](https://example.com/docs?q=agent#health "Documentation")',
    expected: {
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "API reference",
          marks: [
            {
              type: "link",
              attrs: { href: "https://example.com/docs?q=agent#health", title: "Documentation" },
            },
          ],
        },
      ],
    },
  },
  {
    name: "images with alt text and a title",
    markdown: '![Board overview](https://example.com/board.png "The board")',
    expected: {
      type: "image",
      attrs: { src: "https://example.com/board.png", alt: "Board overview", title: "The board" },
    },
  },
  {
    name: "fenced code with a language and indentation",
    markdown: ["~~~ts", "export function answer() {", "  return 42;", "}", "~~~"].join("\n"),
    expected: {
      type: "codeBlock",
      attrs: { language: "ts" },
      content: [{ type: "text", text: "export function answer() {\n  return 42;\n}" }],
    },
  },
];
