import type { Message } from "./client";

const IMAGE_PART_TYPES = new Set(["image_url"]);

export function hasImage(messages: Message[]): boolean {
  return messages.some(
    (message) => Array.isArray(message.content) && message.content.some((part) => IMAGE_PART_TYPES.has(part?.type)),
  );
}
