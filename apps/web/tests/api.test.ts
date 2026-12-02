import { expect, it } from "vitest";
import { messageForCode } from "../src/lib/api.js";

it("explains origin and host rejections instead of falling back to the generic message", () => {
  expect(messageForCode("ORIGIN_NOT_ALLOWED")).toMatch(/mesma instância/i);
  expect(messageForCode("HOST_NOT_ALLOWED")).toMatch(/endereço local/i);
  expect(messageForCode("ORIGIN_REQUIRED")).toMatch(/interface local/i);
});
