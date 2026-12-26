from pathlib import Path
import base64
Path("AEON-Islands.html").write_text(Path("template.html").read_text().replace('__LOGO__',Path("AEON.svg").read_text()).replace('__WEBP__',base64.b64encode(Path('islands.webp').read_bytes()).decode()))
