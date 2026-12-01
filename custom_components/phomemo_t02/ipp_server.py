"""A small IPP Everywhere / AirPrint printer. No Home Assistant imports."""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import time
import zlib
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from aiohttp import web
from PIL import Image

from . import imaging, raster
from .const import MAX_COPIES
from .ipp import Attr, Op, Request, Status, Tag, attr, encode_message, parse_request
from .protocol import PrinterStatus

_LOGGER = logging.getLogger(__name__)

PATH = "/ipp/print"
DPI = 203
MAX_REQUEST = 32 * 1024 * 1024
MAX_ACTIVE_JOBS = 5
KEPT_JOBS = 20
PAGE_GAP_ROWS = 16

FORMATS = ["image/pwg-raster", "image/urf", "image/jpeg", "image/png"]
URF_SUPPORTED = ["V1.4", "CP1", "W8", "SRGB24", f"RS{DPI}"]

# Page lengths offered to print dialogs, in hundredths of a millimetre.
PAGE_WIDTH = 4800
PAGE_LENGTHS = (3000, 4800, 8000, 10000, 15000, 20000)
DEFAULT_LENGTH = 8000
LENGTH_RANGE = (1000, 100000)

# job-state values
PENDING, PROCESSING, CANCELED, ABORTED, COMPLETED = 3, 5, 7, 8, 9


@dataclass
class Job:
    id: int
    name: str
    user: str
    copies: int
    created: float
    state: int = PENDING
    reason: str = "job-incoming"
    message: str = ""
    task: asyncio.Task | None = None

    @property
    def done(self) -> bool:
        return self.state >= CANCELED


def media_name(length: int) -> str:
    size = f"48x{length / 100:g}"
    return f"om_t02-{size}mm_{size}mm"


def _media_col(length) -> list[Attr]:
    length_tag = Tag.RANGE if isinstance(length, tuple) else Tag.INTEGER
    size = [
        attr(Tag.INTEGER, "x-dimension", PAGE_WIDTH),
        attr(length_tag, "y-dimension", length),
    ]
    margins = [
        attr(Tag.INTEGER, f"media-{side}-margin", 0)
        for side in ("bottom", "left", "right", "top")
    ]
    return [attr(Tag.BEGIN_COLLECTION, "media-size", size), *margins]


def decode_document(data: bytes) -> list[Image.Image]:
    """Return the pages of a document, identified by its content."""
    if data.startswith(raster.PWG_MAGIC):
        return raster.decode_pwg(data)
    if data.startswith(raster.URF_MAGIC):
        return raster.decode_urf(data)
    if data.startswith((b"\xff\xd8\xff", b"\x89PNG")):
        return [imaging.load_image(data)]
    raise ValueError("unsupported document format")


def render_document(data: bytes) -> Image.Image:
    """Decode a document into one printable strip, with blank paper trimmed."""
    pages = [imaging.prepare(page, trim=True) for page in decode_document(data)]
    height = sum(p.height for p in pages) + PAGE_GAP_ROWS * (len(pages) - 1)
    if height > imaging.MAX_ROWS:
        raise ValueError("document would be more than a metre long")
    strip = Image.new("1", (pages[0].width, height), 1)
    top = 0
    for page in pages:
        strip.paste(page, (0, top))
        top += page.height + PAGE_GAP_ROWS
    return strip


def _decompress(data: bytes, method: str) -> bytes:
    if method == "none":
        return data
    wbits = 31 if method == "gzip" else -15
    engine = zlib.decompressobj(wbits)
    out = engine.decompress(data, MAX_REQUEST * 4)
    if engine.unconsumed_tail or not engine.eof:
        raise ValueError("compressed document is truncated or too large")
    return out


class IppPrinter:
    """Serves one printer over IPP."""

    def __init__(
        self,
        *,
        name: str,
        uuid: str,
        print_strip: Callable[[Image.Image, int], Awaitable[None]],
        get_status: Callable[[], PrinterStatus],
    ) -> None:
        self.name = name
        self.uuid = uuid
        self._print_strip = print_strip
        self._get_status = get_status
        self._started = time.monotonic()
        self._jobs: dict[int, Job] = {}
        self._next_id = 1
        self._runner: web.AppRunner | None = None
        self.port: int | None = None

    # -- server -----------------------------------------------------------

    async def start(self, port: int, host: str | None = None) -> None:
        app = web.Application(client_max_size=MAX_REQUEST)
        app.router.add_post("/{tail:.*}", self._handle_post)
        app.router.add_get("/{tail:.*}", self._handle_get)
        self._runner = web.AppRunner(app, access_log=None, shutdown_timeout=5)
        await self._runner.setup()
        try:
            site = web.TCPSite(self._runner, host, port)
            await site.start()
        except OSError:
            await self.stop()
            raise
        self.port = self._runner.addresses[0][1]

    async def stop(self) -> None:
        tasks = [j.task for j in self._jobs.values() if j.task and not j.task.done()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        if self._runner:
            await self._runner.cleanup()
            self._runner = None

    @staticmethod
    def _is_local(remote: str | None) -> bool:
        try:
            address = ipaddress.ip_address((remote or "").split("%")[0])
        except ValueError:
            return False
        return address.is_private or address.is_loopback or address.is_link_local

    async def _handle_get(self, request: web.Request) -> web.Response:
        return web.Response(text=f"{self.name}: IPP printer at {PATH}\n")

    async def _handle_post(self, request: web.Request) -> web.Response:
        if not self._is_local(request.remote):
            raise web.HTTPForbidden
        # Requiring this type stops web pages from posting jobs cross-origin.
        if request.content_type != "application/ipp":
            raise web.HTTPUnsupportedMediaType
        body = await request.read()
        try:
            message = parse_request(body)
        except ValueError as err:
            raise web.HTTPBadRequest(text=str(err)) from err
        host = request.headers.get("Host", f"localhost:{self.port}")
        reply = await self.handle(message, f"ipp://{host}{PATH}")
        return web.Response(body=reply, content_type="application/ipp")

    # -- operations -------------------------------------------------------

    async def handle(self, request: Request, uri: str) -> bytes:
        """Answer one IPP request."""
        if request.version[0] not in (1, 2):
            return self._reply(request, Status.VERSION_NOT_SUPPORTED)
        handlers = {
            Op.GET_PRINTER_ATTRIBUTES: self._get_printer_attributes,
            Op.VALIDATE_JOB: self._validate_job,
            Op.PRINT_JOB: self._print_job,
            Op.CREATE_JOB: self._create_job,
            Op.SEND_DOCUMENT: self._send_document,
            Op.CLOSE_JOB: self._close_job,
            Op.CANCEL_JOB: self._cancel_job,
            Op.CANCEL_MY_JOBS: self._cancel_my_jobs,
            Op.GET_JOB_ATTRIBUTES: self._get_job_attributes,
            Op.GET_JOBS: self._get_jobs,
        }
        handler = handlers.get(request.operation)
        if handler is None:
            return self._reply(request, Status.OPERATION_NOT_SUPPORTED)
        return handler(request, uri)

    def _reply(
        self,
        request: Request,
        status: Status = Status.OK,
        groups: list | None = None,
        message: str | None = None,
    ) -> bytes:
        operation = [
            attr(Tag.CHARSET, "attributes-charset", "utf-8"),
            attr(Tag.LANGUAGE, "attributes-natural-language", "en"),
        ]
        if message:
            operation.append(attr(Tag.TEXT, "status-message", message))
        version = request.version if request.version[0] in (1, 2) else (2, 0)
        return encode_message(
            version,
            status,
            request.request_id,
            [(Tag.OPERATION, operation), *(groups or [])],
        )

    def _check_format(self, request: Request) -> bytes | None:
        wanted = request.first("document-format", "application/octet-stream")
        if wanted not in (*FORMATS, "application/octet-stream"):
            return self._reply(request, Status.FORMAT_NOT_SUPPORTED)
        if request.first("compression", "none") not in ("none", "gzip", "deflate"):
            return self._reply(request, Status.COMPRESSION_NOT_SUPPORTED)
        return None

    def _validate_job(self, request: Request, uri: str) -> bytes:
        return self._check_format(request) or self._reply(request)

    def _new_job(self, request: Request) -> Job | None:
        if sum(not j.done for j in self._jobs.values()) >= MAX_ACTIVE_JOBS:
            return None
        copies = request.first("copies", 1)
        job = Job(
            id=self._next_id,
            name=str(request.first("job-name", "Untitled")),
            user=str(request.first("requesting-user-name", "anonymous")),
            copies=max(1, min(MAX_COPIES, copies if isinstance(copies, int) else 1)),
            created=time.monotonic(),
        )
        self._next_id += 1
        self._jobs[job.id] = job
        finished = [j.id for j in self._jobs.values() if j.done]
        for job_id in finished[: max(0, len(self._jobs) - KEPT_JOBS)]:
            del self._jobs[job_id]
        return job

    def _print_job(self, request: Request, uri: str) -> bytes:
        if error := self._check_format(request):
            return error
        if not request.document:
            return self._reply(request, Status.BAD_REQUEST, message="no document")
        if (job := self._new_job(request)) is None:
            return self._reply(request, Status.BUSY)
        self._submit(job, request)
        return self._job_reply(request, job, uri)

    def _create_job(self, request: Request, uri: str) -> bytes:
        self._expire_incoming()
        if (job := self._new_job(request)) is None:
            return self._reply(request, Status.BUSY)
        return self._job_reply(request, job, uri)

    def _expire_incoming(self) -> None:
        """Abort jobs whose document never arrived."""
        for job in self._jobs.values():
            if job.state == PENDING and job.task is None:
                if time.monotonic() - job.created > 60:
                    job.state, job.reason = ABORTED, "aborted-by-system"

    def _send_document(self, request: Request, uri: str) -> bytes:
        if (job := self._find_job(request)) is None:
            return self._reply(request, Status.NOT_FOUND)
        if not request.document:
            if job.task is None and not job.done and request.first("last-document"):
                job.state, job.reason = ABORTED, "aborted-by-system"
                job.message = "no document received"
            return self._job_reply(request, job, uri)
        if job.done or job.task is not None:
            return self._reply(
                request,
                Status.NOT_POSSIBLE,
                message="only one document per job is supported",
            )
        if error := self._check_format(request):
            return error
        self._submit(job, request)
        return self._job_reply(request, job, uri)

    def _close_job(self, request: Request, uri: str) -> bytes:
        if (job := self._find_job(request)) is None:
            return self._reply(request, Status.NOT_FOUND)
        if job.task is None and not job.done:
            job.state, job.reason = ABORTED, "aborted-by-system"
        return self._reply(request)

    def _submit(self, job: Job, request: Request) -> None:
        job.reason = "job-queued"
        method = request.first("compression", "none")
        job.task = asyncio.create_task(self._run(job, request.document, method))

    async def _run(self, job: Job, data: bytes, compression: str) -> None:
        loop = asyncio.get_running_loop()
        try:
            strip = await loop.run_in_executor(
                None, lambda: render_document(_decompress(data, compression))
            )
            if job.state == CANCELED:
                return
            job.state, job.reason = PROCESSING, "job-printing"
            await self._print_strip(strip, job.copies)
        except asyncio.CancelledError:
            job.state, job.reason = CANCELED, "job-canceled-by-user"
            raise
        except Exception as err:  # the job must always reach a final state
            _LOGGER.warning("Print job %s failed: %s", job.id, err)
            job.state, job.reason = ABORTED, "aborted-by-system"
            job.message = str(err)
        else:
            job.state, job.reason = COMPLETED, "job-completed-successfully"

    def _find_job(self, request: Request) -> Job | None:
        job_id = request.first("job-id")
        if job_id is None:
            tail = str(request.first("job-uri", "")).rsplit("/", 1)[-1]
            job_id = int(tail) if tail.isdigit() else None
        return self._jobs.get(job_id)

    def _cancel(self, job: Job) -> None:
        job.state, job.reason = CANCELED, "job-canceled-by-user"
        if job.task:
            job.task.cancel()

    def _cancel_job(self, request: Request, uri: str) -> bytes:
        if (job := self._find_job(request)) is None:
            return self._reply(request, Status.NOT_FOUND)
        if job.done:
            return self._reply(request, Status.NOT_POSSIBLE)
        self._cancel(job)
        return self._reply(request)

    def _cancel_my_jobs(self, request: Request, uri: str) -> bytes:
        user = request.first("requesting-user-name", "anonymous")
        for job in self._jobs.values():
            if not job.done and job.user == user:
                self._cancel(job)
        return self._reply(request)

    # -- attributes -------------------------------------------------------

    def _uptime(self, moment: float | None = None) -> int:
        return int((moment or time.monotonic()) - self._started) + 1

    def _job_attributes(self, job: Job, uri: str) -> list[Attr]:
        return [
            attr(Tag.INTEGER, "job-id", job.id),
            attr(Tag.URI, "job-uri", f"{uri}/{job.id}"),
            attr(Tag.URI, "job-printer-uri", uri),
            attr(Tag.NAME, "job-name", job.name),
            attr(Tag.NAME, "job-originating-user-name", job.user),
            attr(Tag.ENUM, "job-state", job.state),
            attr(Tag.KEYWORD, "job-state-reasons", job.reason),
            attr(Tag.TEXT, "job-state-message", job.message),
            attr(Tag.INTEGER, "time-at-creation", self._uptime(job.created)),
            attr(Tag.INTEGER, "job-printer-up-time", self._uptime()),
        ]

    def _job_reply(self, request: Request, job: Job, uri: str) -> bytes:
        return self._reply(
            request, groups=[(Tag.JOB, self._job_attributes(job, uri))]
        )

    def _get_job_attributes(self, request: Request, uri: str) -> bytes:
        if (job := self._find_job(request)) is None:
            return self._reply(request, Status.NOT_FOUND)
        return self._job_reply(request, job, uri)

    def _get_jobs(self, request: Request, uri: str) -> bytes:
        self._expire_incoming()
        completed = request.first("which-jobs", "not-completed") == "completed"
        jobs = [j for j in self._jobs.values() if j.done == completed]
        if request.first("my-jobs"):
            user = request.first("requesting-user-name", "anonymous")
            jobs = [j for j in jobs if j.user == user]
        if completed:
            jobs.reverse()
        limit = request.first("limit")
        if isinstance(limit, int) and limit > 0:
            jobs = jobs[:limit]
        groups = [(Tag.JOB, self._job_attributes(j, uri)) for j in jobs]
        return self._reply(request, groups=groups)

    def _get_printer_attributes(self, request: Request, uri: str) -> bytes:
        attributes = self.printer_attributes(uri)
        wanted = set(request.attributes.get("requested-attributes", []))
        groups = {"all", "printer-description", "job-template", "media-col-database"}
        if wanted and not wanted & groups:
            attributes = [a for a in attributes if a.name in wanted]
        return self._reply(request, groups=[(Tag.PRINTER, attributes)])

    def _state(self) -> tuple[int, list[str]]:
        status = self._get_status()
        reasons = []
        if status.paper_out:
            reasons.append("media-empty-warning")
        if status.lid_open:
            reasons.append("cover-open-warning")
        busy = any(j.state == PROCESSING for j in self._jobs.values())
        # Problems are warnings: the status may be stale, so keep taking jobs.
        return (4 if busy else 3), reasons or ["none"]

    def printer_attributes(self, uri: str) -> list[Attr]:
        k, i, e = Tag.KEYWORD, Tag.INTEGER, Tag.ENUM
        col = Tag.BEGIN_COLLECTION
        state, reasons = self._state()
        sizes = [media_name(length) for length in PAGE_LENGTHS]
        custom = [
            f"custom_{edge}_48x{value / 100:g}mm"
            for edge, value in zip(("min", "max"), LENGTH_RANGE)
        ]
        size_cols = [
            [attr(i, "x-dimension", PAGE_WIDTH), attr(i, "y-dimension", length)]
            for length in PAGE_LENGTHS
        ]
        size_cols.append(
            [
                attr(i, "x-dimension", PAGE_WIDTH),
                attr(Tag.RANGE, "y-dimension", LENGTH_RANGE),
            ]
        )
        default_col = _media_col(DEFAULT_LENGTH)
        active = sum(not j.done for j in self._jobs.values())
        operations = [
            Op.PRINT_JOB,
            Op.VALIDATE_JOB,
            Op.CREATE_JOB,
            Op.SEND_DOCUMENT,
            Op.CANCEL_JOB,
            Op.GET_JOB_ATTRIBUTES,
            Op.GET_JOBS,
            Op.GET_PRINTER_ATTRIBUTES,
            Op.CANCEL_MY_JOBS,
            Op.CLOSE_JOB,
        ]
        margins = [
            attr(i, f"media-{side}-margin-supported", 0)
            for side in ("bottom", "left", "right", "top")
        ]
        return [
            attr(Tag.URI, "printer-uri-supported", uri),
            attr(k, "uri-security-supported", "none"),
            attr(k, "uri-authentication-supported", "none"),
            attr(Tag.NAME, "printer-name", self.name),
            attr(Tag.TEXT, "printer-info", self.name),
            attr(Tag.TEXT, "printer-location", "Home Assistant"),
            attr(Tag.TEXT, "printer-make-and-model", "Phomemo T02"),
            attr(
                Tag.TEXT,
                "printer-device-id",
                "MFG:Phomemo;MDL:T02;CMD:PWGRaster,URF,JPEG;",
            ),
            attr(Tag.URI, "printer-uuid", f"urn:uuid:{self.uuid}"),
            attr(Tag.URI, "printer-more-info", uri.replace("ipp://", "http://", 1)),
            attr(e, "printer-state", state),
            attr(k, "printer-state-reasons", *reasons),
            attr(Tag.BOOLEAN, "printer-is-accepting-jobs", True),
            attr(i, "queued-job-count", active),
            attr(i, "printer-up-time", self._uptime()),
            attr(k, "ipp-versions-supported", "1.1", "2.0"),
            attr(k, "ipp-features-supported", "ipp-everywhere"),
            attr(e, "operations-supported", *operations),
            attr(Tag.CHARSET, "charset-configured", "utf-8"),
            attr(Tag.CHARSET, "charset-supported", "utf-8"),
            attr(Tag.LANGUAGE, "natural-language-configured", "en"),
            attr(Tag.LANGUAGE, "generated-natural-language-supported", "en"),
            attr(Tag.MIME, "document-format-default", "application/octet-stream"),
            attr(
                Tag.MIME,
                "document-format-supported",
                "application/octet-stream",
                *FORMATS,
            ),
            attr(k, "compression-supported", "none", "gzip", "deflate"),
            attr(k, "pdl-override-supported", "attempted"),
            attr(Tag.BOOLEAN, "multiple-document-jobs-supported", False),
            attr(i, "multiple-operation-time-out", 60),
            attr(k, "multiple-operation-time-out-action", "abort-job"),
            attr(Tag.BOOLEAN, "color-supported", False),
            attr(k, "print-color-mode-default", "monochrome"),
            attr(k, "print-color-mode-supported", "auto", "monochrome"),
            attr(k, "print-content-optimize-default", "auto"),
            attr(k, "print-content-optimize-supported", "auto"),
            attr(k, "print-rendering-intent-default", "auto"),
            attr(k, "print-rendering-intent-supported", "auto"),
            attr(e, "print-quality-default", 4),
            attr(e, "print-quality-supported", 4),
            attr(k, "print-scaling-default", "auto"),
            attr(k, "print-scaling-supported", "auto", "fit"),
            attr(k, "sides-default", "one-sided"),
            attr(k, "sides-supported", "one-sided"),
            attr(i, "copies-default", 1),
            attr(Tag.RANGE, "copies-supported", (1, MAX_COPIES)),
            attr(e, "finishings-default", 3),
            attr(e, "finishings-supported", 3),
            attr(e, "orientation-requested-default", 3),
            attr(e, "orientation-requested-supported", 3),
            attr(k, "output-bin-default", "face-up"),
            attr(k, "output-bin-supported", "face-up"),
            attr(Tag.RESOLUTION, "printer-resolution-default", (DPI, DPI)),
            attr(Tag.RESOLUTION, "printer-resolution-supported", (DPI, DPI)),
            attr(
                Tag.RESOLUTION, "pwg-raster-document-resolution-supported", (DPI, DPI)
            ),
            attr(k, "pwg-raster-document-type-supported", "sgray_8", "black_1"),
            attr(k, "pwg-raster-document-sheet-back", "normal"),
            attr(k, "urf-supported", *URF_SUPPORTED),
            attr(k, "media-default", media_name(DEFAULT_LENGTH)),
            attr(k, "media-supported", *sizes, *custom),
            attr(k, "media-ready", media_name(DEFAULT_LENGTH)),
            attr(
                k,
                "media-col-supported",
                "media-size",
                "media-bottom-margin",
                "media-left-margin",
                "media-right-margin",
                "media-top-margin",
            ),
            attr(col, "media-col-default", default_col),
            attr(col, "media-col-ready", default_col),
            attr(col, "media-col-database", *[_media_col(n) for n in PAGE_LENGTHS]),
            attr(col, "media-size-supported", *size_cols),
            *margins,
            attr(k, "which-jobs-supported", "completed", "not-completed"),
            attr(
                k,
                "job-creation-attributes-supported",
                "copies",
                "media",
                "media-col",
                "print-color-mode",
                "sides",
            ),
        ]


def txt_record(name: str, uuid: str) -> dict[str, str]:
    """DNS-SD TXT record for AirPrint and IPP Everywhere discovery."""
    return {
        "txtvers": "1",
        "qtotal": "1",
        "rp": PATH.lstrip("/"),
        "ty": "Phomemo T02",
        "product": "(Phomemo T02)",
        "note": "Home Assistant",
        "pdl": ",".join(FORMATS),
        "URF": ",".join(URF_SUPPORTED),
        "UUID": uuid,
        "Color": "F",
        "Duplex": "F",
        "priority": "50",
    }
