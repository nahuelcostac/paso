import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rm, unlink } from 'node:fs/promises';
import { atomicRename } from '../atomic-rename.js';
import { join } from 'node:path';
import { ApiError, isMissing } from '../errors.js';

/**
 * What a person attaches to a message, each with its own `kind`: an image or a document, kept with the conversation,
 * or a step of the project (`steps.ts`), which is only named, never copied.
 */
export type ImageAttachmentRef = { id: string; kind: 'image'; mediaType: ImageMediaType; size: number; name?: string };
/** A document (PDF, Markdown or plain text), kept as the person attached it. Paso never reads or converts it. */
export type DocumentAttachmentRef = { id: string; kind: 'document'; mediaType: DocumentMediaType; size: number; name?: string };
/** A file kept with the conversation: an image or a document. */
export type FileAttachmentRef = ImageAttachmentRef | DocumentAttachmentRef;
/**
 * A step the message is about, as it was when the message was sent: its IDs, its place (`number`, from 1) and its
 * scene's name and its title, so the history can name it even after it changes or goes. `id` is the step's ID.
 */
export type StepAttachmentRef = { id: string; kind: 'step'; sceneId: string; stepId: string; number: number; sceneName: string; title?: string };
export type AttachmentRef = FileAttachmentRef | StepAttachmentRef;
/** An image on its way to the harness: its bytes as base64, in memory only. It never names a file. */
export type ImageInput = { mediaType: ImageMediaType; data: string };
/**
 * A document on its way to the harness, in memory only, never a path: a PDF as its bytes in base64, a Markdown or text
 * file as its text, exactly as attached (the bytes were checked to be UTF-8). `name` is the file's name, never a path.
 */
export type DocumentInput =
  | { mediaType: 'application/pdf'; data: string; name?: string }
  | { mediaType: 'text/markdown' | 'text/plain'; text: string; name?: string };

export const imageMediaTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export type ImageMediaType = typeof imageMediaTypes[number];
export const documentMediaTypes = ['application/pdf', 'text/markdown', 'text/plain'] as const;
export type DocumentMediaType = typeof documentMediaTypes[number];
export type FileMediaType = ImageMediaType | DocumentMediaType;
const fileMediaTypes: readonly FileMediaType[] = [...imageMediaTypes, ...documentMediaTypes];
/** How the person calls each document type, in messages. */
export const documentTypeNames: Record<DocumentMediaType, string> = { 'application/pdf': 'PDF', 'text/markdown': 'Markdown', 'text/plain': 'text' };

export const maxImageBytes = 5 * 1024 * 1024;
/** A PDF goes whole, as base64, inside the harness's request: 10 MB leaves room within Claude's 32 MB request limit. */
export const maxPdfBytes = 10 * 1024 * 1024;
/** A Markdown or text file is read whole by the model: 256 KB is about 64,000 tokens. */
export const maxTextDocumentBytes = 256 * 1024;
/** The text documents of one message together, about 130,000 tokens: they fit a model's context with room for the board. */
export const maxTextDocumentsBytes = 512 * 1024;
/** Images and documents together per message. */
export const maxAttachments = 5;
/** Every file of one message together: five of the largest images, as before documents existed. */
export const maxAttachmentsBytes = 25 * 1024 * 1024;
/** Enough for the files of one message in base64, the longest text and the JSON around them. */
export const maxMessageBodyBytes = Math.ceil((maxAttachmentsBytes * 4) / 3) + 1024 * 1024;

const extensions: Record<FileMediaType, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'application/pdf': 'pdf', 'text/markdown': 'md', 'text/plain': 'txt',
};
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Strict base64: a backtracking pattern over megabytes would overflow the stack, so the shape is checked in parts. */
const isBase64 = (value: string) => value.length % 4 === 0 && !/[^A-Za-z0-9+/=]/.test(value) && /^[^=]*={0,2}$/.test(value);
const startsWith = (bytes: Buffer, signature: number[], at = 0) => bytes.length >= at + signature.length && signature.every((byte, index) => bytes[at + index] === byte);
const isImageType = (value: string): value is ImageMediaType => (imageMediaTypes as readonly string[]).includes(value);
const isDocumentType = (value: string): value is DocumentMediaType => (documentMediaTypes as readonly string[]).includes(value);
const base64Length = (bytes: number) => Math.ceil((bytes * 4) / 3) + 4;

/** The type the bytes really are, from their signature. The declared type is never trusted alone. */
export function sniffImage(bytes: Buffer): ImageMediaType | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38]) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return 'image/gif';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return undefined;
}

/** A Markdown or text file's text: valid UTF-8 with no NUL character, or undefined. A leading byte order mark is dropped. */
export function decodeText(bytes: Buffer): string | undefined {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return undefined; }
  return text.includes('\0') ? undefined : text;
}

/**
 * Whether the bytes are the document type declared, by their content, never by a name: a PDF starts with `%PDF-`, and
 * Markdown and text are valid UTF-8 with no NUL. Markdown and text can't be told apart by content, so the declared one
 * of the two is kept.
 */
export function isDocument(bytes: Buffer, mediaType: DocumentMediaType) {
  if (mediaType === 'application/pdf') return startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]);
  return decodeText(bytes) !== undefined;
}

const fileMatches = (bytes: Buffer, mediaType: FileMediaType) => isImageType(mediaType) ? sniffImage(bytes) === mediaType : isDocument(bytes, mediaType);

const notFound = () => new ApiError(404, 'ATTACHMENT_NOT_FOUND', "That attachment doesn't exist.");
const invalid = () => new ApiError(400, 'INVALID_ATTACHMENT', 'Attach PNG, JPEG, GIF or WebP images, or PDF, Markdown or text documents.');
const imageTooLarge = () => new ApiError(413, 'ATTACHMENT_TOO_LARGE', 'Each image must be 5 MB or smaller.');
const quoted = (name: string | undefined, fallback: string) => name ? `“${name}”` : fallback;

/** A name to show, never a path: its last segment, without control characters, at most 120 characters. */
function cleanName(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const name = Array.from(value.split(/[\\/]/).pop()!).filter((char) => char.charCodeAt(0) >= 0x20 && char.charCodeAt(0) !== 0x7f).join('').trim().slice(0, 120);
  return name || undefined;
}

export type ParsedImage = { kind: 'image'; mediaType: ImageMediaType; bytes: Buffer; name?: string };
export type ParsedDocument = { kind: 'document'; mediaType: DocumentMediaType; bytes: Buffer; name?: string };
export type ParsedFile = ParsedImage | ParsedDocument;

function parseImage(mediaType: string, data: string, name: string | undefined): ParsedImage {
  if (!isImageType(mediaType)) throw invalid();
  // Checked before decoding, so an oversized image costs no memory.
  if (data.length > base64Length(maxImageBytes)) throw imageTooLarge();
  if (!data.length || !isBase64(data)) throw invalid();
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > maxImageBytes) throw imageTooLarge();
  if (sniffImage(bytes) !== mediaType) throw invalid();
  return { kind: 'image', mediaType, bytes, ...(name ? { name } : {}) };
}

function parseDocument(mediaType: string, data: string, name: string | undefined): ParsedDocument {
  if (!isDocumentType(mediaType)) throw invalid();
  const pdf = mediaType === 'application/pdf';
  const limit = pdf ? maxPdfBytes : maxTextDocumentBytes;
  const tooLarge = () => new ApiError(413, 'ATTACHMENT_TOO_LARGE', pdf
    ? `${quoted(name, 'Each PDF')} must be 10 MB or smaller.`
    : `${quoted(name, 'Each Markdown or text file')} must be 256 KB or smaller.`);
  if (data.length > base64Length(limit)) throw tooLarge();
  if (!isBase64(data)) throw invalid();
  const bytes = Buffer.from(data, 'base64');
  if (!bytes.length) throw new ApiError(400, 'INVALID_ATTACHMENT', `${quoted(name, 'The document')} is empty.`);
  if (bytes.length > limit) throw tooLarge();
  if (!isDocument(bytes, mediaType)) {
    throw new ApiError(400, 'INVALID_ATTACHMENT', pdf
      ? `${quoted(name, 'The document')} isn't a PDF file.`
      : `${quoted(name, 'The document')} isn't UTF-8 text. Save it as UTF-8 and attach it again.`);
  }
  return { kind: 'document', mediaType, bytes, ...(name ? { name } : {}) };
}

/**
 * Checks a message's files: at most five images and documents, each of an allowed type that its content confirms and
 * within its size, and all of them within the message's limits.
 */
export function parseAttachments(input: unknown): ParsedFile[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw invalid();
  if (input.length > maxAttachments) throw new ApiError(400, 'TOO_MANY_ATTACHMENTS', 'A message can have up to 5 images and documents.');
  const files = input.map((item: unknown): ParsedFile => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw invalid();
    const { kind, mediaType, data, name } = item as Record<string, unknown>;
    if (typeof mediaType !== 'string' || typeof data !== 'string') throw invalid();
    if (kind === 'image') return parseImage(mediaType, data, cleanName(name));
    if (kind === 'document') return parseDocument(mediaType, data, cleanName(name));
    throw invalid();
  });
  const total = (list: ParsedFile[]) => list.reduce((sum, file) => sum + file.bytes.length, 0);
  if (total(files.filter((file) => file.kind === 'document' && file.mediaType !== 'application/pdf')) > maxTextDocumentsBytes) {
    throw new ApiError(413, 'ATTACHMENT_TOO_LARGE', 'The Markdown and text files of one message must be 512 KB or smaller together.');
  }
  if (total(files) > maxAttachmentsBytes) throw new ApiError(413, 'ATTACHMENT_TOO_LARGE', 'The files of one message must be 25 MB or smaller together.');
  return files;
}

/** A document as the harness receives it: a PDF's bytes in base64, a text file's text. */
export function documentInput(file: ParsedDocument): DocumentInput {
  const name = file.name ? { name: file.name } : {};
  if (file.mediaType === 'application/pdf') return { mediaType: file.mediaType, data: file.bytes.toString('base64'), ...name };
  return { mediaType: file.mediaType, text: decodeText(file.bytes) ?? '', ...name };
}

/**
 * The images and documents of each conversation, in the service's own data folder
 * (`agent-attachments/<session>/<id>.<ext>`, mode 0600 in 0700 folders), never in a project folder. They are read back
 * only to show them in the history; they reach the harness as content of the message, and no path is ever given to an
 * agent.
 */
export class AttachmentStore {
  constructor(private readonly dir: string) {}

  private folder(sessionId: string) {
    if (!idPattern.test(sessionId)) throw notFound();
    return join(this.dir, sessionId);
  }

  async save(sessionId: string, files: ParsedFile[]): Promise<FileAttachmentRef[]> {
    if (!files.length) return [];
    const folder = this.folder(sessionId);
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const saved: FileAttachmentRef[] = [];
    try {
      for (const file of files) {
        const id = randomUUID();
        await writePrivate(join(folder, `${id}.${extensions[file.mediaType]}`), file.bytes);
        const name = file.name ? { name: file.name } : {};
        saved.push(file.kind === 'image'
          ? { id, kind: 'image', mediaType: file.mediaType, size: file.bytes.length, ...name }
          : { id, kind: 'document', mediaType: file.mediaType, size: file.bytes.length, ...name });
      }
    } catch (error) {
      await this.remove(sessionId, saved.map((ref) => ref.id));
      throw error;
    }
    return saved;
  }

  async read(sessionId: string, id: string): Promise<{ mediaType: FileMediaType; bytes: Buffer }> {
    const folder = this.folder(sessionId);
    if (!idPattern.test(id)) throw notFound();
    for (const mediaType of fileMediaTypes) {
      let bytes: Buffer;
      try { bytes = await readFile(join(folder, `${id}.${extensions[mediaType]}`)); }
      catch (error) { if (isMissing(error)) continue; throw error; }
      // Stored files were checked on the way in; a file that changed since is not served as what it was.
      if (!fileMatches(bytes, mediaType)) throw notFound();
      return { mediaType, bytes };
    }
    throw notFound();
  }

  async remove(sessionId: string, ids: string[]) {
    const folder = this.folder(sessionId);
    for (const id of ids) {
      if (!idPattern.test(id)) continue;
      for (const mediaType of fileMediaTypes) await rm(join(folder, `${id}.${extensions[mediaType]}`), { force: true });
    }
  }

  /** Deletes every file of a conversation. */
  async drop(sessionId: string) {
    if (!idPattern.test(sessionId)) return;
    await rm(join(this.dir, sessionId), { recursive: true, force: true });
  }

  /** Deletes the files of conversations the service no longer knows, such as ones forgotten at a restart. */
  async prune(keep: (sessionId: string) => boolean) {
    let names: string[];
    try { names = await readdir(this.dir); } catch { return; }
    for (const name of names) if (idPattern.test(name) && !keep(name)) await rm(join(this.dir, name), { recursive: true, force: true });
  }
}

async function writePrivate(file: string, data: Buffer) {
  const temp = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    const handle = await open(temp, 'wx', 0o600);
    try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
    await atomicRename(temp, file);
  } finally { await unlink(temp).catch(() => {}); }
}
