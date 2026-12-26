import tempfile,unittest,struct
from pathlib import Path
from scripts.package_portable import windows_x64,quality_gate
class PackTests(unittest.TestCase):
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
