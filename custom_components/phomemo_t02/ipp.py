"""Just enough of the IPP encoding (RFC 8010). No Home Assistant imports."""

from __future__ import annotations

import struct
from dataclasses import dataclass, field
from enum import IntEnum


class Tag(IntEnum):
    OPERATION = 0x01
    JOB = 0x02
    END = 0x03
    PRINTER = 0x04
    UNSUPPORTED = 0x05
    NO_VALUE = 0x13
    INTEGER = 0x21
    BOOLEAN = 0x22
    ENUM = 0x23
    OCTETS = 0x30
    DATETIME = 0x31
    RESOLUTION = 0x32
    RANGE = 0x33
    BEGIN_COLLECTION = 0x34
    END_COLLECTION = 0x37
    TEXT = 0x41
    NAME = 0x42
    KEYWORD = 0x44
    URI = 0x45
    URI_SCHEME = 0x46
    CHARSET = 0x47
    LANGUAGE = 0x48
    MIME = 0x49
    MEMBER_NAME = 0x4A


class Op(IntEnum):
    PRINT_JOB = 0x0002
    VALIDATE_JOB = 0x0004
    CREATE_JOB = 0x0005
    SEND_DOCUMENT = 0x0006
    CANCEL_JOB = 0x0008
    GET_JOB_ATTRIBUTES = 0x0009
    GET_JOBS = 0x000A
    GET_PRINTER_ATTRIBUTES = 0x000B
    CANCEL_MY_JOBS = 0x0039
    CLOSE_JOB = 0x003B


class Status(IntEnum):
    OK = 0x0000
    BAD_REQUEST = 0x0400
    NOT_POSSIBLE = 0x0404
    NOT_FOUND = 0x0406
    TOO_LARGE = 0x0408
    FORMAT_NOT_SUPPORTED = 0x040A
    COMPRESSION_NOT_SUPPORTED = 0x040F
    OPERATION_NOT_SUPPORTED = 0x0501
    VERSION_NOT_SUPPORTED = 0x0503
    BUSY = 0x0507


@dataclass
class Attr:
    """An attribute. Collection values are lists of Attr."""

    tag: Tag
    name: str
    values: list


@dataclass
class Request:
    version: tuple[int, int]
    operation: int
    request_id: int
    attributes: dict[str, list] = field(default_factory=dict)
    document: bytes = b""

    def first(self, name: str, default=None):
        values = self.attributes.get(name)
        return values[0] if values else default


def attr(tag: Tag, name: str, *values) -> Attr:
    return Attr(tag, name, list(values))


def _item(tag: int, name: bytes, value: bytes) -> bytes:
    return (
        struct.pack(">BH", tag, len(name))
        + name
        + struct.pack(">H", len(value))
        + value
    )


def _value(tag: Tag, value) -> bytes:
    if tag in (Tag.INTEGER, Tag.ENUM):
        return struct.pack(">i", value)
    if tag == Tag.BOOLEAN:
        return bytes([bool(value)])
    if tag == Tag.RANGE:
        return struct.pack(">ii", *value)
    if tag == Tag.RESOLUTION:
        return struct.pack(">iiB", value[0], value[1], 3)  # dots per inch
    if tag == Tag.NO_VALUE:
        return b""
    if isinstance(value, bytes):
        return value
    return str(value).encode()


def _encode_attr(attribute: Attr, member: bool = False) -> bytes:
    out = bytearray()
    if member:
        out += _item(Tag.MEMBER_NAME, b"", attribute.name.encode())
    for index, value in enumerate(attribute.values):
        name = b"" if member or index else attribute.name.encode()
        if attribute.tag == Tag.BEGIN_COLLECTION:
            out += _item(Tag.BEGIN_COLLECTION, name, b"")
            for child in value:
                out += _encode_attr(child, member=True)
            out += _item(Tag.END_COLLECTION, b"", b"")
        else:
            out += _item(attribute.tag, name, _value(attribute.tag, value))
    return bytes(out)


def encode_message(
    version: tuple[int, int],
    code: int,
    request_id: int,
    groups: list[tuple[Tag, list[Attr]]],
) -> bytes:
    """Encode a request or response."""
    out = bytearray(struct.pack(">BBHI", *version, code, request_id))
    for tag, attributes in groups:
        out.append(tag)
        for attribute in attributes:
            out += _encode_attr(attribute)
    out.append(Tag.END)
    return bytes(out)


def parse_request(data: bytes) -> Request:
    """Parse a request. Collection contents are skipped: we do not use them."""
    if len(data) < 9:
        raise ValueError("short IPP message")
    major, minor, operation, request_id = struct.unpack_from(">BBHI", data)
    request = Request((major, minor), operation, request_id)
    pos, depth, name = 8, 0, None
    while pos < len(data):
        tag = data[pos]
        pos += 1
        if tag == Tag.END:
            request.document = data[pos:]
            return request
        if tag < 0x10:
            name = None
            continue
        fields = []
        for _ in range(2):
            if pos + 2 > len(data):
                raise ValueError("truncated IPP attribute")
            length = struct.unpack_from(">H", data, pos)[0]
            pos += 2
            if pos + length > len(data):
                raise ValueError("truncated IPP attribute")
            fields.append(data[pos : pos + length])
            pos += length
        raw_name, raw = fields
        if depth:
            depth += (tag == Tag.BEGIN_COLLECTION) - (tag == Tag.END_COLLECTION)
            continue
        if raw_name:
            name = raw_name.decode(errors="replace")
            request.attributes[name] = []
        if tag == Tag.BEGIN_COLLECTION:
            depth = 1
            continue
        if name is None:
            raise ValueError("IPP value without a name")
        if tag in (Tag.INTEGER, Tag.ENUM) and len(raw) == 4:
            value = struct.unpack(">i", raw)[0]
        elif tag == Tag.BOOLEAN and len(raw) == 1:
            value = bool(raw[0])
        elif 0x40 <= tag < 0x4B:
            value = raw.decode(errors="replace")
        else:
            value = raw
        request.attributes[name].append(value)
    raise ValueError("IPP message has no end tag")
