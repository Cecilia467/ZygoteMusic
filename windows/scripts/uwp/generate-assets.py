"""Generate the UWP tile/splash/icon PNG assets from the existing iOS app icon.

Run from anywhere:
    python windows/scripts/uwp/generate-assets.py
Requires Pillow (bundled with the DSH runtime; any recent Pillow works).
The generated PNGs are committed under windows/ZygoteUwp/Assets so the normal
build does not need Python.
"""
from __future__ import annotations

import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
SRC = os.path.join(ROOT, "ios", "LxMusicMobile", "Images.xcassets", "AppIcon.appiconset", "AppIcon-1024.png")
OUT = os.path.join(ROOT, "windows", "ZygoteUwp", "Assets")
BG = (23, 23, 23, 255)
BRAND = (245, 245, 247, 255)
MUTED = (154, 154, 168, 255)

os.makedirs(OUT, exist_ok=True)


def load_icon() -> Image.Image:
    im = Image.open(SRC).convert("RGBA")
    if im.size != (1024, 1024):
        im = im.resize((1024, 1024), Image.LANCZOS)
    return im


def font(size: int, bold: bool = True):
    candidates = [
        r"C:\Windows\Fonts\segoeuib.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
    ]
    for c in candidates:
        if os.path.exists(c):
            try:
                return ImageFont.truetype(c, size)
            except Exception:
                pass
    return ImageFont.load_default()


def save(im: Image.Image, name: str) -> None:
    path = os.path.join(OUT, name)
    im.save(path, "PNG", optimize=True)
    print("wrote", name, im.size)


def main() -> None:
    icon = load_icon()

    # Square tiles / logos: full-bleed icon, both 100% and 200% scales.
    square = {
        "Square150x150Logo": (150, 300),
        "Square44x44Logo": (44, 88),
        "Square310x310Logo": (310, 620),
        "StoreLogo": (50, 50),
    }
    for base, (s100, s200) in square.items():
        save(icon.resize((s100, s100), Image.LANCZOS), f"{base}.scale-100.png")
        if s200 != s100:
            save(icon.resize((s200, s200), Image.LANCZOS), f"{base}.scale-200.png")

    # StoreLogo is referenced without a scale qualifier in the manifest; ship a base copy too.
    save(icon.resize((50, 50), Image.LANCZOS), "StoreLogo.png")

    # Small unplated taskbar / mobile list icons.
    for size in (24, 48, 256):
        save(icon.resize((size, size), Image.LANCZOS), f"Square44x44Logo.targetsize-{size}_altform-unplated.png")

    # Lock screen logo.
    save(icon.resize((24, 24), Image.LANCZOS), "LockScreenLogo.scale-100.png")
    save(icon.resize((48, 48), Image.LANCZOS), "LockScreenLogo.scale-200.png")

    # Wide tile: icon at left, wordmark to the right.
    def wide(w: int, h: int) -> Image.Image:
        im = Image.new("RGBA", (w, h), BG)
        d = ImageDraw.Draw(im)
        k = h / 300.0
        ic = int(170 * k)
        im.paste(icon.resize((ic, ic), Image.LANCZOS), (int(52 * k), int((h - ic) / 2)), icon.resize((ic, ic), Image.LANCZOS))
        title = font(int(52 * k), True)
        sub = font(int(28 * k), False)
        d.text((int(256 * k), int(104 * k)), "Zygote Music", font=title, fill=BRAND)
        d.text((int(260 * k), int(172 * k)), "Music, your way.", font=sub, fill=MUTED)
        return im

    save(wide(310, 150), "Wide310x150Logo.scale-100.png")
    save(wide(620, 300), "Wide310x150Logo.scale-200.png")

    # Splash screen: brand mark centered on the app background.
    def splash(w: int, h: int) -> Image.Image:
        im = Image.new("RGBA", (w, h), BG)
        d = ImageDraw.Draw(im)
        k = h / 600.0
        ic = int(260 * k)
        ic_img = icon.resize((ic, ic), Image.LANCZOS)
        im.paste(ic_img, (int((w - ic) / 2), int(150 * k)), ic_img)
        title = font(int(54 * k), True)
        tw = d.textlength("Zygote Music", font=title)
        d.text(((w - tw) / 2, int(438 * k)), "Zygote Music", font=title, fill=BRAND)
        return im

    save(splash(620, 300), "SplashScreen.scale-100.png")
    save(splash(1240, 600), "SplashScreen.scale-200.png")


if __name__ == "__main__":
    main()
