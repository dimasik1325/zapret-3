"""Inspect the produced EXE without pretending to run Windows or a VPN tunnel."""
import hashlib
import pathlib
import struct
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]


class BinaryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = (ROOT / "release/LocalVPN-SSTP.exe").read_bytes()
        cls.pe = struct.unpack_from("<I", cls.data, 0x3C)[0]
        cls.optional = cls.pe + 24

    def test_pe_x64(self):
        self.assertEqual(self.data[:2], b"MZ")
        self.assertEqual(self.data[self.pe:self.pe + 4], b"PE\0\0")
        self.assertEqual(struct.unpack_from("<H", self.data, self.pe + 4)[0], 0x8664)
        self.assertEqual(struct.unpack_from("<H", self.data, self.optional)[0], 0x20B)

    def test_gui_not_console(self):
        self.assertEqual(struct.unpack_from("<H", self.data, self.optional + 68)[0], 2)

    def test_aslr_dep(self):
        flags = struct.unpack_from("<H", self.data, self.optional + 70)[0]
        self.assertEqual(flags & 0x160, 0x160)

    def test_no_elevation_manifest(self):
        self.assertIn(b'level="asInvoker"', self.data)
        self.assertIn(b"Microsoft.Windows.Common-Controls", self.data)

    def test_native_ras_no_external_engine(self):
        self.assertIn(b"RASAPI32.dll", self.data)
        for function in (b"RasDialW", b"RasHangUpW", b"RasSetEntryPropertiesW", b"RasGetConnectStatusW"):
            self.assertIn(function, self.data)
        for engine in ("openvpn", "wintun", "wireguard", "CreateProcessW"):
            self.assertNotIn(engine.lower().encode(), self.data.lower())
            self.assertNotIn(engine.lower().encode("utf-16le"), self.data.lower())

    def test_sha256(self):
        expected = (ROOT / "release/SHA256SUMS.txt").read_text().split()[0]
        self.assertEqual(hashlib.sha256(self.data).hexdigest(), expected)


if __name__ == "__main__":
    unittest.main()
