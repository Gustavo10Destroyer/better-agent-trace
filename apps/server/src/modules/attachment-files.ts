import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Transform } from "node:stream";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { resourceIdSchema } from "@agent-trace/contracts";
import { fileTypeFromBuffer } from "file-type";
import { DomainError } from "./errors.js";

const imageTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
const videoTypes = new Set(["video/mp4", "video/webm"]);

export function maxUploadBytes() {
  const max = Number(process.env.AGENT_TRACE_MAX_UPLOAD_BYTES ?? 100 * 1024 * 1024);
  if (!Number.isSafeInteger(max) || max < 1 || max >= Number.MAX_SAFE_INTEGER) {
    throw new Error("AGENT_TRACE_MAX_UPLOAD_BYTES must be a positive safe integer.");
  }
  return max;
}

function displayName(filename: string) {
  const leaf = filename.replaceAll("\\", "/").split("/").at(-1) ?? "";
  return (
    Array.from(leaf)
      .filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127)
      .slice(0, 200)
      .join("")
      .trim() || "attachment"
  );
}

export function readByteRange(header: string | undefined, size: number) {
  if (!header) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || size === 0 || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || start < 0 || start > end || end >= size) return null;
  return { start, end };
}

export type AttachmentContents = Readable & { truncated?: boolean };
export type StoredAttachment = {
  id: string;
  name: string;
  mime: string;
  preview: "image" | "video" | null;
  size: number;
  hash: string;
};

export class AttachmentFiles {
  private readonly root: string;

  constructor(
    dataDirectory: string,
    private readonly maxBytes: number,
  ) {
    this.root = join(dataDirectory, "attachments");
  }

  private path(id: string) {
    return join(this.root, `${resourceIdSchema.parse(id)}.blob`);
  }

  async save<T extends { attachment: { id: string } }>(
    filename: string,
    contents: AttachmentContents,
    commit: (attachment: StoredAttachment) => T,
  ) {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const id = randomUUID();
    const file = this.path(id);
    const hash = createHash("sha256");
    const prefix = Buffer.alloc(8192);
    let prefixSize = 0;
    let size = 0;
    const meter = new Transform({
      transform: (chunk: Buffer, _encoding, done) => {
        size += chunk.length;
        if (size > this.maxBytes) {
          done(new DomainError(413, "ATTACHMENT_TOO_LARGE", "The attachment exceeds the configured size limit."));
          return;
        }
        hash.update(chunk);
        prefixSize += chunk.copy(prefix, prefixSize, 0, Math.min(chunk.length, prefix.length - prefixSize));
        done(null, chunk);
      },
    });

    let ownsFile = false;
    try {
      const destination = createWriteStream(file, { flags: "wx", mode: 0o600 });
      destination.once("open", () => {
        ownsFile = true;
      });
      await pipeline(contents, meter, destination);
      if (contents.truncated)
        throw new DomainError(413, "ATTACHMENT_TOO_LARGE", "The attachment exceeds the configured size limit.");

      const handle = await open(file, "r");
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }

      const detected = await fileTypeFromBuffer(prefix.subarray(0, prefixSize)).catch(() => undefined);
      const mime = detected?.mime ?? "application/octet-stream";
      const preview = imageTypes.has(mime) ? ("image" as const) : videoTypes.has(mime) ? ("video" as const) : null;
      const name = displayName(filename);
      const digest = hash.digest("hex");
      const result = commit({ id, name, mime, preview, size, hash: digest });
      if (result.attachment.id !== id) await rm(file, { force: true });
      return result;
    } catch (error) {
      if (ownsFile) await rm(file, { force: true });
      throw error;
    }
  }

  async download(id: string, size: number, header?: string) {
    const file = this.path(id);
    const physical = await stat(file).catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        throw new DomainError(404, "ATTACHMENT_MISSING", "Attachment bytes are unavailable.");
      }
      throw error;
    });
    if (!physical.isFile() || physical.size !== size) {
      throw new DomainError(409, "ATTACHMENT_INCONSISTENT", "The stored attachment size differs from its metadata.");
    }
    const range = readByteRange(header, size);
    return {
      range,
      stream: () => (range === null ? undefined : createReadStream(file, range)),
    };
  }
}
