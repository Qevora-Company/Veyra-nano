import tempfile,unittest,struct
from pathlib import Path
from scripts.package_portable import windows_x64,quality_gate
from scripts.install_browser import portable_relative
from scripts.verify_teacher_neural import safe_console_text
class PackTests(unittest.TestCase):
    def test_captured_utf8_output_is_safe_for_legacy_windows_console(self):
        self.assertEqual(safe_console_text("Veyra: \ufffd", "cp1252"), "Veyra: \\ufffd")
        self.assertEqual(safe_console_text("مرحبا", "utf-8"), "مرحبا")
    def test_browser_path_portable(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/"browser"
            binary=root/"runtime"/"chrome.exe"
            binary.parent.mkdir(parents=True)
            binary.write_bytes(b"fixture")
            self.assertEqual(portable_relative(root,binary),"runtime/chrome.exe")
            outside=Path(tmp)/"external.exe"
            outside.write_bytes(b"fixture")
            with self.assertRaises(ValueError):portable_relative(root,outside)
    def test_pe_header(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"test.exe"
            data=bytearray(256);data[:2]=b"MZ";data[0x3c:0x40]=struct.pack("<I",128);data[128:134]=b"PE\0\0\x64\x86"
            p.write_bytes(data)
            self.assertTrue(windows_x64(p))
            data[132:134]=b"\x4c\x01";p.write_bytes(data)
            self.assertFalse(windows_x64(p))
    def test_quality_gate(self):
        report={"total":100,"accuracy":0.8,"categories":{k:{"correct":8,"total":10}for k in ("reasoning","typo","context","conversation")}}
        quality_gate(report,100,0.75,10)
        report["categories"]["typo"]["correct"]=2
        with self.assertRaisesRegex(ValueError,"typo"):quality_gate(report,100,0.75,10)
if __name__=="__main__":unittest.main()
