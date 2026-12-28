const zlib = require('zlib');
const { VIEWPORT } = require('./common');

/**
 * Lists every color painted by visible elements, and the text along with the backgrounds behind it.
 * This is serialized and run inside the page, so it can't use anything from this module.
 */
function collectInPage(viewport) {
    const paints = [];
    const texts = [];
    const sides = ['Top', 'Right', 'Bottom', 'Left'];
    const parse = value => [...String(value).matchAll(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/g)]
        .map(m => [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]);

    const visit = (element, backgrounds, parentVisible) => {
        const style = getComputedStyle(element);
        if (style.display === 'none') {
            return;
        }
        const visible = parentVisible && Number(style.opacity) !== 0;
        const box = element.getBoundingClientRect();
        const rect = [box.x, box.y, box.width, box.height].map(Math.round);
        const paint = (property, value) => parse(value).filter(c => c[3] > 0)
            .forEach(c => paints.push({ color: c[0] << 16 | c[1] << 8 | c[2], property, rect }));
        const borders = s => sides.filter(side => parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none')
            .forEach(side => paint('border', s[`border${side}Color`]));

        const [background] = parse(style.backgroundColor);
        const behind = background && background[3] > 0 ? [...backgrounds, background] : backgrounds;
        const inView = box.width > 0 && box.height > 0 && box.x < viewport.width && box.y < viewport.height;

        if (visible && style.visibility === 'visible' && inView) {
            paint('background', style.backgroundColor);
            paint('gradient', style.backgroundImage);
            borders(style);
            paint('shadow', style.boxShadow);
            if (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) {
                paint('outline', style.outlineColor);
            }
            if (element instanceof SVGElement && !['svg', 'g'].includes(element.localName)) {
                paint('fill', style.fill);
                paint('stroke', style.stroke);
            }
            const text = [...element.childNodes].find(n => n.nodeType === Node.TEXT_NODE && n.data.trim())?.data.trim().slice(0, 40);
            if (text) {
                paint('text', style.color);
                texts.push({ text, rect, foreground: parse(style.color)[0], backgrounds: behind });
                if (style.textDecorationLine !== 'none') {
                    paint('underline', style.textDecorationColor);
                }
            }
            if (['input', 'textarea'].includes(element.localName)) {
                if (element.value) {
                    paint('text', style.color);
                } else if (element.placeholder) {
                    paint('placeholder', getComputedStyle(element, '::placeholder').color);
                }
            }
            for (const name of ['::before', '::after']) {
                const pseudo = getComputedStyle(element, name);
                if (pseudo.display === 'none' || ['none', 'normal'].includes(pseudo.content)) {
                    continue;
                }
                if (pseudo.content !== '""') {
                    paint('icon', pseudo.color);
                }
                paint('background', pseudo.backgroundColor);
                paint('gradient', pseudo.backgroundImage);
                paint('shadow', pseudo.boxShadow);
                borders(pseudo);
            }
        }
        [...(element.shadowRoot?.children ?? []), ...element.children].forEach(child => visit(child, behind, visible));
    };
    visit(document.body, [], true);
    return { paints, texts };
}

const collect = page => page.evaluate(collectInPage, VIEWPORT);

// Prefers elements that are easy to see in a screenshot over slivers and full-window backgrounds.
function clarity([x, y, width, height]) {
    const area = width * height;
    const offScreen = x < 0 || y < 0 ? 50 : 0;
    return Math.min(area, 30000) / 300 - (area > 200000 ? 95 : 0) - offScreen;
}

/** Picks the clearest element painted by each color. */
function findEvidence(paints, idByColor) {
    const evidence = {};
    for (const { color, property, rect } of paints) {
        const id = idByColor[color];
        if (id && (!evidence[id] || clarity(rect) > clarity(evidence[id].rect))) {
            evidence[id] = { property, rect };
        }
    }
    return evidence;
}

const MIN_PIXELS = 20;

/** Finds colors that aren't in the styles of any element, such as those drawn on a canvas. */
function findPixelEvidence(marker, check) {
    const confirmed = findPixels(check.png, check.idByColor);
    return Object.fromEntries(Object.entries(findPixels(marker.png, marker.idByColor)).filter(([id]) => confirmed[id]));
}

function findPixels(png, idByColor) {
    const { width, pixels, channels } = decodePng(png);
    const found = {};
    for (let i = 0, count = pixels.length / channels; i < count; i++) {
        const offset = i * channels;
        const id = idByColor[pixels[offset] << 16 | pixels[offset + 1] << 8 | pixels[offset + 2]];
        if (!id) {
            continue;
        }
        const x = i % width;
        const y = Math.floor(i / width);
        const area = found[id] ??= { count: 0, left: x, right: x, top: y, bottom: y };
        area.count++;
        area.left = Math.min(area.left, x);
        area.right = Math.max(area.right, x);
        area.bottom = y;
    }
    return Object.fromEntries(Object.entries(found).filter(([, a]) => a.count >= MIN_PIXELS).map(([id, a]) =>
        [id, { property: `${a.count} pixels`, rect: [a.left, a.top, a.right - a.left + 1, a.bottom - a.top + 1] }]));
}

// Handles the 8-bit RGB and RGBA images that Chromium writes for screenshots.
function decodePng(buffer) {
    let width, height, channels;
    const data = [];
    for (let offset = 8; offset < buffer.length;) {
        const length = buffer.readUInt32BE(offset);
        const type = buffer.toString('latin1', offset + 4, offset + 8);
        const body = buffer.subarray(offset + 8, offset + 8 + length);
        if (type === 'IHDR') {
            width = body.readUInt32BE(0);
            height = body.readUInt32BE(4);
            channels = body[9] === 6 ? 4 : 3;
        } else if (type === 'IDAT') {
            data.push(body);
        }
        offset += length + 12;
    }

    const raw = zlib.inflateSync(Buffer.concat(data));
    const stride = width * channels;
    const pixels = Buffer.alloc(stride * height);
    let position = 0;
    for (let y = 0; y < height; y++) {
        const filter = raw[position++];
        for (let x = 0; x < stride; x++) {
            const index = y * stride + x;
            const left = x >= channels ? pixels[index - channels] : 0;
            const up = y ? pixels[index - stride] : 0;
            const upLeft = x >= channels && y ? pixels[index - stride - channels] : 0;
            pixels[index] = raw[position++] + [0, left, up, (left + up) >> 1, filter === 4 ? paeth(left, up, upLeft) : 0][filter];
        }
    }
    return { width, pixels, channels };
}

function paeth(left, up, upLeft) {
    const estimate = left + up - upLeft;
    const [a, b, c] = [left, up, upLeft].map(value => Math.abs(estimate - value));
    return a <= b && a <= c ? left : b <= c ? up : upLeft;
}

const blend = (top, bottom) => [0, 1, 2].map(i => top[i] * top[3] + bottom[i] * (1 - top[3]));

function luminance(color) {
    const [r, g, b] = color.map(value => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function hexToRgb(hex) {
    return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
}

/**
 * Measures text contrast in the real theme. The same text at the same position in the marker theme tells us which color
 * ids are involved.
 */
function measureContrast(realTexts, markerTexts, idByColor, windowBackground) {
    const key = t => `${t.text}|${t.rect[0]}|${t.rect[1]}`;
    const idOf = c => c && idByColor[c[0] << 16 | c[1] << 8 | c[2]];
    const markers = new Map(markerTexts.map(t => [key(t), t]));
    return realTexts.flatMap(real => {
        const marker = markers.get(key(real));
        const foreground = marker && idOf(marker.foreground);
        if (!foreground || !real.foreground) {
            return [];
        }
        const background = real.backgrounds.reduce((below, color) => blend(color, below), hexToRgb(windowBackground));
        const [lighter, darker] = [luminance(blend(real.foreground, background)), luminance(background)].sort((a, b) => b - a);
        return [{
            foreground,
            background: marker.backgrounds.map(idOf).filter(Boolean).at(-1) ?? 'unknown',
            ratio: (lighter + 0.05) / (darker + 0.05),
            text: real.text
        }];
    });
}

module.exports = { collect, clarity, findEvidence, findPixelEvidence, measureContrast };
