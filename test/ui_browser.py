"""The one way these tests open a browser: the slim build without a window, with everything drawn by the processor.

A full Chrome starts a service that uses the graphics card by itself, whatever it is told, and has made a computer
restart in the middle of a test. So this never falls back to one.
"""
import os
from pathlib import Path

HOMES = [os.environ.get("PLAYWRIGHT_BROWSERS_PATH"), Path.home() / "AppData/Local/ms-playwright",
         Path.home() / ".cache/ms-playwright", Path.home() / "Library/Caches/ms-playwright"]


def slim():
    """The newest one on this computer."""
    found = [file for home in HOMES if home for file in Path(home).glob("chromium_headless_shell-*/*/chrome-headless-shell*")
             if file.stem == "chrome-headless-shell"]
    if not found:
        raise SystemExit("These tests need the slim browser: python -m playwright install --only-shell chromium")
    return max(found, key=lambda file: int(file.parts[-3].rpartition("-")[2]))


def launch(engine):
    browser = slim()
    driver = str(browser.with_name("vk_swiftshader_icd.json"))
    env = dict(os.environ, VK_DRIVER_FILES=driver, VK_ICD_FILENAMES=driver, VK_LOADER_LAYERS_DISABLE="~implicit~",
               DISABLE_LAYER_NV_OPTIMUS_1="1")
    return engine.chromium.launch(executable_path=browser, headless=True, args=["--disable-gpu"], env=env)
