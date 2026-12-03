/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { createHash } from 'crypto';
import {
  AtifAudioMediaTypeSchema,
  AtifImageMediaTypeSchema,
  type AtifAudioMediaType,
  type AtifContentPart,
  type AtifImageMediaType,
  type MediaPart,
} from '../../types/index.js';

/**
 * An inline media asset externalized from a `data:` URL during ATIF export.
 */
export interface AtifMediaFile {
  /** Relative path referenced in the ATIF document (e.g. `images/<sha256>.png`). */
  path: string;
  /** Canonical ATIF MIME type (e.g. `image/png`, `audio/mpeg`). */
  mediaType: AtifImageMediaType | AtifAudioMediaType;
  /** Decoded binary bytes of the media file. */
  data: Uint8Array;
}

type ClassifiedMedia =
  | { kind: 'image'; mediaType: AtifImageMediaType; ext: string }
  | { kind: 'audio'; mediaType: AtifAudioMediaType; ext: string };

const IMAGE_EXTENSIONS: Readonly<Record<AtifImageMediaType, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

const AUDIO_EXTENSIONS: Readonly<Record<AtifAudioMediaType, string>> = {
  'audio/wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/webm': 'webm',
  'audio/aiff': 'aiff',
};

const EXTENSION_TO_MIME: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  webm: 'audio/webm',
  aiff: 'audio/aiff',
  aif: 'audio/aiff',
};

const IMAGE_MIME_ALIASES: Readonly<Record<string, AtifImageMediaType>> = {
  'image/jpg': 'image/jpeg',
};

const AUDIO_MIME_ALIASES: Readonly<Record<string, AtifAudioMediaType>> = {
  'audio/mp3': 'audio/mpeg',
  'audio/mpga': 'audio/mpeg',
  'audio/x-mpeg': 'audio/mpeg',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/vnd.wave': 'audio/wav',
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-aac': 'audio/aac',
  'audio/x-flac': 'audio/flac',
  'audio/x-aiff': 'audio/aiff',
};

function classifyMediaType(rawMime?: string): ClassifiedMedia | undefined {
  if (!rawMime) return undefined;
  const baseMime = rawMime.split(';')[0].trim().toLowerCase();
  const normalizedImage = IMAGE_MIME_ALIASES[baseMime] ?? baseMime;
  const imgParsed = AtifImageMediaTypeSchema.safeParse(normalizedImage);
  if (imgParsed.success) {
    return {
      kind: 'image',
      mediaType: imgParsed.data,
      ext: IMAGE_EXTENSIONS[imgParsed.data],
    };
  }
  const normalizedAudio = AUDIO_MIME_ALIASES[baseMime] ?? baseMime;
  const audioParsed = AtifAudioMediaTypeSchema.safeParse(normalizedAudio);
  if (audioParsed.success) {
    return {
      kind: 'audio',
      mediaType: audioParsed.data,
      ext: AUDIO_EXTENSIONS[audioParsed.data],
    };
  }
  return undefined;
}

function inferMimeFromUrlExtension(url: string): string | undefined {
  const withoutQueryOrHash = url.split(/[?#]/, 1)[0];
  const lastDot = withoutQueryOrHash.lastIndexOf('.');
  if (lastDot < 0) return undefined;
  const ext = withoutQueryOrHash.slice(lastDot + 1).toLowerCase();
  return EXTENSION_TO_MIME[ext];
}

interface ParsedDataUrl {
  mediaType?: string;
  data: Uint8Array;
}

function parseDataUrl(url: string): ParsedDataUrl | undefined {
  if (!url.startsWith('data:')) return undefined;
  const commaIdx = url.indexOf(',');
  if (commaIdx < 0) return undefined;

  const header = url.slice(5, commaIdx);
  const payload = url.slice(commaIdx + 1);
  const tokens = header
    .split(';')
    .map((t) => t.trim())
    .filter(Boolean);
  const mediaType = tokens[0]?.includes('/') ? tokens[0] : undefined;
  const isBase64 = tokens.some((t) => t.toLowerCase() === 'base64');

  if (isBase64) {
    const cleaned = payload.replace(/\s+/g, '');
    if (
      cleaned.length === 0 ||
      cleaned.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)
    ) {
      return undefined;
    }
    const buf = Buffer.from(cleaned, 'base64');
    if (buf.length === 0) return undefined;
    return { mediaType, data: new Uint8Array(buf) };
  }

  try {
    const decoded = decodeURIComponent(payload);
    if (decoded.length === 0) return undefined;
    return { mediaType, data: new Uint8Array(Buffer.from(decoded, 'utf-8')) };
  } catch {
    return undefined;
  }
}

function extractDataUrlMime(url: string): string | undefined {
  if (!url.startsWith('data:')) return undefined;
  const commaIdx = url.indexOf(',');
  if (commaIdx < 0) return undefined;
  const firstToken = url.slice(5, commaIdx).split(';', 1)[0].trim();
  return firstToken.includes('/') ? firstToken : undefined;
}

/**
 * Collects and deduplicates externalized inline `data:` media files across a
 * trajectory and its embedded subagents.
 */
export class AtifMediaCollector {
  private readonly filesByPath = new Map<string, AtifMediaFile>();

  /**
   * Converts a Genkit `MediaPart` into an ATIF `image` or `audio` content part.
   * Returns `undefined` when the media type is unsupported by ATIF v1.8 or a
   * `data:` URL cannot be decoded when externalization is enabled.
   */
  convertMediaPart(
    part: MediaPart,
    externalizeMedia: boolean
  ): AtifContentPart | undefined {
    const { url, contentType } = part.media;
    const isDataUrl = url.startsWith('data:');
    const rawMime =
      contentType ||
      (isDataUrl ? extractDataUrlMime(url) : inferMimeFromUrlExtension(url));
    const classified = classifyMediaType(rawMime);
    if (!classified) return undefined;

    let resolvedPath = url;
    if (isDataUrl && externalizeMedia) {
      const parsed = parseDataUrl(url);
      if (!parsed) return undefined;
      const digest = createHash('sha256').update(parsed.data).digest('hex');
      const dir = classified.kind === 'image' ? 'images' : 'audio';
      resolvedPath = `${dir}/${digest}.${classified.ext}`;
      if (!this.filesByPath.has(resolvedPath)) {
        this.filesByPath.set(resolvedPath, {
          path: resolvedPath,
          mediaType: classified.mediaType,
          data: parsed.data,
        });
      }
    }

    if (classified.kind === 'image') {
      return {
        type: 'image',
        source: {
          media_type: classified.mediaType,
          path: resolvedPath,
        },
      };
    }
    return {
      type: 'audio',
      source: {
        media_type: classified.mediaType,
        path: resolvedPath,
      },
    };
  }

  /** Returns all deduplicated media files collected so far. */
  getFiles(): AtifMediaFile[] {
    return Array.from(this.filesByPath.values());
  }
}
