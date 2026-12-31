"""Fetch the evaluation-only Silero VAD 5.1.2 model from the publisher's wheel."""
from pathlib import Path
from zipfile import ZipFile
import hashlib
import subprocess
path = Path(__file__).resolve().parent / "work"
path.mkdir(exist_ok=True)
wheel = path / "silero.whl"
url = "https://files.pythonhosted.org/packages/98/f7/5ae11d13fbb733cd3bfd7ff1c3a3902e6f55437df4b72307c1f168146268/silero_vad-5.1.2-py3-none-any.whl"
digest = "93b41953d7774b165407fda6b533c119c5803864e367d5034dc626c82cfdf661"
def valid():
    return wheel.is_file() and hashlib.sha256(wheel.read_bytes()).hexdigest() == digest
if not valid():
    cmd = ['curl','--retry','2','--connect-timeout','15','--max-time','220','-fsSL',url,'-o',str(wheel)]
    if not wheel.exists() or subprocess.run([*cmd,'-C','-']).returncode or not valid():
        subprocess.run(cmd,check=True)
if not valid():
    raise ValueError("Unexpected wheel digest")
model = ZipFile(wheel).read('silero_vad/data/silero_vad.onnx')
(path / "silero_vad.onnx").write_bytes(model)
print(hashlib.sha256(model).hexdigest(),len(model))
