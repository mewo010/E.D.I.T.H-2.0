"""dashboard/discovery.py — mDNS advertising so the phone finds the PC.

WHY NOT zeroconf
    The app's dependency list is deliberate and small, and mDNS for one service
    with one record set does not need a full resolver library. This is a
    minimal responder over the standard multicast group: it answers `_edith._tcp`
    with PTR, SRV, TXT and A records and ignores everything else. No dependency
    was added for it.

WHAT THE PHONE LEARNS
    host + port to connect to, and TXT records carrying `api=/api/v1`, `tls=1`
    and the certificate fingerprint. The fingerprint in TXT is a convenience for
    the discovery screen only; the QR code carries the same value and is what
    the app pins. Discovery is never trusted over pairing: a discovered address
    still has to be paired with a code shown on the PC.

TESTABILITY
    Packet building and matching are pure functions, so the record set is tested
    without opening a socket. Only `start()` touches the network.
"""
from __future__ import annotations

import socket
import struct
import threading

SERVICE = "_edith._tcp.local"
GROUP = "224.0.0.251"
PORT = 5353


def _encode_name(name: str) -> bytes:
    out = b""
    for label in str(name).rstrip(".").split("."):
        if not label:
            continue
        raw = label.encode("utf-8")[:63]
        out += bytes([len(raw)]) + raw
    return out + b"\x00"


def _rr(name: str, rtype: int, rdata: bytes, ttl: int = 120) -> bytes:
    # class IN (1), cache-flush bit set on the records that describe us.
    return (_encode_name(name) + struct.pack(">HHIH", rtype, 0x8001, ttl, len(rdata))
            + rdata)


def service_info(instance: str, host: str, port: int, addresses: list[str],
                 txt: dict[str, str]) -> dict:
    """The record set, as plain values, so a test can assert on it."""
    # A DNS label cannot contain dots: they separate labels. "E.D.I.T.H" is a
    # display name, so its dots become dashes in the wire form (the TXT record
    # still carries the real name if a client wants it).
    instance = f"{str(instance).replace('.', '-')}.{SERVICE}"
    return {
        "instance": instance,
        "host": f"{host}.local",
        "port": int(port),
        "addresses": list(addresses),
        "txt": {str(k): str(v) for k, v in txt.items()},
    }


def build_response(info: dict) -> bytes:
    """A DNS response packet for the record set in `info`."""
    instance = info["instance"]
    target = info["host"]
    txt = b"".join(bytes([len(f"{k}={v}".encode())]) + f"{k}={v}".encode()
                  for k, v in info["txt"].items())

    answers = [
        _rr(SERVICE, 12, _encode_name(instance)),                    # PTR
        _rr(instance, 33, struct.pack(">HHH", 0, 0, info["port"])     # SRV
            + _encode_name(target)),
        _rr(instance, 16, txt or b"\x00"),                            # TXT
    ]
    for address in info["addresses"]:
        try:
            answers.append(_rr(target, 1, socket.inet_aton(address)))  # A
        except OSError:
            continue

    header = struct.pack(">HHHHHH", 0, 0x8400, 0, len(answers), 0, 0)
    return header + b"".join(answers)


def _read_name(packet: bytes, offset: int) -> tuple[str, int]:
    labels: list[str] = []
    while offset < len(packet):
        length = packet[offset]
        offset += 1
        if length == 0:
            break
        if length & 0xC0:            # compression pointer — not used in queries
            offset += 1
            break
        labels.append(packet[offset:offset + length].decode("utf-8", "replace"))
        offset += length
    return ".".join(labels), offset


def query_matches(packet: bytes, service: str = SERVICE) -> bool:
    """Does this packet ask for our service (or for anything, as a probe)?"""
    if len(packet) < 12:
        return False
    _tid, flags, qdcount = struct.unpack(">HHH", packet[:6])
    if flags & 0x8000:               # a response, not a query
        return False
    if qdcount == 0:
        return True                  # a probe: answer with our records
    offset = 12
    wanted = service.lower()
    for _ in range(qdcount):
        try:
            name, offset = _read_name(packet, offset)
        except Exception:
            return False
        offset += 4
        if name.lower().rstrip(".") == wanted:
            return True
    return False


def local_addresses() -> list[str]:
    """IPv4 addresses worth advertising, best first. Never raises."""
    found: list[str] = []
    try:
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            probe.connect(("8.8.8.8", 80))
            found.append(probe.getsockname()[0])
        finally:
            probe.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            address = info[4][0]
            if not address.startswith("127.") and address not in found:
                found.append(address)
    except OSError:
        pass
    return [a for a in found if not a.startswith("127.")][:4]


class Advertiser:
    """Answers mDNS queries for `_edith._tcp` until stopped."""

    def __init__(self, port: int, txt: dict[str, str], instance: str = "E.D.I.T.H",
                 host: str = "edith", addresses: list[str] | None = None):
        self.info = service_info(instance, host, port,
                                 addresses if addresses is not None else local_addresses(),
                                 txt)
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._sock: socket.socket | None = None

    def start(self) -> None:
        if self._thread is not None:
            return
        self._thread = threading.Thread(target=self._run, daemon=True,
                                        name="mdns-advertise")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass

    def _run(self) -> None:
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM,
                                 socket.IPPROTO_UDP)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind(("", PORT))
            sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP,
                            socket.inet_aton(GROUP) + socket.inet_aton("0.0.0.0"))
            sock.settimeout(1.0)
            self._sock = sock
        except OSError as exc:
            # Port 5353 may already be owned by Avahi/Bonjour. Discovery is a
            # convenience; pairing by QR still works, so this is not fatal.
            print(f"[Discovery] mDNS unavailable: {exc}")
            return

        response = build_response(self.info)
        while not self._stop.is_set():
            try:
                packet, addr = self._sock.recvfrom(9000)
            except socket.timeout:
                continue
            except OSError:
                break
            try:
                if query_matches(packet):
                    self._sock.sendto(response, (GROUP, PORT))
            except OSError:
                continue
