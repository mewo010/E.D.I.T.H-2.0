"""mDNS advertising: record contents and query matching, without a socket."""
from __future__ import annotations

import struct

from dashboard import discovery


def _query(name: str) -> bytes:
    question = discovery._encode_name(name) + struct.pack(">HH", 12, 1)
    return struct.pack(">HHHHHH", 0, 0, 1, 0, 0, 0) + question


def test_response_carries_service_port_and_txt():
    info = discovery.service_info("E.D.I.T.H", "edith", 8001, ["192.168.1.5"],
                                  {"api": "/api/v1", "tls": "1",
                                   "fp": "AA:BB:CC"})
    packet = discovery.build_response(info)
    assert b"_edith" in packet
    assert b"E-D-I-T-H" in packet
    assert struct.pack(">H", 8001) in packet
    assert b"api=/api/v1" in packet
    assert b"fp=AA:BB:CC" in packet
    assert b"\xc0\xa8\x01\x05" in packet          # 192.168.1.5 as A record


def test_query_for_our_service_matches():
    assert discovery.query_matches(_query(discovery.SERVICE))
    assert discovery.query_matches(_query(discovery.SERVICE.upper()))


def test_unrelated_query_does_not_match():
    assert not discovery.query_matches(_query("_http._tcp.local"))


def test_response_packet_is_not_treated_as_a_query():
    info = discovery.service_info("X", "host", 1, [], {})
    assert not discovery.query_matches(discovery.build_response(info))


def test_garbage_is_ignored():
    assert not discovery.query_matches(b"")
    assert not discovery.query_matches(b"\x00" * 5)


def test_service_info_normalises_types():
    info = discovery.service_info("A", "b", "1234", [], {"port": 1})
    assert info["port"] == 1234
    assert info["txt"] == {"port": "1"}
    assert info["instance"].endswith(discovery.SERVICE)
