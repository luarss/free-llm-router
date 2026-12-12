from collections.abc import Mapping

IMAGE_PART_TYPES = frozenset({"image_url"})


def _is_image_part(part):
    return isinstance(part, Mapping) and part.get("type") in IMAGE_PART_TYPES


def _content_parts(message):
    content = message.get("content") if isinstance(message, Mapping) else None
    return content if isinstance(content, (list, tuple)) else ()


def has_image(messages):
    return any(_is_image_part(part) for message in messages for part in _content_parts(message))
