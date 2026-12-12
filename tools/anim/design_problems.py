"""Render the interview concept sketches. All motion is optional and schematic."""
import argparse
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / 'docs/img/problems'
SCENES = {
    'window-light-cycle': ('Daylight charges the store for a double flash after dark', '''
<circle cx="64" cy="70" r="26" fill="#ffbb48"/>
<path d="M64 30v-9m0 98v-9M24 70H15m98 0h-9M35 41l-7-7m72 72-7-7M35 99l-7 7m72-72-7 7"/>
<use href="#panel" x="146" y="38"/>
<path d="M222 70h53m60 0h66m-12-10 12 10-12 10"/>
<rect x="275" y="33" width="60" height="74" rx="9" fill="#fff"/>
<path class="charge" d="M286 94h38V46h-38Z" fill="#22b689" stroke="none"/>
<use href="#led" x="438" y="70"/><use href="#led" x="488" y="70"/>
<path d="M571 35a36 36 0 1 0 27 54 38 38 0 0 1-27-54Z" fill="#ffcf70"/>
<text x="146" y="145">Day</text><text x="305" y="145">Store</text><text x="500" y="145">Night</text>'''),
    'solar-window-light': ('Light with a solar panel, two LEDs and removable cups', '''
<rect x="142" y="17" width="356" height="134" rx="24" fill="white"/>
<circle cx="167" cy="84" r="18"/><circle cx="473" cy="84" r="18"/>
<use href="#panel" transform="translate(198 34) scale(1.55)"/>
<rect x="333" y="36" width="104" height="94" rx="10" fill="#9ae2ca"/>
<rect x="348" y="47" width="74" height="26" rx="10" fill="#245361"/>
<use href="#led" x="363" y="101"/><use href="#led" x="407" y="101"/>'''),
    'rugged-enclosure': ('Removable cover above a protected board and accessible USB port', '''
<path d="M184 88h272v48H184Z" fill="#77ceb9"/>
<path d="M172 79h26v64h-26Zm270 0h26v64h-26Z" fill="#f9ac47"/>
<path d="M210 92h220V74H210Z" fill="#1ea283"/>
<rect x="190" y="70" width="46" height="28" rx="4" fill="white"/>
<path d="M116 84h60m-10-10 10 10-10 10"/>
<g class="lift"><rect x="174" y="44" width="292" height="20" rx="9" fill="#a4e3db"/>
<path d="M196 36v16m248-16v16"/></g>'''),
    'roboduck': ('A desk duck alternates its feet with a rotating crank', '''
<path d="M202 64q43 24 89 5c-12-72 100-72 100-8v21q-10 37-89 37-76 0-100-55Z" fill="#ffd169"/>
<path d="M387 49l49 12-49 14Z" fill="#f8873b"/><circle cx="362" cy="40" r="5" fill="#183d46"/>
<g class="turn"><circle cx="310" cy="88" r="23" fill="#fff"/><path d="M294 88h32"/>
<circle cx="294" cy="88" r="4"/><circle cx="326" cy="88" r="4"/></g>
<path class="step" d="M278 118v28h35l-13-10h-12v-18" fill="#f8873b"/>
<path class="step other" d="M339 116v30h35l-13-10h-12v-23" fill="#f8873b"/>'''),
    'breakout-pcba': ('Breakout board with four exposed test pads and a probe', '''
<rect x="165" y="30" width="310" height="114" rx="10" fill="#83d7b9"/>
<path d="M182 56h276M182 76h276M182 96h276M182 116h276" stroke="#15575b"/>
<path d="M150 45h55v82h-55Zm285 0h55v82h-55Z" fill="white"/>
<g fill="#ffd169"><circle cx="260" cy="56" r="9"/><circle cx="300" cy="76" r="9"/>
<circle cx="340" cy="96" r="9"/><circle cx="380" cy="116" r="9"/></g>
<path class="probe" d="M260 56l22-31 15 12Z" fill="#f8873b"/>'''),
    'connector-breakout': ('Match signals across reversed connector views', '''
<path d="M165 22h58v124h-58Zm252 0h58v124h-58Z" fill="white"/>
<path d="M223 40h40l114 88h40M223 128h40l114-88h40M223 70h40l114 28h40M223 98h40l114-28h40" stroke="#219a8b"/>
<path class="trace" d="M223 40h40l114 88h40" stroke="#e36b26" stroke-width="6"/>
<text x="194" y="47">1</text><text x="446" y="135">1</text>
<text x="194" y="135">4</text><text x="446" y="47">4</text>'''),
    'lid-rib-clearance': ('Keep the two ribs away from service envelopes', '''
<rect x="158" y="12" width="324" height="144" rx="14" fill="white"/>
<g fill="#ffdda1" stroke-dasharray="5 4"><circle cx="210" cy="43" r="21"/><circle cx="426" cy="125" r="21"/></g>
<path class="rib" d="M165 69h310v10H165Z" fill="#1fa58b"/>
<g transform="translate(0 168) scale(1 -1)"><path class="rib" d="M165 69h310v10H165Z" fill="#1fa58b"/></g>'''),
    'snapfit-sizing': ('A flexible arm deflects under the hook load', '''
<path d="M152 35h42v101h-42Z" fill="#ffcf70"/>
<path d="M194 85h255" stroke-dasharray="6 6" stroke="#7a9e9c"/>
<g class="flex"><path d="M194 72h222V51l39 25v13H194Z" fill="#67d7b4"/>
<path d="M466 30v46m-9-9 9 9 9-9" stroke="#d66521"/></g>'''),
}


def render(title, drawing, *, still):
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 168" width="640" height="168">
<title>{title}</title>
<desc>Concept sketch for the design interview. Dimensions and timing are schematic.</desc>
<style>
text {{ font: bold 20px sans-serif; text-anchor: middle; stroke: none; fill: #173d46 }}
@media (prefers-reduced-motion: no-preference) {{
  .light {{animation: blink 3s infinite}}
  .charge {{transform-origin: 305px 94px;animation: fill 3s infinite}}
  .turn {{transform-origin: 310px 88px;animation: rotate 2s linear infinite}}
  .step,.lift,.probe {{animation: rise 2s ease-in-out infinite}}
  .rib {{animation: clear 3s ease-in-out infinite}}
  .other {{animation-delay:-1s}}
  .trace {{stroke-dasharray:24 18;animation: flow 1s linear infinite}}
  .flex {{transform-origin:194px 80px;animation: bend 3s ease-in-out infinite}}
}}
@keyframes blink {{0%,55%,67%,80%,100% {{opacity:.12}} 60%,73% {{opacity:1}}}}
@keyframes fill {{0%,100% {{transform:scaleY(.1)}} 55% {{transform:scaleY(1)}}}}
@keyframes rotate {{to {{transform:rotate(360deg)}}}}
@keyframes clear {{0%,100% {{transform:translateY(-19px)}} 40%,75% {{transform:translateY(0)}}}}
@keyframes rise {{50% {{transform:translateY(-12px)}}}}
@keyframes flow {{to {{stroke-dashoffset:-42}}}}
@keyframes bend {{50% {{transform:skewY(7deg)}}}}
</style>
<rect width="640" height="168" rx="16" fill="#edf6f4"/>
<g stroke="#173d46" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" fill="none">
<defs>
<g id="panel"><rect width="76" height="64" rx="5" fill="#29577a"/>
<path d="M19 2v60m19 0V2m19 0v60M2 21h72M2 43h72" stroke="#b2dce9" stroke-width="2"/></g>
<g id="led"><circle r="15" fill="#fff"/><circle class="light" r="12" fill="#ff9026" stroke="none"/></g>
</defs>
{drawing.strip()}
</g>
</svg>
'''


    if still:
        svg = svg[:svg.index('@media')] + svg[svg.index('</style>'):]
    return svg


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    for name, scene in SCENES.items():
        for suffix in ('', '-still'):
            path = OUT / f'{name}{suffix}.svg'
            svg = render(*scene, still=bool(suffix))
            if args.check:
                if path.read_text() != svg:
                    raise SystemExit(f'Stale drawing: {path}')
            else:
                path.write_text(svg)
