"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.hasImage = hasImage;
const IMAGE_PART_TYPES = new Set(["image_url"]);
function hasImage(messages) {
    return messages.some((message) => Array.isArray(message.content) && message.content.some((part) => IMAGE_PART_TYPES.has(part?.type)));
}
